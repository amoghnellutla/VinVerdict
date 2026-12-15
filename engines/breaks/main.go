package main

import (
	"archive/zip"
	"bufio"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// NHTSA's flat files (static.nhtsa.gov/odi/ffdd/): complaints and manufacturer communications, in 5-year chunks by the
// date NHTSA received them; the current chunk is named for the years so far ("2025-2026").
const ffdd = "https://static.nhtsa.gov/odi/ffdd/"

func chunks(dir, prefix string, now time.Time) []string {
	y := now.Year()
	var out []string
	for start := 2010; start <= y; start += 5 {
		end := start + 4
		if end >= y {
			end = y
		}
		out = append(out, fmt.Sprintf("%s%s/%s_RECEIVED_%d-%d.zip", ffdd, dir, prefix, start, end))
	}
	return out
}

var (
	client      = &http.Client{Timeout: 10 * time.Minute}
	errNotFound = errors.New("not on NHTSA's site yet")
)

// fetch saves a file to dir (reusing one already there when keep is set). The current chunk can lag the new year by
// a few days: a 404 then tries last year's name.
func fetch(u, dir string, keep bool) (string, error) {
	if keep {
		if p := filepath.Join(dir, filepath.Base(u)); fileExists(p) {
			return p, nil
		}
	}
	try := []string{u}
	if strings.HasSuffix(u, fmt.Sprintf("-%d.zip", time.Now().Year())) {
		try = append(try, strings.Replace(u, fmt.Sprintf("-%d.zip", time.Now().Year()), fmt.Sprintf("-%d.zip", time.Now().Year()-1), 1))
	}
	for _, at := range try {
		req, _ := http.NewRequest(http.MethodGet, at, nil)
		req.Header.Set("User-Agent", "VinVerdict-breaks/1 (monthly public-data refresh)")
		res, err := client.Do(req)
		if err != nil {
			return "", err
		}
		if res.StatusCode == http.StatusNotFound {
			res.Body.Close()
			continue
		}
		if res.StatusCode != http.StatusOK {
			res.Body.Close()
			return "", fmt.Errorf("%s: HTTP %d", at, res.StatusCode)
		}
		// Written under a temporary name and renamed when complete, so a stopped run never leaves half a file to reuse.
		p := filepath.Join(dir, filepath.Base(u))
		f, err := os.Create(p + ".part")
		if err != nil {
			res.Body.Close()
			return "", err
		}
		_, err = io.Copy(f, io.LimitReader(res.Body, 3<<30))
		res.Body.Close()
		if cerr := f.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			os.Remove(p + ".part")
			return "", err
		}
		return p, os.Rename(p+".part", p)
	}
	return "", fmt.Errorf("%s: %w", u, errNotFound)
}

func fileExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.Size() > 0
}

