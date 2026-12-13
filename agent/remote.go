package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// Remote is remote.json in the collector's folder: what the phone asked for the next scheduled run. The collector
// reads it when the run starts (auto_collect.py remote_ask): a skip is used once, a hold re-schedules the run.
type Remote struct {
	SkipBefore int64 `json:"skip_before,omitempty"` // the first scheduled run before this (unix seconds) is skipped
	HoldUntil  int64 `json:"hold_until,omitempty"`  // a scheduled run before this waits until then
}

func readRemote(home string) Remote {
	var r Remote
	if b, err := os.ReadFile(filepath.Join(home, "remote.json")); err == nil {
		_ = json.Unmarshal(b, &r)
	}
	return r
}

func writeRemote(home string, r Remote) error {
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	tmp := filepath.Join(home, "remote.json.tmp")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(home, "remote.json"))
}

// RunEvery is the collector's schedule (auto_collect.py --schedule: every 6 hours).
const RunEvery = 6 * time.Hour

// upcoming is when the next search really happens: the scheduled time, unless the phone moved it (a hold) or skipped
// it (then the one after), or a snoozed run comes sooner.
func upcoming(next, snoozed int64, r Remote, now time.Time) int64 {
	n := now.Unix()
	best := int64(0)
	if next > n {
		best = next
		if r.SkipBefore > next {
			best = next + int64(RunEvery/time.Second)
		} else if r.HoldUntil > next {
			best = r.HoldUntil
		}
	}
	if snoozed > n && (best == 0 || snoozed < best) {
		best = snoozed
	}
	return best
}

func clock(t int64) string { return time.Unix(t, 0).Format("3:04 PM") }

// planSnooze moves the next scheduled run `minutes` later (15 minutes to 6 hours). It needs to know when that run is.
func planSnooze(r Remote, next int64, minutes int, now time.Time) (Remote, string, error) {
	if minutes < 15 || minutes > 360 {
		return r, "", errors.New("a snooze is 15 minutes to 6 hours")
	}
	if next <= now.Unix() {
		return r, "", errors.New("the PC doesn't know when its next run is (is the collector scheduled?)")
	}
	r.HoldUntil = next + int64(minutes)*60
	r.SkipBefore = 0
	return r, fmt.Sprintf("The %s run moves to %s.", clock(next), clock(r.HoldUntil)), nil
}

// planSkip skips the next scheduled run, or the catch-up run that replaces it if the PC sleeps through it (until 5
// hours after it, before the following one).
func planSkip(r Remote, next int64, now time.Time) (Remote, string, error) {
	if next <= now.Unix() {
		return r, "", errors.New("the PC doesn't know when its next run is (is the collector scheduled?)")
	}
	r.SkipBefore = next + 5*3600
	r.HoldUntil = 0
	return r, fmt.Sprintf("The %s run will be skipped; the next one is at %s.", clock(next), clock(next+int64(RunEvery/time.Second))), nil
}

// minutesArg reads a snooze's length from the phone ("60", "120").
func minutesArg(arg *string) (int, error) {
	if arg == nil {
		return 0, errors.New("no snooze length")
	}
	n, err := strconv.Atoi(*arg)
	if err != nil {
		return 0, errors.New("the snooze length isn't a number")
	}
	return n, nil
}
