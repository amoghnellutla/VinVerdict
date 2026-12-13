package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

// A listing shared from the iPhone (plan step 2c): VinVerdict's /api/share queued a "read" command with its link (or a
// screenshot's text). The agent reads it here and sends it to VinVerdict (op "shared", with the collector key), which
// runs the whole check and sends the answer to the phone. The phone's command gets the answer's one line.
//
// A Craigslist post is read over plain HTTP, like the fast lane. Any other site (Facebook needs the login) is opened in
// the collector's own browser (auto_collect.py --read), never while a search run has it. Only links on these hosts are
// opened: VinVerdict checks the link first (src/lib/share/link.ts SHARE_HOSTS), and the agent checks again.

// shareHosts is SHARE_HOSTS in src/lib/share/link.ts (a test there keeps them the same).
var shareHosts = []string{"facebook.com", "craigslist.org", "offerup.com", "autotrader.com", "cars.com", "cargurus.com", "carmax.com", "carvana.com", "truecar.com"}

// shareHostOK: an https link on one of the hosts, with no user or port.
func shareHostOK(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	h := strings.ToLower(u.Hostname())
	for _, s := range shareHosts {
		if h == s || strings.HasSuffix(h, "."+s) {
			return true
		}
	}
	return false
}

// readWait: how long a shared listing waits for a search run to finish with the browser.
const readWait = 30 * time.Minute

// queueRead takes a "read" command for the reader; false (with why) when it can't be read at all.
func (a *Agent) queueRead(c Command) (bool, string) {
	link, text := deref(c.Arg), deref(c.Body)
	switch {
	case link != "" && !shareHostOK(link):
		return false, "Not a listing site VinVerdict reads."
	case link == "" && utf8.RuneCountInString(strings.TrimSpace(text)) < 20:
		return false, "Nothing to check in what was shared."
	}
	select {
	case a.reads <- c:
		return true, ""
	default:
		return false, "The PC has too many shared listings waiting: share it again in a few minutes."
	}
}

// reader checks the shared listings one at a time and answers each command when its check is done.
func (a *Agent) reader(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case c := <-a.reads:
			ok, say := a.readOne(ctx, c)
			log.Printf("shared listing %d: ok=%v %s", c.ID, ok, say)
			if err := a.supa.done(ctx, a.hash, c.ID, ok, say); err != nil {
				log.Printf("answer not sent: %v", err)
			}
		}
	}
}

type sharedAnswer struct {
	OK  bool   `json:"ok"`
	Say string `json:"say"`
}

func (a *Agent) readOne(ctx context.Context, c Command) (bool, string) {
	link, text := deref(c.Arg), deref(c.Body)
	// The screenshot's text: straight to VinVerdict.
	if link == "" {
		return a.sendShared(ctx, map[string]any{"op": "shared", "t": text})
	}
	if u, ok := listingURL(link); ok && a.lane != nil && !a.lane.paused() {
		item, err := a.lane.open(ctx, u)
		if err == nil {
			payload := map[string]any{"op": "shared", "url": u, "t": item["t"]}
			if g, ok := item["g"]; ok {
				payload["g"] = g
			}
			return a.sendShared(ctx, payload)
		}
		if errors.Is(err, errLimited) {
			a.lane.limit(err)
		}
		log.Printf("shared Craigslist post over plain HTTP: %v: trying the browser", err)
	}
	return a.browserRead(ctx, link)
}

func (a *Agent) sendShared(ctx context.Context, payload map[string]any) (bool, string) {
	var out sharedAnswer
	if err := a.apiWait(ctx, payload, &out, 80*time.Second); err != nil {
		return false, "VinVerdict didn't answer: " + err.Error()
	}
	if out.Say == "" {
		out.Say = "Checked."
	}
	return out.OK, out.Say
}

// browserRead runs auto_collect.py --read in the collector's browser (off-screen), after any search run.
func (a *Agent) browserRead(ctx context.Context, link string) (bool, string) {
	until := time.Now().Add(readWait)
	for {
		running, _ := runGoing(a.paths.Home)
		if !running {
			break
		}
		if time.Now().After(until) {
			return false, "A search run kept the PC's browser busy for 30 minutes: share it again later."
		}
		if !sleep(ctx, 20*time.Second) {
			return false, "The agent stopped."
		}
	}
	out := filepath.Join(a.paths.Home, "read-answer.json")
	_ = os.Remove(out)
	for try := 0; try < 3; try++ {
		cctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
		cmd := exec.CommandContext(cctx, a.paths.Python, a.paths.Script, "--read", link, "--out", out)
		cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000} // CREATE_NO_WINDOW
		err := cmd.Run()
		cancel()
		if ee := (*exec.ExitError)(nil); errors.As(err, &ee) && ee.ExitCode() == 75 {
			// The browser was busy (a run started meanwhile): wait and try again.
			if !sleep(ctx, time.Minute) {
				return false, "The agent stopped."
			}
			continue
		}
		b, rerr := os.ReadFile(out)
		if rerr != nil {
			if err != nil {
				return false, "The PC couldn't read the listing: " + err.Error()
			}
			return false, "The PC couldn't read the listing."
		}
		var ans sharedAnswer
		if json.Unmarshal(b, &ans) != nil || ans.Say == "" {
			return false, "The PC couldn't read the listing."
		}
		return ans.OK, ans.Say
	}
	return false, "The PC's browser stayed busy: share it again later."
}

// apiWait is api with its own time limit (a shared listing's check takes up to a minute on VinVerdict's side).
func (a *Agent) apiWait(ctx context.Context, payload map[string]any, out any, limit time.Duration) error {
	cctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	return a.apiWith(cctx, payload, out, &http.Client{Timeout: limit})
}

// readTest reads one link the way a shared listing is read and prints the text (a check: nothing is sent).
func (a *Agent) readTest(ctx context.Context, link string) error {
	u, ok := listingURL(link)
	if !ok {
		return fmt.Errorf("only a Craigslist post can be read without the browser: %s", link)
	}
	item, err := a.lane.open(ctx, u)
	if err != nil {
		return err
	}
	fmt.Printf("%s\n%v\n", u, item["t"])
	return nil
}
