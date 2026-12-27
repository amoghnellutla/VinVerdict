package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// The Craigslist fast lane: every few minutes, the newest listings on each search's Craigslist pages, read over plain
// HTTP; each new one is opened and sent to VinVerdict (op "fresh"), which reviews it and sends a verified Great deal
// to the phone as "Just listed" (src/lib/searches/fast-lane.ts, phone.ts fastNotes). Being first to message the
// seller is what wins a well-priced private car.
//
// Polite: the plan comes from VinVerdict (areas near the search's ZIP every round, the others a few a round in turn);
// one request at a time with a 2-5 second pause; at most 8 listings opened a round; a page read for the first time
// only marks what's there as seen (those are the 6-hourly runs' job); paused while a regular run is going and slower
// at night; Craigslist answering "too many" or "blocked" stops it for an hour.

type FastPage struct {
	Search int64    `json:"search"`
	Site   string   `json:"site"`
	URL    string   `json:"url"`
	Near   bool     `json:"near"`
	Words  []string `json:"words"` // what a card's title must name to be opened
}

// names is whether a card's title names the search's model (Craigslist's search also returns other cars: an Audi A4
// and a Prius Prime for "Camry hybrid"). Dashes don't matter ("CR-V", "crv").
func names(title string, words []string) bool {
	t := strings.Map(func(r rune) rune {
		switch {
		case r >= 'A' && r <= 'Z':
			return r + 32
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == ' ':
			return r
		case r == '-':
			return -1
		}
		return ' '
	}, title)
	for _, w := range words {
		if !strings.Contains(t, w) {
			return false
		}
	}
	return true
}

type FastPlan struct {
	Every       int        `json:"every"`
	FarPerRound int        `json:"farPerRound"`
	Pages       []FastPage `json:"pages"`
}

// fastState is kept in fast.json: on or off, the listings already seen, and the pages read at least once.
type fastState struct {
	On     bool             `json:"on"`
	Seen   map[string]int64 `json:"seen"`
	Seeded map[string]bool  `json:"seeded"`
}

type Lane struct {
	a       *Agent
	mu      sync.Mutex
	st      fastState
	plan    *FastPlan
	planAt  time.Time
	far     int
	pause   time.Time
	lastAt  int64
	lastNew int
	wake    chan struct{}
	web     *http.Client
}

const (
	openPerRound = 8
	keepSeen     = 14 * 24 * time.Hour
	maxSeen      = 6000
	nightEvery   = 15
)

func newLane(a *Agent) *Lane {
	l := &Lane{a: a, wake: make(chan struct{}, 1), web: &http.Client{Timeout: 20 * time.Second}}
	l.st = fastState{On: true, Seen: map[string]int64{}, Seeded: map[string]bool{}}
	if b, err := os.ReadFile(filepath.Join(a.paths.Home, "fast.json")); err == nil {
		var s fastState
		if json.Unmarshal(b, &s) == nil {
			if s.Seen == nil {
				s.Seen = map[string]int64{}
			}
			if s.Seeded == nil {
				s.Seeded = map[string]bool{}
			}
			l.st = s
		}
	}
	return l
}

func (l *Lane) save() {
	cut := time.Now().Add(-keepSeen).Unix()
	for u, at := range l.st.Seen {
		if at < cut {
			delete(l.st.Seen, u)
		}
	}
	// Never more than maxSeen: the oldest go first.
	for len(l.st.Seen) > maxSeen {
		oldest, at := "", int64(1<<62)
		for u, t := range l.st.Seen {
			if t < at {
				oldest, at = u, t
			}
		}
		delete(l.st.Seen, oldest)
	}
	if b, err := json.Marshal(l.st); err == nil {
		tmp := filepath.Join(l.a.paths.Home, "fast.json.tmp")
		if os.WriteFile(tmp, b, 0o600) == nil {
			_ = os.Rename(tmp, filepath.Join(l.a.paths.Home, "fast.json"))
		}
	}
}

