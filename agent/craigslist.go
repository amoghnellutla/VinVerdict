package main

import (
	"io"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/html"
)

// Craigslist's plain pages: a search's results and an opened listing, read with a real HTML parser. Craigslist sends
// both as plain HTML (its search page carries the results for browsers without JavaScript), so the fast lane needs no
// browser: one small request a page.

// Card is one search result.
type Card struct {
	URL   string
	Title string
	Price int
}

// Post is an opened listing, as the text VinVerdict's reader takes (the same lines a browser shows: lib/deal/collect.ts
// cardToCar), with its map point and when it was posted.
type Post struct {
	Text     string
	Lat, Lng float64
	Posted   int64
}

func attr(n *html.Node, name string) string {
	for _, a := range n.Attr {
		if a.Key == name {
			return a.Val
		}
	}
	return ""
}

func hasClass(n *html.Node, c string) bool {
	for _, x := range strings.Fields(attr(n, "class")) {
		if x == c {
			return true
		}
	}
	return false
}

func find(n *html.Node, ok func(*html.Node) bool, out *[]*html.Node) {
	if n.Type == html.ElementNode && ok(n) {
		*out = append(*out, n)
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		find(c, ok, out)
	}
}

func all(n *html.Node, ok func(*html.Node) bool) []*html.Node {
	var out []*html.Node
	find(n, ok, &out)
	return out
}

func first(n *html.Node, ok func(*html.Node) bool) *html.Node {
	if xs := all(n, ok); len(xs) > 0 {
		return xs[0]
	}
	return nil
}

func byClass(c string) func(*html.Node) bool {
	return func(n *html.Node) bool { return hasClass(n, c) }
}

var space = regexp.MustCompile(`[ \t\r\n\x{a0}]+`)

