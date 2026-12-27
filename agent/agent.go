package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Agent is the PC's side of "Your PC": it says how the PC is every 20 seconds and does what the phone asks.
type Agent struct {
	paths Paths
	col   Collector
	hash  string
	supa  Supa
	sched Schedule

	mu      sync.Mutex
	online  bool   // the last heartbeat got through
	problem string // shown in the tray and on the phone
	lane    *Lane
	changed chan struct{} // the tray redraws when this fires
	reads   chan Command  // shared listings waiting for the reader (share.go)

	workDue bool                       // a just-found listing is promising: its deep check should start
	workAt  time.Time                  // when the last deep-check run was started
	launch  func(args ...string) error // starts the collector; a stand-in in tests
}

const beatEvery = 20 * time.Second

func (a *Agent) status() Status {
	running, since := runGoing(a.paths.Home)
	next, snoozed := a.sched.Get()
	r := readRemote(a.paths.Home)
	now := time.Now()
	st := Status{Version: version, Running: running, Next: next, LastRun: lastRun(a.paths.Home), Upcoming: upcoming(next, snoozed, r, now)}
	if running {
		st.RunSince = since
	}
	if r.HoldUntil > now.Unix() {
		st.HoldUntil = r.HoldUntil
	}
	st.Skip = r.SkipBefore > now.Unix()
	if a.lane != nil {
		st.Fast = a.lane.Status()
	}
	a.mu.Lock()
	st.Problem = a.problem
	a.mu.Unlock()
	if st.Problem == "" {
		st.Problem = wallProblem(walledSites(a.paths.Home, now))
	}
	return st
}

// startUnblock opens the blocked sites in the search browser (auto_collect.py --unblock), shown, for him to pass
// their check by hand. Never while a run is going (they share the browser).
func (a *Agent) startUnblock() error {
	if running, since := runGoing(a.paths.Home); running {
		return fmt.Errorf("a run is going (since %s): try when it's done", clock(since))
	}
	cmd := exec.Command(a.paths.Python, a.paths.Script, "--unblock")
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000008 | 0x00000200} // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
	if err := cmd.Start(); err != nil {
		return errors.New("couldn't start the collector: " + err.Error())
	}
	_ = cmd.Process.Release()
	return nil
}

// loop beats until ctx ends: status up, commands down, each answered.
func (a *Agent) loop(ctx context.Context) {
	t := time.NewTimer(0)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		cmds, err := a.supa.beat(ctx, a.hash, a.status())
		a.setOnline(err == nil, err)
		for _, c := range cmds {
			if c.Kind == "read" {
				// Checked by the reader, which answers when VinVerdict's check is done (a minute or so).
				if ok, why := a.queueRead(c); !ok {
					if err := a.supa.done(ctx, a.hash, c.ID, false, why); err != nil {
						log.Printf("answer not sent: %v", err)
					}
				}
				continue
			}
			ok, result := a.handle(c)
			log.Printf("phone asked %s %v: ok=%v %s", c.Kind, deref(c.Arg), ok, result)
			if err := a.supa.done(ctx, a.hash, c.ID, ok, result); err != nil {
				log.Printf("answer not sent: %v", err)
			}
		}
		wait := beatEvery
		if len(cmds) > 0 {
			wait = 3 * time.Second // the phone sees the new state soon after
		}
		t.Reset(wait)
	}
}

func (a *Agent) setOnline(ok bool, err error) {
	a.mu.Lock()
	was := a.online
	a.online = ok
	if !ok {
		log.Printf("heartbeat failed: %v", err)
	}
	a.mu.Unlock()
	if was != ok {
		a.poke()
	}
}

func (a *Agent) setProblem(p string) {
	a.mu.Lock()
	changed := a.problem != p
	a.problem = p
	a.mu.Unlock()
	if changed {
		a.poke()
	}
}

// api calls VinVerdict's collector API with the collector key (never logged).
func (a *Agent) api(ctx context.Context, payload map[string]any, out any) error {
	return a.apiWith(ctx, payload, out, &http.Client{Timeout: 60 * time.Second})
}