// Set turns the lane on or off (the phone, or the tray).
func (l *Lane) Set(on bool) string {
	l.mu.Lock()
	l.st.On = on
	l.save()
	l.mu.Unlock()
	select {
	case l.wake <- struct{}{}:
	default:
	}
	l.a.poke()
	if on {
		return "The fast lane is on: Craigslist every 5 minutes (15 at night)."
	}
	return "The fast lane is off."
}

func (l *Lane) Status() *Fast {
	l.mu.Lock()
	defer l.mu.Unlock()
	every := FastEveryDefault
	if l.plan != nil && l.plan.Every > 0 {
		every = l.plan.Every
	}
	return &Fast{On: l.st.On, Every: every, LastAt: l.lastAt, LastNew: l.lastNew}
}

const FastEveryDefault = 5

func night(t time.Time) bool { return t.Hour() >= 23 || t.Hour() < 7 }

// roundPages is this round's pages: every near one, and the next `far` far ones in turn.
func roundPages(p *FastPlan, far *int) []FastPage {
	var near, rest []FastPage
	for _, x := range p.Pages {
		if x.Near {
			near = append(near, x)
		} else {
			rest = append(rest, x)
		}
	}
	out := near
	n := p.FarPerRound
	if n <= 0 {
		n = 6
	}
	for i := 0; i < n && i < len(rest); i++ {
		out = append(out, rest[(*far+i)%len(rest)])
	}
	if len(rest) > 0 {
		*far = (*far + n) % len(rest)
	}
	return out
}

func (l *Lane) loop(ctx context.Context) {
	timer := time.NewTimer(30 * time.Second)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		case <-l.wake:
		}
		wait := l.round(ctx)
		timer.Reset(wait)
	}
}

// round reads one round and returns how long to wait for the next.
func (l *Lane) round(ctx context.Context) time.Duration {
	l.mu.Lock()
	on, pause := l.st.On, l.pause
	l.mu.Unlock()
	every := time.Duration(FastEveryDefault) * time.Minute
	if night(time.Now()) {
		every = nightEvery * time.Minute
	}
	if !on {
		return time.Hour
	}
	if time.Now().Before(pause) {
		return time.Until(pause)
	}
	if running, _ := runGoing(l.a.paths.Home); running {
		return every // the regular run reads Craigslist itself
	}
	if l.a.workIfDue(time.Now()) {
		return every // left from an earlier round; it opens Craigslist listings too
	}
	if l.plan == nil || time.Since(l.planAt) > time.Hour {
		p, err := l.fetchPlan(ctx)
		if err != nil {
			log.Printf("fast lane: no plan: %v", err)
			return every
		}
		l.plan, l.planAt = p, time.Now()
	}
	if l.plan.Every > 0 && !night(time.Now()) {
		every = time.Duration(l.plan.Every) * time.Minute
	}
	pages := roundPages(l.plan, &l.far)
	type found struct {
		search int64
		url    string
	}
	var fresh []found
	for i, pg := range pages {
		if i > 0 && !sleep(ctx, jitter()) {
			return every
		}
		cards, err := l.read(ctx, pg.URL)
		if err != nil {
			if errors.Is(err, errLimited) {
				l.limit(err)
				return time.Hour
			}
			log.Printf("fast lane: %s: %v", pg.Site, err)
			continue
		}
		l.mu.Lock()
		first := !l.st.Seeded[pg.URL]
		now := time.Now().Unix()
		for _, c := range cards {
			if _, ok := l.st.Seen[c.URL]; !ok {
				l.st.Seen[c.URL] = now
				if !first && names(c.Title, pg.Words) {
					fresh = append(fresh, found{pg.Search, c.URL})
				}
			}
		}
		l.st.Seeded[pg.URL] = true
		l.mu.Unlock()
	}
	if len(fresh) > openPerRound {
		fresh = fresh[:openPerRound]
	}
	bySearch := map[int64][]map[string]any{}
	for _, f := range fresh {
		if !sleep(ctx, jitter()) {
			break
		}
		item, err := l.open(ctx, f.url)
		if err != nil {
			if errors.Is(err, errLimited) {
				l.limit(err)
				break
			}
			log.Printf("fast lane: open %s: %v", f.url, err)
			continue
		}
		bySearch[f.search] = append(bySearch[f.search], item)
	}
	for s, items := range bySearch {
		var got map[string]any
		if err := l.a.api(ctx, map[string]any{"op": "fresh", "search": s, "items": items}, &got); err != nil {
			log.Printf("fast lane: VinVerdict: %v", err)
			continue
		}
		log.Printf("fast lane: search %d: sent %d, fit %v, now %v, later %v", s, len(items), got["matched"], got["now"], got["later"])
		l.a.wakeWork(got)
	}
	l.a.workIfDue(time.Now())
	l.mu.Lock()
	l.lastAt, l.lastNew = time.Now().Unix(), len(fresh)
	l.save()
	l.mu.Unlock()
	l.a.setProblem("")
	l.a.poke()
	return every
}