// flat is an element's words on one line.
func flat(n *html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(x *html.Node) {
		if x.Type == html.TextNode {
			b.WriteString(x.Data)
			b.WriteByte(' ')
		}
		if x.Type == html.ElementNode && (x.Data == "script" || x.Data == "style") {
			return
		}
		for c := x.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return strings.TrimSpace(space.ReplaceAllString(b.String(), " "))
}

// lines is an element's words with a line break at each paragraph, list item or <br>.
func lines(n *html.Node, skip func(*html.Node) bool) []string {
	var cur strings.Builder
	var out []string
	flush := func() {
		if s := strings.TrimSpace(space.ReplaceAllString(cur.String(), " ")); s != "" {
			out = append(out, s)
		}
		cur.Reset()
	}
	var walk func(*html.Node)
	walk = func(x *html.Node) {
		switch x.Type {
		case html.TextNode:
			cur.WriteString(x.Data)
			return
		case html.ElementNode:
			if x.Data == "script" || x.Data == "style" || (skip != nil && skip(x)) {
				return
			}
			if x.Data == "br" {
				flush()
				return
			}
		}
		block := x.Type == html.ElementNode && (x.Data == "p" || x.Data == "div" || x.Data == "li" || x.Data == "h1" || x.Data == "h2" || x.Data == "section" || x.Data == "ul" || x.Data == "ol")
		if block {
			flush()
		}
		for c := x.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
		if block {
			flush()
		}
	}
	walk(n)
	flush()
	return out
}

var moneyRe = regexp.MustCompile(`\$\s?([\d,]{3,9})`)

func money(s string) int {
	m := moneyRe.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	n, _ := strconv.Atoi(strings.ReplaceAll(m[1], ",", ""))
	return n
}

// listingURL keeps only a Craigslist listing's own https address (no tracking, nothing else).
func listingURL(raw string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || !(u.Hostname() == "craigslist.org" || strings.HasSuffix(u.Hostname(), ".craigslist.org")) || u.User != nil || u.Port() != "" {
		return "", false
	}
	if !regexp.MustCompile(`/(?:view/)?d/[^/]+/[A-Za-z0-9]+(?:\.html)?$`).MatchString(u.Path) {
		return "", false
	}
	u.RawQuery, u.Fragment = "", ""
	return u.String(), true
}

// parseSearch reads a search page's results, newest first as Craigslist lists them (sort=date).
func parseSearch(r io.Reader) ([]Card, error) {
	doc, err := html.Parse(r)
	if err != nil {
		return nil, err
	}
	var out []Card
	seen := map[string]bool{}
	for _, li := range all(doc, byClass("cl-static-search-result")) {
		a := first(li, func(n *html.Node) bool { return n.Data == "a" && attr(n, "href") != "" })
		if a == nil {
			continue
		}
		u, ok := listingURL(attr(a, "href"))
		if !ok || seen[u] {
			continue
		}
		seen[u] = true
		title := attr(li, "title")
		if t := first(li, byClass("title")); t != nil {
			title = flat(t)
		}
		price := 0
		if p := first(li, byClass("price")); p != nil {
			price = money(flat(p))
		}
		out = append(out, Card{URL: u, Title: title, Price: price})
	}
	return out, nil
}

// parsePost reads an opened listing into the lines a browser shows (lib/deal/collect.ts cardToCar reads these): who
// sells it ("for sale by owner"), "title - $price (place)", the year and model, each "label: value" (odometer, title
// status, VIN, paint color...), the seller's words, and when it was posted.
func parsePost(r io.Reader) (Post, bool) {
	doc, err := html.Parse(r)
	if err != nil {
		return Post{}, false
	}
	var p Post
	var out []string
	// "for sale by owner >" / "for sale by dealer >": the breadcrumbs.
	for _, li := range all(doc, func(n *html.Node) bool { return n.Data == "li" && hasClass(n, "crumb") }) {
		if t := flat(li); strings.HasPrefix(t, "for sale by ") {
			out = append(out, strings.TrimSuffix(strings.TrimSpace(strings.TrimSuffix(t, ">")), " ")+" >")
		}
	}
	if len(out) == 0 {
		for _, a := range all(doc, func(n *html.Node) bool { return n.Data == "a" }) {
			if t := flat(a); t == "for sale by owner" || t == "for sale by dealer" {
				out = append(out, t+" >")
				break
			}
		}
	}
	head := first(doc, byClass("postingtitletext"))
	if head == nil {
		return Post{}, false
	}
	out = append(out, strings.ReplaceAll(flat(head), " - $", " - $"))
	for _, g := range all(doc, byClass("attrgroup")) {
		for _, a := range all(g, byClass("attr")) {
			if t := flat(a); t != "" {
				out = append(out, t)
			}
		}
	}
	if body := first(doc, func(n *html.Node) bool { return attr(n, "id") == "postingbody" }); body != nil {
		out = append(out, lines(body, func(n *html.Node) bool { return hasClass(n, "print-information") })...)
	}
	for _, info := range all(doc, byClass("postinginfo")) {
		t := flat(info)
		if strings.HasPrefix(t, "post id:") {
			out = append(out, t)
		}
		if tm := first(info, func(n *html.Node) bool { return n.Data == "time" && attr(n, "datetime") != "" }); tm != nil && p.Posted == 0 && strings.HasPrefix(t, "posted") {
			if at, err := time.Parse("2006-01-02T15:04:05-0700", attr(tm, "datetime")); err == nil {
				p.Posted = at.Unix()
				out = append(out, "posted: "+at.Format("2006-01-02 15:04"))
			}
		}
	}
	if m := first(doc, func(n *html.Node) bool { return n.Data == "div" && attr(n, "id") == "map" }); m != nil {
		p.Lat, _ = strconv.ParseFloat(attr(m, "data-latitude"), 64)
		p.Lng, _ = strconv.ParseFloat(attr(m, "data-longitude"), 64)
	}
	p.Text = strings.Join(out, "\n")
	if len(p.Text) > 12000 {
		p.Text = p.Text[:12000]
	}
	return p, true
}
