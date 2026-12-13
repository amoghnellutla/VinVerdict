// VinVerdict agent: a small Windows tray program that connects the PC collector (tools/auto_collect.py) to the
// owner's phone. From the installed VinVerdict app he can see whether the PC is on, whether a search is running and
// when the next one is, and ask it to run now, snooze or skip the next run. The tray menu does the same at the PC.
//
// It talks only to VinVerdict (once, for where its Supabase is) and to that Supabase (a heartbeat every 20 seconds,
// with the collector key's hash: supabase/migrations/20261214_agent.sql). It runs only the collector, with fixed
// arguments; a command it doesn't know is refused.
//
// Build: agent\build.ps1 (agent\bin\vinverdict-agent.exe). Start with Windows: vinverdict-agent.exe --install.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const version = "1.0.0"

const runKey = `Software\Microsoft\Windows\CurrentVersion\Run`

func main() {
	home := flag.String("home", "", "the collector's folder (default: found automatically)")
	repo := flag.String("repo", "", "the VinVerdict folder (default: two folders up from this program)")
	install := flag.Bool("install", false, "start the agent when you sign in to Windows")
	uninstall := flag.Bool("uninstall", false, "stop starting it with Windows")
	once := flag.Bool("once", false, "send one heartbeat, print what the PC says, and exit (a check)")
	fastOnce := flag.Bool("fast-once", false, "read one round of the Craigslist fast lane, print what it did, and exit (a check)")
	readTest := flag.String("read-test", "", "read one Craigslist post the way a shared listing is read, print its text, and exit (a check: nothing is sent)")
	flag.Parse()

	exe, _ := os.Executable()
	if *install || *uninstall {
		os.Exit(autostart(*install, exe, *home, *repo))
	}

	// One agent at a time.
	name, _ := windows.UTF16PtrFromString(`Local\VinVerdictAgent`)
	if _, err := windows.CreateMutex(nil, false, name); err == windows.ERROR_ALREADY_EXISTS {
		fmt.Println("The VinVerdict agent is already running (see the tray).")
		return
	}

	h, err := findHome(*home, os.Getenv("LOCALAPPDATA"))
	if err != nil {
		fail(err)
	}
	if *fastOnce || *readTest != "" {
		log.SetOutput(os.Stdout)
	} else {
		logTo(h)
	}
	py, script, err := findRepo(*repo, exe)
	if err != nil {
		fail(err)
	}
	col, err := readCollector(h)
	if err != nil {
		fail(err)
	}
	a := &Agent{paths: Paths{Home: h, Python: py, Script: script}, col: col, hash: keyHash(col.Key), changed: make(chan struct{}, 1), reads: make(chan Command, 20)}

	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	if *readTest != "" {
		a.lane = newLane(a)
		if err := a.readTest(ctx, *readTest); err != nil {
			fmt.Println("couldn't read it:", err)
			os.Exit(1)
		}
		return
	}
	for {
		s, err := supaConfig(ctx, h, col)
		if err == nil {
			a.supa = s
			break
		}
		if *once || *fastOnce {
			fail(err)
		}
		log.Printf("waiting for VinVerdict: %v", err)
		time.Sleep(30 * time.Second)
	}

	if *fastOnce {
		a.lane = newLane(a)
		wait := a.lane.round(ctx)
		st := a.lane.Status()
		fmt.Printf("round done: %d new listings; next round in %s; problem: %q\n", st.LastNew, wait.Round(time.Second), a.problem)
		return
	}
	if *once {
		a.lane = newLane(a)
		st := a.status()
		cmds, err := a.supa.beat(ctx, a.hash, st)
		fmt.Printf("collector folder: %s\nstatus sent: %+v\nheartbeat: %v, commands waiting: %d\n", h, st, errText(err), len(cmds))
		for _, c := range cmds {
			ok, said := a.handle(c)
			_ = a.supa.done(ctx, a.hash, c.ID, ok, said)
			fmt.Printf("  %s %s: %v %s\n", c.Kind, deref(c.Arg), ok, said)
		}
		return
	}
	log.Printf("agent %s started (collector folder %s)", version, h)
	a.lane = newLane(a)
	go a.loop(ctx)
	go a.lane.loop(ctx)
	go a.reader(ctx)
	runTray(a, stop)
}

func errText(err error) string {
	if err == nil {
		return "ok"
	}
	return err.Error()
}

// fail shows the problem in a message box: the agent has no console window.
func fail(err error) {
	log.Print(err)
	t, _ := windows.UTF16PtrFromString("VinVerdict agent")
	m, _ := windows.UTF16PtrFromString(err.Error())
	windows.MessageBox(0, m, t, windows.MB_OK|windows.MB_ICONWARNING)
	os.Exit(1)
}

// logTo keeps the agent's log in the collector's folder (agent.log, started over past 1 MB).
func logTo(home string) {
	p := filepath.Join(home, "agent.log")
	if st, err := os.Stat(p); err == nil && st.Size() > 1<<20 {
		_ = os.Rename(p, p+".old")
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		log.SetOutput(io.Discard)
		return
	}
	log.SetOutput(f)
}

func autostart(on bool, exe, home, repo string) int {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		fmt.Println("Couldn't open the startup list:", err)
		return 1
	}
	defer k.Close()
	if !on {
		_ = k.DeleteValue("VinVerdict agent")
		fmt.Println("The agent no longer starts with Windows.")
		return 0
	}
	cmd := `"` + exe + `"`
	if home != "" {
		cmd += ` --home "` + home + `"`
	}
	if repo != "" {
		cmd += ` --repo "` + repo + `"`
	}
	if err := k.SetStringValue("VinVerdict agent", cmd); err != nil {
		fmt.Println("Couldn't add it:", err)
		return 1
	}
	fmt.Println("The agent now starts when you sign in to Windows. Starting it now…")
	_ = exec.Command(exe).Start()
	return 0
}
