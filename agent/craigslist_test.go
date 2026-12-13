package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestParseSearch(t *testing.T) {
	f, err := os.Open("testdata/cl-search.html")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	cards, err := parseSearch(f)
	if err != nil {
		t.Fatal(err)
	}
	if len(cards) < 50 {
		t.Fatalf("only %d cards", len(cards))
	}
	for _, c := range cards {
		if !strings.HasPrefix(c.URL, "https://www.craigslist.org/view/d/") || c.Title == "" {
			t.Fatalf("odd card %+v", c)
		}
		if c.Price != 0 && c.Price < 5000 {
			t.Fatalf("under the search's min price: %+v", c)
		}
	}
}

func TestListingURL(t *testing.T) {
	for raw, want := range map[string]string{
		"https://www.craigslist.org/view/d/raleigh-2014-toyota-camry/r74h5Wfp64pT?x=1#y": "https://www.craigslist.org/view/d/raleigh-2014-toyota-camry/r74h5Wfp64pT",
		"https://raleigh.craigslist.org/cto/d/raleigh-2014-camry/7801234567.html":        "https://raleigh.craigslist.org/cto/d/raleigh-2014-camry/7801234567.html",
		"http://www.craigslist.org/view/d/a/b":                                           "",
		"https://craigslist.org.evil.example/view/d/a/b":                                 "",
		"https://www.craigslist.org/search/area/raleigh":                                 "",
		"javascript:alert(1)": "",
	} {
		got, ok := listingURL(raw)
		if got != want || ok != (want != "") {
			t.Fatalf("%s: got %q", raw, got)
		}
	}
}

// The lines VinVerdict's reader takes (lib/deal/collect.ts cardToCar): testdata/cl-post.txt is checked on both sides,
// here (the Go reader writes exactly it) and in src/lib/searches/fast-lane.test.ts (VinVerdict reads it right).
func TestParsePostMatchesTheGoldenText(t *testing.T) {
	f, err := os.Open("testdata/cl-post.html")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	p, ok := parsePost(f)
	if !ok {
		t.Fatal("not read")
	}
	if os.Getenv("UPDATE_GOLDEN") == "1" {
		_ = os.WriteFile("testdata/cl-post.txt", []byte(p.Text+"\n"), 0o644)
	}
	want, _ := os.ReadFile("testdata/cl-post.txt")
	if p.Text+"\n" != strings.ReplaceAll(string(want), "\r\n", "\n") {
		t.Fatalf("text changed (run with UPDATE_GOLDEN=1 if on purpose):\n%s", p.Text)
	}
	if p.Lat != 35.7667 || p.Lng != -78.6008 || p.Posted != 1796409970 {
		t.Fatalf("map/time: %+v", p)
	}
	for _, line := range []string{"for sale by owner >", "2014 Toyota Camry Hybrid LE - $8,999 (Raleigh)", "odometer: 97,327", "title status: rebuilt", "fuel: hybrid"} {
		if !strings.Contains(p.Text, "\n"+line+"\n") && !strings.HasPrefix(p.Text, line+"\n") {
			t.Fatalf("no line %q in:\n%s", line, p.Text)
		}
	}
	if strings.Contains(p.Text, "QR Code Link") {
		t.Fatal("the print-only QR label is not the seller's words")
	}
}

func TestRoundPagesTakesTurns(t *testing.T) {
	p := &FastPlan{FarPerRound: 2, Pages: []FastPage{{Site: "raleigh", Near: true}, {Site: "a"}, {Site: "b"}, {Site: "c"}}}
	far := 0
	var got []string
	for i := 0; i < 3; i++ {
		for _, x := range roundPages(p, &far) {
			got = append(got, x.Site)
		}
	}
	want := "raleigh a b raleigh c a raleigh b c"
	if strings.Join(got, " ") != want {
		t.Fatalf("got %v", got)
	}
}

func TestOnlyCraigslistIsFetched(t *testing.T) {
	for u, ok := range map[string]bool{
		"https://www.craigslist.org/search/area/raleigh?cat=cta": true,
		"https://raleigh.craigslist.org/cto/d/x/1.html":          true,
		"http://www.craigslist.org/search":                       false,
		"https://craigslist.org.evil.example/search":             false,
		"https://evil.example/?https://www.craigslist.org":       false,
		"https://169.254.169.254/latest":                         false,
	} {
		if _, got := clPage(u); got != ok {
			t.Fatalf("%s: %v", u, got)
		}
	}
}

func TestNight(t *testing.T) {
	at := func(h int) time.Time { return time.Date(2026, 12, 13, h, 0, 0, 0, time.Local) }
	if !night(at(23)) || !night(at(6)) || night(at(7)) || night(at(22)) {
		t.Fatal("night is 11 PM to 7 AM")
	}
}

func TestOnlyCardsNamingTheModelAreOpened(t *testing.T) {
	cases := map[string]bool{
		"2020 Toyota Camry Hybrid LE":  true,
		"2019 TOYOTA CAMRY SE":         true,
		"2019 Audi A4 Quattro Premium": false,
		"2021 Toyota Prius Prime LE":   false,
		"2017 Honda CR-V EX":           false,
	}
	for title, want := range cases {
		if names(title, []string{"camry"}) != want {
			t.Fatalf("%q", title)
		}
	}
	if !names("2017 Honda CR-V EX", []string{"crv"}) || !names("anything", nil) {
		t.Fatal("dashes, or no words")
	}
}
