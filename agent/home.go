package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
)

// Paths is where the PC collector (tools/auto_collect.py) keeps its files, and how to start it.
type Paths struct {
	Home   string // collector.json, run.lock, remote.json, last-run.log, runs\
	Python string // the repo's pythonw.exe (no console window)
	Script string // tools\auto_collect.py
}

// Collector is the part of collector.json the agent reads: the collector key and VinVerdict's address.
type Collector struct {
	Key  string `json:"key"`
	Base string `json:"base"`
}

var keyPattern = regexp.MustCompile(`^vvc_[0-9a-f]{48}$`)

// findHome finds the collector's folder. Python from the Microsoft Store writes %LOCALAPPDATA% somewhere else
// (Packages\PythonSoftwareFoundation.Python.*\LocalCache\Local), so both places are looked in; the one whose
// collector.json was saved last wins.
func findHome(override, localAppData string) (string, error) {
	if override != "" {
		return override, nil
	}
	if env := os.Getenv("VV_COLLECTOR_HOME"); env != "" {
		return env, nil
	}
	candidates := []string{filepath.Join(localAppData, "VinVerdict")}
	store, _ := filepath.Glob(filepath.Join(localAppData, "Packages", "PythonSoftwareFoundation.Python.*", "LocalCache", "Local", "VinVerdict"))
	candidates = append(candidates, store...)
	type found struct {
		dir string
		at  int64
	}
	var have []found
	for _, c := range candidates {
		if st, err := os.Stat(filepath.Join(c, "collector.json")); err == nil {
			have = append(have, found{c, st.ModTime().UnixNano()})
		}
	}
	if len(have) == 0 {
		return "", errors.New("the collector isn't set up on this PC yet (no collector.json): run tools/auto_collect.py --setup first")
	}
	sort.Slice(have, func(i, j int) bool { return have[i].at > have[j].at })
	return have[0].dir, nil
}

// findRepo finds pythonw.exe and the collector script from where the agent is: agent\bin\vinverdict-agent.exe in the
// repo, so the repo is two folders up.
func findRepo(override, exe string) (python, script string, err error) {
	root := override
	if root == "" {
		root = filepath.Dir(filepath.Dir(filepath.Dir(exe)))
	}
	python = filepath.Join(root, ".venv", "Scripts", "pythonw.exe")
	script = filepath.Join(root, "tools", "auto_collect.py")
	for _, p := range []string{python, script} {
		if _, e := os.Stat(p); e != nil {
			return "", "", errors.New("can't find " + p + " (start the agent with --repo <the VinVerdict folder>)")
		}
	}
	return python, script, nil
}

func readCollector(home string) (Collector, error) {
	var c Collector
	b, err := os.ReadFile(filepath.Join(home, "collector.json"))
	if err != nil {
		return c, err
	}
	if err := json.Unmarshal(b, &c); err != nil {
		return c, err
	}
	if !keyPattern.MatchString(c.Key) {
		return c, errors.New("collector.json has no valid collector key")
	}
	if c.Base == "" {
		c.Base = "https://vinverdict.vercel.app"
	}
	return c, nil
}

// keyHash is what VinVerdict knows the key by (sha256, hex: lib/searches/store.ts collectorHash). The key itself never
// leaves the PC except to VinVerdict's own API.
func keyHash(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}
