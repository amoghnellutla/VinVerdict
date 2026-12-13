package main

import (
	"fmt"
	"log"
	"os/exec"
	"strings"
	"time"

	"fyne.io/systray"
)

// runTray shows the agent in the Windows tray (next to the clock). It blocks until Quit.
func runTray(a *Agent, stop func()) {
	systray.Run(func() { trayReady(a) }, stop)
}

func trayReady(a *Agent) {
	if ic := trayIcon(); ic != nil {
		systray.SetIcon(ic)
	}
	systray.SetTooltip("VinVerdict agent")
	head := systray.AddMenuItem("VinVerdict agent", "")
	head.Disable()
	line := systray.AddMenuItem("Checking…", "")
	line.Disable()
	systray.AddSeparator()
	runNow := systray.AddMenuItem("Run a search now", "Search now, in the screen's corner")
	snooze := systray.AddMenuItem("Snooze the next run", "")
	s1 := snooze.AddSubMenuItem("1 hour", "")
	s2 := snooze.AddSubMenuItem("2 hours", "")
	skip := systray.AddMenuItem("Skip the next run", "")
	resume := systray.AddMenuItem("Put the next run back on time", "")
	fast := systray.AddMenuItemCheckbox("Fast lane: Craigslist every 5 min", "New Craigslist listings within minutes; a verified Great deal goes to your phone as Just listed", true)
	systray.AddSeparator()
	alerts := systray.AddMenuItem("Open Alerts", "")
	search := systray.AddMenuItem("Open Auto search", "")
	report := systray.AddMenuItem("Open the last run's report", "")
	unblock := systray.AddMenuItem("Unblock sites…", "Opens the sites whose bot check refused a run, in the search browser, to pass the check by hand once")
	systray.AddSeparator()
	quit := systray.AddMenuItem("Quit the agent", "Scheduled runs still happen; the phone just can't reach the PC")

	redraw := func() {
		st := a.status()
		a.mu.Lock()
		online := a.online
		a.mu.Unlock()
		text := trayLine(st, online, time.Now())
		line.SetTitle(text)
		systray.SetTooltip("VinVerdict agent: " + text)
		if st.Running {
			runNow.Disable()
		} else {
			runNow.Enable()
		}
		if st.Fast != nil && st.Fast.On {
			fast.Check()
			title := "Fast lane: Craigslist every 5 min"
			if st.Fast.LastAt > 0 {
				title += fmt.Sprintf(" (last %s, %d new)", clock(st.Fast.LastAt), st.Fast.LastNew)
			}
			fast.SetTitle(title)
		} else {
			fast.Uncheck()
			fast.SetTitle("Fast lane: off")
		}
		if st.HoldUntil > 0 || st.Skip {
			resume.Show()
		} else {
			resume.Hide()
		}
	}
	redraw()

	say := func(ok bool, said string) {
		log.Printf("tray: ok=%v %s", ok, said)
		redraw()
	}
	go func() {
		tick := time.NewTicker(30 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				redraw()
			case <-a.changed:
				redraw()
			case <-runNow.ClickedCh:
				if err := a.startRun(true); err != nil {
					say(false, err.Error())
				} else {
					say(true, "started")
				}
			case <-s1.ClickedCh:
				say(a.handle(Command{Kind: "snooze", Arg: ptr("60")}))
			case <-s2.ClickedCh:
				say(a.handle(Command{Kind: "snooze", Arg: ptr("120")}))
			case <-skip.ClickedCh:
				say(a.handle(Command{Kind: "skip"}))
			case <-fast.ClickedCh:
				if a.lane != nil {
					say(true, a.lane.Set(!fast.Checked()))
				}
			case <-resume.ClickedCh:
				say(a.handle(Command{Kind: "resume"}))
			case <-alerts.ClickedCh:
				open(strings.TrimRight(a.col.Base, "/") + "/alerts")
			case <-search.ClickedCh:
				open(strings.TrimRight(a.col.Base, "/") + "/searches")
			case <-report.ClickedCh:
				open(a.paths.Home + `\last-run.html`)
			case <-unblock.ClickedCh:
				if err := a.startUnblock(); err != nil {
					say(false, err.Error())
				}
			case <-quit.ClickedCh:
				systray.Quit()
				return
			}
		}
	}()
}

// trayLine is the one line of status at the top of the menu.
func trayLine(st Status, online bool, now time.Time) string {
	var parts []string
	switch {
	case st.Running:
		parts = append(parts, fmt.Sprintf("Searching now (since %s)", clock(st.RunSince)))
	case st.Skip && st.Upcoming > 0:
		parts = append(parts, "Next run skipped; then "+clock(st.Upcoming))
	case st.Upcoming > 0:
		parts = append(parts, "Next run "+when(st.Upcoming, now))
	default:
		parts = append(parts, "No run scheduled")
	}
	if !online {
		parts = append(parts, "phone can't reach it (offline)")
	}
	return strings.Join(parts, ", ")
}

// when says a time the way a person would: "7:48 AM", or "tomorrow 1:48 AM".
func when(t int64, now time.Time) string {
	at := time.Unix(t, 0)
	y1, m1, d1 := at.Date()
	y2, m2, d2 := now.Date()
	if y1 == y2 && m1 == m2 && d1 == d2 {
		return clock(t)
	}
	if tomorrow := now.AddDate(0, 0, 1); at.Year() == tomorrow.Year() && at.YearDay() == tomorrow.YearDay() {
		return "tomorrow " + clock(t)
	}
	return at.Format("Mon 3:04 PM")
}

func ptr(s string) *string { return &s }

// open opens a page or file the agent itself chose (never one from the network).
func open(target string) {
	_ = hidden(exec.Command("rundll32", "url.dll,FileProtocolHandler", target)).Start()
}