var errLimited = errors.New("Craigslist is limiting requests")

// paused: Craigslist limited this PC within the hour.
func (l *Lane) paused() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return time.Now().Before(l.pause)
}

func (l *Lane) limit(err error) {
	l.mu.Lock()
	l.pause = time.Now().Add(time.Hour)
	l.mu.Unlock()
	l.a.setProblem("Craigslist is limiting requests from this PC: the fast lane waits an hour.")
	log.Printf("fast lane: %v: paused for an hour", err)
}

func jitter() time.Duration { return 2*time.Second + time.Duration(rand.IntN(3000))*time.Millisecond }

func sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

const browserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

func (l *Lane) get(ctx context.Context, u string) ([]byte, error) {
	if _, ok := clPage(u); !ok {
		return nil, fmt.Errorf("not a Craigslist page: %s", u)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", browserUA)
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	res, err := l.web.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusTooManyRequests || res.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("%w (%d)", errLimited, res.StatusCode)
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return io.ReadAll(io.LimitReader(res.Body, 4<<20))
}

// clPage accepts only Craigslist's own https pages: the plan from VinVerdict can't point the agent anywhere else.
func clPage(u string) (string, bool) {
	if !strings.HasPrefix(u, "https://") {
		return "", false
	}
	host := strings.SplitN(strings.TrimPrefix(u, "https://"), "/", 2)[0]
	if host != "craigslist.org" && !strings.HasSuffix(host, ".craigslist.org") {
		return "", false
	}
	return u, true
}

func (l *Lane) read(ctx context.Context, u string) ([]Card, error) {
	b, err := l.get(ctx, u)
	if err != nil {
		return nil, err
	}
	if bytes.Contains(b, []byte("This IP has been automatically blocked")) {
		return nil, errLimited
	}
	return parseSearch(bytes.NewReader(b))
}

// open reads one new listing into the item VinVerdict takes ({u, t, p: 1, g: [lat, lng], at}).
func (l *Lane) open(ctx context.Context, u string) (map[string]any, error) {
	b, err := l.get(ctx, u)
	if err != nil {
		return nil, err
	}
	p, ok := parsePost(bytes.NewReader(b))
	if !ok {
		return nil, errors.New("not a listing page (deleted or flagged?)")
	}
	item := map[string]any{"u": u, "t": p.Text, "p": 1}
	if p.Lat != 0 && p.Lng != 0 {
		item["g"] = []float64{p.Lat, p.Lng}
	}
	if p.Posted > 0 {
		item["at"] = p.Posted
	}
	return item, nil
}

func (l *Lane) fetchPlan(ctx context.Context) (*FastPlan, error) {
	var p FastPlan
	if err := l.a.api(ctx, map[string]any{"op": "fast_plan"}, &p); err != nil {
		return nil, err
	}
	keep := p.Pages[:0]
	for _, x := range p.Pages {
		if _, ok := clPage(x.URL); ok {
			keep = append(keep, x)
		}
	}
	p.Pages = keep
	if len(p.Pages) == 0 {
		return nil, errors.New("no Craigslist pages (no active searches?)")
	}
	return &p, nil
}
