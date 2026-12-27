package main

import (
	"bytes"
	"errors"
	"image/png"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 13, 1, 0, 0, 0, time.Local)

func TestSnoozeMovesTheNextRun(t *testing.T) {
	next := time.Date(2026, 12, 13, 1, 48, 0, 0, time.Local).Unix()
	r, said, err := planSnooze(Remote{SkipBefore: 99}, next, 60, now)
	if err != nil || r.HoldUntil != next+3600 || r.SkipBefore != 0 {
		t.Fatalf("got %+v %v", r, err)
	}
	if said != "The 1:48 AM run moves to 2:48 AM." {
		t.Fatalf("said %q", said)
	}
	for _, m := range []int{0, 14, 361, -60} {
		if _, _, err := planSnooze(Remote{}, next, m, now); err == nil {
			t.Fatalf("a %d-minute snooze was accepted", m)
		}
	}
	if _, _, err := planSnooze(Remote{}, 0, 60, now); err == nil {
		t.Fatal("a snooze with no known next run was accepted")
	}
}

func TestSkipCoversACatchUpRun(t *testing.T) {
	next := now.Add(48 * time.Minute).Unix()
	r, said, err := planSkip(Remote{HoldUntil: 5}, next, now)
	if err != nil || r.SkipBefore != next+5*3600 || r.HoldUntil != 0 {
		t.Fatalf("got %+v %v", r, err)
	}
	if said != "The 1:48 AM run will be skipped; the next one is at 7:48 AM." {
		t.Fatalf("said %q", said)
	}
}

func TestUpcoming(t *testing.T) {
	n := now.Unix()
	next := n + 48*60
	if got := upcoming(next, 0, Remote{}, now); got != next {
		t.Fatalf("plain: %d", got)
	}
	if got := upcoming(next, 0, Remote{HoldUntil: next + 3600}, now); got != next+3600 {
		t.Fatalf("held: %d", got)
	}
	if got := upcoming(next, 0, Remote{SkipBefore: next + 5*3600}, now); got != next+6*3600 {
		t.Fatalf("skipped: %d", got)
	}
	if got := upcoming(next, n+600, Remote{}, now); got != n+600 {
		t.Fatalf("a snoozed run sooner: %d", got)
	}
	if got := upcoming(0, 0, Remote{}, now); got != 0 {
		t.Fatalf("nothing scheduled: %d", got)
	}
}

func TestRemoteFileRoundTrip(t *testing.T) {
	d := t.TempDir()
	if r := readRemote(d); r != (Remote{}) {
		t.Fatalf("missing file: %+v", r)
	}
	want := Remote{HoldUntil: 1800000000}
	if err := writeRemote(d, want); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(d, "remote.json"))
	if string(b) != `{"hold_until":1800000000}` {
		t.Fatalf("file %s (the collector reads these names)", b)
	}
	if got := readRemote(d); got != want {
		t.Fatalf("read back %+v", got)
	}
}

func TestUnknownCommandsAreRefused(t *testing.T) {
	a := &Agent{paths: Paths{Home: t.TempDir()}, changed: make(chan struct{}, 1)}
	for _, k := range []string{"", "exec", "shell", "RUN", "delete"} {
		if ok, _ := a.handle(Command{Kind: k}); ok {
			t.Fatalf("%q was done", k)
		}
	}
	if ok, said := a.handle(Command{Kind: "snooze", Arg: ptr("soon")}); ok || said == "" {
		t.Fatal("a snooze without a number was done")
	}
}

func TestFindHome(t *testing.T) {
	local := t.TempDir()
	if _, err := findHome("", local); err == nil {
		t.Fatal("found a home with no collector.json")
	}
	plain := filepath.Join(local, "VinVerdict")
	store := filepath.Join(local, "Packages", "PythonSoftwareFoundation.Python.3.11_qbz5n2kfra8p0", "LocalCache", "Local", "VinVerdict")
	for i, d := range []string{plain, store} {
		_ = os.MkdirAll(d, 0o700)
		p := filepath.Join(d, "collector.json")
		_ = os.WriteFile(p, []byte(`{}`), 0o600)
		_ = os.Chtimes(p, now.Add(time.Duration(i)*time.Hour), now.Add(time.Duration(i)*time.Hour))
	}
	t.Setenv("VV_COLLECTOR_HOME", "")
	if got, _ := findHome("", local); got != store {
		t.Fatalf("the Store Python's folder (saved last) should win, got %s", got)
	}
	if got, _ := findHome("X", local); got != "X" {
		t.Fatal("--home is ignored")
	}
}

func TestCollectorKey(t *testing.T) {
	d := t.TempDir()
	_ = os.WriteFile(filepath.Join(d, "collector.json"), []byte(`{"key":"vvc_`+string(bytes.Repeat([]byte("a"), 48))+`"}`), 0o600)
	c, err := readCollector(d)
	if err != nil || c.Base != "https://vinverdict.vercel.app" {
		t.Fatalf("%+v %v", c, err)
	}
	_ = os.WriteFile(filepath.Join(d, "collector.json"), []byte(`{"key":"not-a-key"}`), 0o600)
	if _, err := readCollector(d); err == nil {
		t.Fatal("a bad key was accepted")
	}
	// The same hash VinVerdict computes (lib/searches/store.ts collectorHash).
	if keyHash("abc") != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatal("hash differs")
	}
}