func (a *Agent) apiWith(ctx context.Context, payload map[string]any, out any, client *http.Client) error {
	payload["key"] = a.col.Key
	body, err := json.Marshal(payload)
	delete(payload, "key")
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(a.col.Base, "/")+"/api/collector", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "VinVerdict-agent/"+version)
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != http.StatusOK {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(b, &e)
		if e.Error == "" {
			e.Error = http.StatusText(res.StatusCode)
		}
		return fmt.Errorf("VinVerdict: %s", e.Error)
	}
	return json.Unmarshal(b, out)
}

func (a *Agent) poke() {
	select {
	case a.changed <- struct{}{}:
	default:
	}
}

// handle does one command from the phone. Only these kinds exist; anything else is refused.
func (a *Agent) handle(c Command) (bool, string) {
	now := time.Now()
	switch c.Kind {
	case "run":
		if err := a.startRun(false); err != nil {
			return false, err.Error()
		}
		return true, "Started on the PC (hidden). Its results come to Auto search in about 15 minutes."
	case "snooze":
		m, err := minutesArg(c.Arg)
		if err != nil {
			return false, err.Error()
		}
		return a.remote(func(r Remote, next int64) (Remote, string, error) { return planSnooze(r, next, m, now) })
	case "skip":
		return a.remote(func(r Remote, next int64) (Remote, string, error) { return planSkip(r, next, now) })
	case "resume":
		if err := writeRemote(a.paths.Home, Remote{}); err != nil {
			return false, "Couldn't save it on the PC: " + err.Error()
		}
		return true, "The next run is back at its usual time."
	case "fast-on", "fast-off":
		if a.lane == nil {
			return false, "The fast lane isn't running on this PC."
		}
		return true, a.lane.Set(c.Kind == "fast-on")
	}
	return false, "Unknown request."
}

func (a *Agent) remote(plan func(Remote, int64) (Remote, string, error)) (bool, string) {
	a.sched.Forget()
	next, _ := a.sched.Get()
	r, said, err := plan(readRemote(a.paths.Home), next)
	if err != nil {
		return false, err.Error()
	}
	if err := writeRemote(a.paths.Home, r); err != nil {
		return false, "Couldn't save it on the PC: " + err.Error()
	}
	a.poke()
	return true, said
}

// startRun starts the collector now: hidden when the phone asks (nobody is at the PC), in the screen's corner when
// he clicks the tray. Never two at once (its own lock refuses a second one too).
func (a *Agent) startRun(watch bool) error {
	if running, since := runGoing(a.paths.Home); running {
		return fmt.Errorf("a run is already going (since %s)", clock(since))
	}
	var args []string
	if watch {
		args = append(args, "--watch")
	}
	if err := a.collector(args...); err != nil {
		return err
	}
	a.sched.Forget()
	go func() { time.Sleep(3 * time.Second); a.poke() }()
	return nil
}

// collector starts auto_collect.py with these options, with no window, as its own process: quitting the agent never
// stops a run.
func (a *Agent) collector(args ...string) error {
	if a.launch != nil {
		return a.launch(args...)
	}
	cmd := exec.Command(a.paths.Python, append([]string{a.paths.Script}, args...)...)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000008 | 0x00000200} // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
	if err := cmd.Start(); err != nil {
		return errors.New("couldn't start the collector: " + err.Error())
	}
	_ = cmd.Process.Release()
	return nil
}

// workEvery is the least time between two runs of only the deep checks (auto_collect.py --work).
const workEvery = time.Hour

// wakeWork notes that VinVerdict calls a just-found listing promising (op "fresh", "wake").
func (a *Agent) wakeWork(got map[string]any) {
	if n, ok := got["wake"].(float64); ok && n > 0 {
		a.mu.Lock()
		a.workDue = true
		a.mu.Unlock()
	}
}

// workIfDue starts the deep checks in line, hidden, when a promising listing is waiting, no run is going and the last
// such start was an hour ago or more. What can't start now stays due. Whether it started one.
func (a *Agent) workIfDue(now time.Time) bool {
	a.mu.Lock()
	due := a.workDue && now.Sub(a.workAt) >= workEvery
	a.mu.Unlock()
	if !due {
		return false
	}
	if running, _ := runGoing(a.paths.Home); running {
		return false
	}
	err := a.collector("--work")
	a.mu.Lock()
	a.workAt = now // a start that failed also waits the hour, still due
	a.workDue = err != nil
	a.mu.Unlock()
	if err != nil {
		log.Printf("deep checks: %v", err)
		return false
	}
	log.Print("deep checks: started for a just-found listing")
	return true
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
