package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// Status is what the PC tells VinVerdict every 20 seconds (agent_status.status): shown on the phone as "Your PC".
type Status struct {
	Version   string `json:"v"`
	Running   bool   `json:"running"`
	RunSince  int64  `json:"runSince,omitempty"`  // when the run going now started (unix seconds)
	Next      int64  `json:"next,omitempty"`      // the next scheduled run
	Upcoming  int64  `json:"upcoming,omitempty"`  // when the next search really happens (after a snooze or skip)
	HoldUntil int64  `json:"holdUntil,omitempty"` // the phone snoozed the next run until then
	Skip      bool   `json:"skip,omitempty"`      // the phone skipped the next run
	LastRun   int64  `json:"lastRun,omitempty"`   // when the last run's log was written
	Fast      *Fast  `json:"fast,omitempty"`      // the Craigslist fast lane (2b)
	Problem   string `json:"problem,omitempty"`   // what's wrong on the PC, in words
}

// Fast is the fast lane's state.
type Fast struct {
	On      bool  `json:"on"`
	Every   int   `json:"every"`             // minutes between checks
	LastAt  int64 `json:"lastAt,omitempty"`  // last check
	LastNew int   `json:"lastNew,omitempty"` // new listings in the last check
}

const createNoWindow = 0x08000000

// hidden runs a program without flashing a console window.
func hidden(cmd *exec.Cmd) *exec.Cmd {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	return cmd
}

// alive reports whether process pid is still going.
func alive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	var code uint32
	if err := windows.GetExitCodeProcess(h, &code); err != nil {
		return true
	}
	return code == 259 // STILL_ACTIVE
}

// runGoing reads the collector's run.lock (its process number): a run is going when that process is alive.
func runGoing(home string) (bool, int64) {
	p := filepath.Join(home, "run.lock")
	st, err := os.Stat(p)
	if err != nil {
		return false, 0
	}
	b, _ := os.ReadFile(p)
	pid, _ := strconv.Atoi(strings.TrimSpace(string(b)))
	if pid == 0 {
		// A run writing its number this second.
		return time.Since(st.ModTime()) < time.Minute, st.ModTime().Unix()
	}
	if !alive(pid) {
		return false, 0
	}
	return true, st.ModTime().Unix()
}

func lastRun(home string) int64 {
	if st, err := os.Stat(filepath.Join(home, "last-run.log")); err == nil {
		return st.ModTime().Unix()
	}
	return 0
}

// Schedule reads the collector's next run times from Task Scheduler, at most every 2 minutes (it starts PowerShell).
type Schedule struct {
	mu            sync.Mutex
	at            time.Time
	next, snoozed int64
}

const taskName = "VinVerdict collector"

func (s *Schedule) Get() (next, snoozed int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Since(s.at) < 2*time.Minute {
		return s.next, s.snoozed
	}
	s.at = time.Now()
	ps := `$r=@{}; foreach($n in '` + taskName + `','` + taskName + ` (snoozed)'){ $i = Get-ScheduledTaskInfo -TaskName $n -ErrorAction SilentlyContinue; ` +
		`if($i -and $i.NextRunTime){ $r[$n] = ([DateTimeOffset]$i.NextRunTime).ToUnixTimeSeconds() } }; $r | ConvertTo-Json -Compress`
	out, err := hidden(exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", ps)).Output()
	if err != nil {
		return s.next, s.snoozed
	}
	var m map[string]int64
	if json.Unmarshal(out, &m) == nil {
		s.next, s.snoozed = m[taskName], m[taskName+" (snoozed)"]
	}
	return s.next, s.snoozed
}

// Forget makes the next Get read Task Scheduler again (after a run starts or a snooze is set).
func (s *Schedule) Forget() {
	s.mu.Lock()
	s.at = time.Time{}
	s.mu.Unlock()
}

// siteNames are the collector's site keys as people know them.
var siteNames = map[string]string{"autotempest": "AutoTempest", "autotrader": "Autotrader", "carvana": "Carvana", "truecar": "TrueCar", "offerup": "OfferUp", "carmax": "CarMax", "facebook": "Facebook"}

// walledSites are the sites whose bot check refused a run in the last 3 days (collector-state.json "walls"; the
// collector clears a site when it gets in again, and --unblock clears them all).
func walledSites(home string, now time.Time) []string {
	b, err := os.ReadFile(filepath.Join(home, "collector-state.json"))
	if err != nil {
		return nil
	}
	var st struct {
		Walls map[string]float64 `json:"walls"`
	}
	if json.Unmarshal(b, &st) != nil {
		return nil
	}
	var out []string
	for k, at := range st.Walls {
		if name, ok := siteNames[k]; ok && now.Sub(time.Unix(int64(at), 0)) < 72*time.Hour {
			out = append(out, name)
		}
	}
	sort.Strings(out)
	return out
}

// wallProblem says what stopped the last search run on each site. "facebook" in the walls means Facebook is logged out
// in the search browser (the collector marks it so; Facebook has no bot check there), so it's said as a log-in.
func wallProblem(names []string) string {
	var walls []string
	facebook := false
	for _, n := range names {
		if n == "Facebook" {
			facebook = true
		} else {
			walls = append(walls, n)
		}
	}
	var out []string
	if facebook {
		out = append(out, "Facebook is logged out in the search browser, so it read only the first 24 listings a page: on the PC, the tray's Unblock sites, then log in.")
	}
	if len(walls) > 0 {
		out = append(out, joinNames(walls)+" blocked the last search run with a bot check: on the PC, the tray's Unblock sites.")
	}
	return strings.Join(out, " ")
}

// joinNames: "Autotrader", "Autotrader and TrueCar", "AutoTempest, Autotrader and TrueCar".
func joinNames(n []string) string {
	switch len(n) {
	case 0:
		return ""
	case 1:
		return n[0]
	}
	return strings.Join(n[:len(n)-1], ", ") + " and " + n[len(n)-1]
}