func TestSupabaseAddressIsChecked(t *testing.T) {
	for url, ok := range map[string]bool{
		"https://abcd.supabase.co":              true,
		"http://abcd.supabase.co":               false,
		"https://abcd.supabase.co.evil.example": false,
		"https://evil.example/abcd.supabase.co": false,
		"https://user@abcd.supabase.co":         false,
		"https://abcd.supabase.co:8443":         false,
	} {
		if validSupa(Supa{URL: url, Key: "sb_publishable_x"}) != ok {
			t.Fatalf("%s: want %v", url, ok)
		}
	}
}

func TestTrayLine(t *testing.T) {
	n := now.Unix()
	cases := []struct {
		st     Status
		online bool
		want   string
	}{
		{Status{Upcoming: n + 48*60}, true, "Next run 1:48 AM"},
		{Status{Upcoming: n + 25*3600}, true, "Next run tomorrow 2:00 AM"},
		{Status{Running: true, RunSince: n - 300}, false, "Searching now (since 12:55 AM), phone can't reach it (offline)"},
		{Status{Skip: true, Upcoming: n + 7*3600}, true, "Next run skipped; then 8:00 AM"},
		{Status{}, true, "No run scheduled"},
	}
	for _, c := range cases {
		if got := trayLine(c.st, c.online, now); got != c.want {
			t.Fatalf("got %q want %q", got, c.want)
		}
	}
}

func TestTrayIconIsAnIco(t *testing.T) {
	b := trayIcon()
	if len(b) < 22 || b[2] != 1 || b[4] != 1 || b[6] != 32 {
		t.Fatalf("not a 32px .ico: % x", b[:min(len(b), 16)])
	}
	if _, err := png.Decode(bytes.NewReader(b[22:])); err != nil {
		t.Fatal(err)
	}
}

func TestWalledSites(t *testing.T) {
	home := t.TempDir()
	now := time.Unix(1_800_000_000, 0)
	state := `{"done": {}, "walls": {"truecar": 1799990000, "autotrader": 1799999000, "carmax": 1700000000, "nowhere": 1799999000}}`
	if err := os.WriteFile(filepath.Join(home, "collector-state.json"), []byte(state), 0o600); err != nil {
		t.Fatal(err)
	}
	got := walledSites(home, now)
	if len(got) != 2 || got[0] != "Autotrader" || got[1] != "TrueCar" {
		t.Fatalf("walled sites: %v (the old CarMax one and an unknown key are left out)", got)
	}
	if s := joinNames(got); s != "Autotrader and TrueCar" {
		t.Fatalf("joinNames: %q", s)
	}
	if s := joinNames([]string{"A", "B", "C"}); s != "A, B and C" {
		t.Fatalf("joinNames: %q", s)
	}
	if walledSites(t.TempDir(), now) != nil {
		t.Fatal("no state file: none")
	}
}

func TestWallProblem(t *testing.T) {
	if s := wallProblem(nil); s != "" {
		t.Fatalf("no walls: %q", s)
	}
	if s := wallProblem([]string{"Autotrader", "TrueCar"}); s != "Autotrader and TrueCar blocked the last search run with a bot check: on the PC, the tray's Unblock sites." {
		t.Fatalf("bot checks: %q", s)
	}
	// Facebook in the walls means it was read logged out, on purpose (Amogh, 2026-12-16): never a problem, never "a bot check".
	if s := wallProblem([]string{"Facebook", "TrueCar"}); s != "TrueCar blocked the last search run with a bot check: on the PC, the tray's Unblock sites." {
		t.Fatalf("Facebook logged out: %q", s)
	}
	if s := wallProblem([]string{"Facebook"}); s != "" {
		t.Fatalf("Facebook only: %q", s)
	}
}

func TestAPromisingListingStartsItsDeepCheckOnceAnHour(t *testing.T) {
	home := t.TempDir()
	var ran []string
	var fail error
	a := &Agent{paths: Paths{Home: home}, launch: func(args ...string) error {
		ran = append(ran, strings.Join(args, " "))
		return fail
	}}
	now := time.Now()
	step := func(got map[string]any, at time.Time, want bool, runs int) {
		t.Helper()
		a.wakeWork(got)
		if ok := a.workIfDue(at); ok != want || len(ran) != runs {
			t.Fatalf("%v: started %v (want %v), %d starts (want %d)", got, ok, want, len(ran), runs)
		}
	}
	// As the answer arrives: a number decoded from JSON, or none from an older VinVerdict.
	step(map[string]any{"matched": 1.0}, now, false, 0)
	step(map[string]any{"wake": 0.0}, now, false, 0)
	step(map[string]any{"wake": "2"}, now, false, 0)

	// A run is going: not now, but not forgotten.
	lock := filepath.Join(home, "run.lock")
	if err := os.WriteFile(lock, []byte(strconv.Itoa(os.Getpid())), 0o600); err != nil {
		t.Fatal(err)
	}
	step(map[string]any{"wake": 2.0}, now, false, 0)
	if err := os.Remove(lock); err != nil {
		t.Fatal(err)
	}
	step(nil, now, true, 1)
	step(nil, now.Add(2*time.Hour), false, 1) // nothing new since

	// Another within the hour waits for the hour to pass.
	step(map[string]any{"wake": 1.0}, now.Add(30*time.Minute), false, 1)
	step(nil, now.Add(61*time.Minute), true, 2)

	// A start that failed is tried again, an hour later.
	fail = errors.New("no Python")
	later := now.Add(3 * time.Hour)
	step(map[string]any{"wake": 1.0}, later, false, 3)
	step(nil, later.Add(time.Minute), false, 3)
	fail = nil
	step(nil, later.Add(time.Hour), true, 4)
	for _, r := range ran {
		if r != "--work" {
			t.Fatalf("started with %q", r)
		}
	}
}