// cp1252 maps the Windows-1252 bytes 0x80-0x9F (NHTSA's files are Windows text) to their characters.
var cp1252 = [32]rune{'€', '\uFFFD', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\uFFFD', 'Ž', '\uFFFD',
	'\uFFFD', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\uFFFD', 'ž', 'Ÿ'}

// text reads a line as UTF-8 when it is, and as Windows-1252 when it isn't.
func text(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	r := make([]rune, len(b))
	for i, c := range b {
		switch {
		case c >= 0x80 && c < 0xA0:
			r[i] = cp1252[c-0x80]
		default:
			r[i] = rune(c)
		}
	}
	return string(r)
}

// eachLine calls fn with every line of the zip's .txt files.
func eachLine(zipPath string, fn func(string)) error {
	z, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer z.Close()
	for _, f := range z.File {
		if !strings.HasSuffix(strings.ToLower(f.Name), ".txt") {
			continue
		}
		r, err := f.Open()
		if err != nil {
			return err
		}
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 1<<20), 1<<24)
		for sc.Scan() {
			fn(text(sc.Bytes()))
		}
		err = sc.Err()
		r.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// decode asks NHTSA's vPIC what each VIN pattern is, 50 at a time; known ones come from the cache.
func decode(patterns []string, cache map[string]Kind) error {
	var todo []string
	for _, p := range patterns {
		if _, ok := cache[p]; !ok {
			todo = append(todo, p)
		}
	}
	for i := 0; i < len(todo); i += 50 {
		batch := todo[i:min(i+50, len(todo))]
		form := url.Values{"format": {"json"}, "data": {strings.Join(batch, ";")}}
		res, err := client.PostForm("https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVINValuesBatch/", form)
		if err != nil {
			return err
		}
		var body struct {
			Results []struct {
				VIN, FuelTypePrimary, ElectrificationLevel string
			}
		}
		err = json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(&body)
		res.Body.Close()
		if err != nil {
			return err
		}
		for _, r := range body.Results {
			e := strings.ToUpper(r.ElectrificationLevel)
			switch {
			case strings.Contains(e, "PHEV"):
				cache[r.VIN] = PlugIn
			case strings.Contains(e, "HEV"):
				cache[r.VIN] = Hybrid
			case r.FuelTypePrimary != "":
				cache[r.VIN] = Gas
			default:
				cache[r.VIN] = Unknown
			}
		}
		time.Sleep(time.Second)
	}
	return nil
}

type Output struct {
	V       int                        `json:"v"`
	Built   string                     `json:"built"`
	Sources []string                   `json:"sources"`
	Cars    map[string]map[string]Year `json:"cars"`
}

func run(out, cachePath, dir string, keep bool, now time.Time) error {
	cache := map[string]Kind{}
	if b, err := os.ReadFile(cachePath); err == nil {
		_ = json.Unmarshal(b, &cache)
	}
	var complaints []Complaint
	var bulletins []Bulletin
	var sources []string
	read := func(urls []string, fn func(string)) error {
		for i, u := range urls {
			p, err := fetch(u, dir, keep)
			// A chunk that starts this year may not be posted yet in its first days.
			if errors.Is(err, errNotFound) && i == len(urls)-1 && strings.Contains(u, fmt.Sprintf("_%d-", now.Year())) {
				continue
			}
			if err != nil {
				return err
			}
			sources = append(sources, u)
			if err := eachLine(p, fn); err != nil {
				return fmt.Errorf("%s: %w", u, err)
			}
			if !keep {
				os.Remove(p)
			}
		}
		return nil
	}
	if err := read(chunks("cmpl", "COMPLAINTS", now), func(l string) {
		if c, ok := ParseComplaint(l); ok {
			complaints = append(complaints, c)
		}
	}); err != nil {
		return err
	}
	if err := read(chunks("tsbs", "TSBS", now), func(l string) {
		if b, ok := ParseBulletin(l); ok {
			bulletins = append(bulletins, b)
		}
	}); err != nil {
		return err
	}
	if len(complaints) < 1000 {
		return errors.New("too few Camry and Accord complaints read: NHTSA's files may have changed shape")
	}
	seen := map[string]bool{}
	var patterns []string
	for _, c := range complaints {
		if p := Pattern(c.VIN); p != "" && !seen[p] {
			seen[p] = true
			patterns = append(patterns, p)
		}
	}
	sort.Strings(patterns)
	if err := decode(patterns, cache); err != nil {
		return fmt.Errorf("vPIC: %w", err)
	}
	cars := Build(complaints, cache, bulletins)
	// The date moves only when the numbers do, so the monthly job commits only a real change.
	built := now.UTC().Format("2006-01-02")
	if old, err := os.ReadFile(out); err == nil {
		var was Output
		if json.Unmarshal(old, &was) == nil && was.Built != "" {
			same, _ := json.Marshal(Output{V: 1, Built: was.Built, Sources: sources, Cars: cars})
			prev, _ := json.Marshal(was)
			if string(same) == string(prev) {
				built = was.Built
			}
		}
	}
	b, err := json.MarshalIndent(Output{V: 1, Built: built, Sources: sources, Cars: cars}, "", " ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(out, append(b, '\n'), 0o644); err != nil {
		return err
	}
	cb, _ := json.MarshalIndent(cache, "", " ")
	if err := os.WriteFile(cachePath, append(cb, '\n'), 0o644); err != nil {
		return err
	}
	hybrids := 0
	for _, c := range complaints {
		if IsHybrid(c, cache) {
			hybrids++
		}
	}
	fmt.Printf("%d Camry and Accord complaint rows, %d from hybrids; %d VIN patterns; %d hybrid bulletins. Wrote %s.\n", len(complaints), hybrids, len(patterns), len(bulletins), out)
	return nil
}

func main() {
	out := flag.String("out", "../../src/lib/breaks/data.json", "where to write the data")
	cache := flag.String("cache", "vin-patterns.json", "decoded VIN patterns (kept between runs)")
	keep := flag.String("keep", "", "a folder to keep NHTSA's downloads in and reuse (default: a temporary folder)")
	flag.Parse()
	dir := *keep
	if dir == "" {
		tmp, err := os.MkdirTemp("", "vv-breaks")
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		defer os.RemoveAll(tmp)
		dir = tmp
	} else if err := os.MkdirAll(dir, 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := run(*out, *cache, dir, *keep != "", time.Now()); err != nil {
		fmt.Fprintln(os.Stderr, "breaks:", err)
		os.Exit(1)
	}
}
