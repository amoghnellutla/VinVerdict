// Package main builds "What breaks next" (plan step 6): which parts owners of a Camry Hybrid or Accord Hybrid model
// year report failing to NHTSA, at what miles, and which of the maker's service bulletins cover those parts.
//
// This file is the pure part (parsing, the hybrid filter, counting, bulletin matching); main.go downloads NHTSA's flat
// files and decodes VIN patterns with NHTSA's free vPIC decoder.
//
// Accuracy rules:
//   - Most Camry Hybrid complaints are filed under plain "CAMRY": only the VIN tells a hybrid from a gas car. A
//     complaint counts when its VIN pattern decodes as a hybrid ("Strong HEV"), never a plug-in or gas car; without a
//     VIN it counts only when its own model or fuel says hybrid.
//   - One complaint counts once per part, however many rows it has. A part needs 3+ complaints to be listed.
//   - Nothing personal leaves this program: no complaint text, names, places or VINs, only counts and miles.
//   - A bulletin is listed only for a part owners complain about, and only a repair bulletin or warranty program
//     (shipping, storage and paint-care notes are dropped).
package main

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

// Target is one car family the data covers.
type Target struct {
	Key   string
	Make  string
	Model *regexp.Regexp
	From  int
	// AllHybrid is the first model year every car of the family is a hybrid (2025 Camry: FuelEconomy.gov lists only
	// the HEV), so a complaint without a VIN still counts; 0 when there's none.
	AllHybrid int
}

var Targets = []Target{
	{Key: "camry-hybrid", Make: "TOYOTA", Model: regexp.MustCompile(`^CAMRY( HYBRID)?$`), From: 2012, AllHybrid: 2025},
	{Key: "accord-hybrid", Make: "HONDA", Model: regexp.MustCompile(`^ACCORD( HYBRID)?$`), From: 2014},
}

// Kind is what a VIN pattern decodes as.
type Kind string

const (
	Hybrid  Kind = "hev"
	PlugIn  Kind = "phev"
	Gas     Kind = "gas"
	Unknown Kind = ""
)

// Complaint is the part of one complaint row the counts need.
type Complaint struct {
	ODI    string
	Target string
	Year   int
	Model  string
	Part   string
	Sub    string
	VIN    string
	Miles  int
	Crash  bool
	Fire   bool
	FuelHE bool
}

var vin11 = regexp.MustCompile(`^[A-HJ-NPR-Z0-9]{11}$`)

// Pattern is the VIN key vPIC decodes: the first 8 characters, the check digit unknown, the model year and plant.
func Pattern(vin string) string {
	v := strings.ToUpper(strings.TrimSpace(vin))
	if !vin11.MatchString(v) {
		return ""
	}
	return v[:8] + "*" + v[9:11]
}

// ParseComplaint reads one tab-separated row of NHTSA's complaint file (CMPL.txt), or false when it's not a target car.
func ParseComplaint(line string) (Complaint, bool) {
	c := strings.Split(strings.TrimRight(line, "\r\n"), "\t")
	if len(c) < 21 {
		return Complaint{}, false
	}
	mk, md := strings.ToUpper(strings.TrimSpace(c[3])), strings.ToUpper(strings.TrimSpace(c[4]))
	year, err := strconv.Atoi(strings.TrimSpace(c[5]))
	if err != nil {
		return Complaint{}, false
	}
	for _, t := range Targets {
		if mk != t.Make || !t.Model.MatchString(md) || year < t.From || year > 2100 {
			continue
		}
		part, sub := TopPart(c[11])
		miles, _ := strconv.Atoi(strings.TrimSpace(c[17]))
		if miles <= 0 || miles > 600_000 {
			miles = 0
		}
		fuel := ""
		if len(c) > 29 {
			fuel = strings.TrimSpace(c[29])
		}
		return Complaint{
			ODI: strings.TrimSpace(c[1]), Target: t.Key, Year: year, Model: md, Part: part, Sub: sub,
			VIN: strings.ToUpper(strings.TrimSpace(c[14])), Miles: miles, Crash: c[6] == "Y", Fire: c[8] == "Y", FuelHE: fuel == "HE",
		}, true
	}
	return Complaint{}, false
}

// TopPart is a component's top level and first detail, with the older codes named as the newer ones are
// ("SERVICE BRAKES, HYDRAULIC" is "SERVICE BRAKES", "ENGINE AND ENGINE COOLING" is "ENGINE").
func TopPart(component string) (string, string) {
	top, rest, _ := strings.Cut(strings.ToUpper(strings.TrimSpace(component)), ":")
	sub, _, _ := strings.Cut(rest, ":")
	top = strings.TrimSpace(top)
	switch {
	case strings.HasPrefix(top, "SERVICE BRAKES"):
		top = "SERVICE BRAKES"
	case strings.HasPrefix(top, "FUEL SYSTEM"):
		top = "FUEL/PROPULSION SYSTEM"
	case strings.HasPrefix(top, "ENGINE"):
		top = "ENGINE"
	}
	return top, strings.TrimSpace(sub)
}

// IsHybrid decides with the VIN pattern's decode first; with no decodable VIN, the complaint's own words.
func IsHybrid(c Complaint, kinds map[string]Kind) bool {
	if p := Pattern(c.VIN); p != "" {
		if k, ok := kinds[p]; ok && k != Unknown {
			return k == Hybrid
		}
	}
	for _, t := range Targets {
		if t.Key == c.Target && t.AllHybrid > 0 && c.Year >= t.AllHybrid {
			return true
		}
	}
	return strings.Contains(c.Model, "HYBRID") || c.FuelHE
}

// Bulletin is one service bulletin or warranty program for a target model year.
type Bulletin struct {
	ID      string   `json:"id"`
	NHTSA   string   `json:"nhtsa"`
	Type    string   `json:"type"`
	Date    string   `json:"date"`
	Parts   []string `json:"-"`
	Summary string   `json:"summary"`
	// Fix: the document changes something on the car (a part, a repair, a software update, longer coverage), read from
	// its whole summary before it's cut to 240 characters.
	Fix    bool `json:"fix"`
	target string
	year   int
	rev    int
}

var (
	bulletinTypes = map[string]bool{"Service Bulletin/Repair Instructions": true, "Warranty Program/Extension": true}
	// Shipping and paint-care notes, and documents that fix nothing: notices that a bulletin is obsolete, stubs,
	// general procedures and tools, and makers' requests for cars to study.
	noise = regexp.MustCompile(`(?i)transport|storage|protective film|rapgard|acid rain|rail ?dust|iron particle|wheel film|pre-?delivery|new vehicle (inspection|storage)|dealer stock|shipping`)
	junk  = regexp.MustCompile(`(?i)renotification|expressed concerns|is investigating|current list of|when removing and installing|information regarding the inspection|stop sale|recall has not been completed|our records indicate|leak check dye|repair process|technical instructions|warranty guide|consolidated|obsolete|no longer applicable|summary to be provided|rescue charge|basic procedures|guidelines (meant|to help)|recover .{0,20}data|special service tool|is searching for|newsletter|training|labor (operation|time)|flat rate|warranty (policy|administration|manual)|parts catalog|new service replacement parts available|flash reprogramming allows|wrong repair manual|security key must be written|when certain vehicle ecus are replaced|software when the (electronic|ecu)|certification labels|vin plates|3g network|upcoming network service|network (shutdown|sunset)`)
	// Guidance for the mechanic, not a change to the car: inspection or diagnostic tips ("provides updated ... water pump
	// leak inspection and diagnostic tips", Dec 15), or how to confirm a part is set right before a repair.
	guidance = regexp.MustCompile(`(?i)\b(inspection|diagnostic|diagnosis)\b[^.]{0,30}\b(tips|procedures?|guide)\b|\bis used to confirm\b`)
	// A bulletin that describes a fault or a fix.
	condition = regexp.MustCompile(`(?i)\bmay (exhibit|experience|have|notice|hear|feel|produce|report|cause|find|see|illuminate|not|be)\b|\bcondition\b|\breports? (of|regarding)\b|warranty|extend|noise|leak|squeal|squeak|rattle|peel|inoperative|fail|overheat|stall|vibrat|hesitat|illuminat|error|concern|replac|repair|update|software|\bDTC\b|\bMIL\b`)
	revision  = regexp.MustCompile(`(?i)\s*rev(ision)?\.?\s*(\d+)\s*$`)
	spaces    = regexp.MustCompile(`\s+`)
	prefixes  = regexp.MustCompile(`(?i)^(?:(?:american honda|toyota|honda|tsb|dl|tt|rl|dp|sb|tl|ti|csp|pol|re|region (?:email|letter)|dealer (?:daily message|email|package|letter|message|pac)|service (?:bulletin|news)|tech ?line(?: summary article)?|service ?news(?: article)?|owner notification letter|follow-?up notice|customer support)\s*[:\-–]\s*)+`)
	tags      = regexp.MustCompile(`\s*\*[A-Z]{1,4}\b|\s*UPDATED \d{1,2}/\d{1,2}/\d{2,4}\.?`)
	yearRange = regexp.MustCompile(`(\d{4}) ?[?\x{FFFD}–-] ?(\d{4})`)
	codeToken = regexp.MustCompile(`^(?:[A-Z]{2,4}\d*|[A-Z0-9-]*\d[A-Z0-9-]*)$`)
	revNotice = regexp.MustCompile(`(?i)^revision notice\b`)
	condStart = regexp.MustCompile(`(?i)\b(some|certain) (\d{4}|model year|vehicles)`)
	fixWords  = regexp.MustCompile(`(?i)replac|update|repair|reprogram|re-?flash|install|extend|coverage|countermeasure|improve|modif|new (part|software|calibration)|has been (developed|made)|remediat`)
	bullet    = regexp.MustCompile(`([:.;])?\s+\?\s+([A-Z])`)
	apos      = regexp.MustCompile(`([A-Za-z])[?\x{FFFD}](s|t|ll|re|ve|d)\b`)
)

var acronyms = map[string]bool{"HV": true, "ECU": true, "MIL": true, "DTC": true, "ABS": true, "VSC": true, "CVT": true, "TSB": true,
	"EV": true, "ACC": true, "LKAS": true, "CMBS": true, "SRS": true, "ECM": true, "PCM": true, "TCM": true, "USB": true, "LED": true,
	"VIN": true, "AWD": true, "FWD": true, "OBD": true, "CAN": true, "PZEV": true, "HVAC": true, "A/C": true, "EPS": true, "TPMS": true,
	"FHEV": true, "HEV": true, "SST": true, "IMA": true, "EGR": true}

var names = map[string]string{"TOYOTA": "Toyota", "HONDA": "Honda", "CAMRY": "Camry", "ACCORD": "Accord", "TSUTSUMI": "Tsutsumi"}

// sentenceCase rewrites an all-capitals summary (NHTSA's older rows) in normal case, keeping codes and acronyms.
func sentenceCase(s string) string {
	letters, upper := 0, 0
	for _, r := range s {
		if unicode.IsLetter(r) {
			letters++
			if unicode.IsUpper(r) {
				upper++
			}
		}
	}
	if letters == 0 || upper*10 < letters*7 {
		return s
	}
	words := strings.Fields(s)
	start := true
	for i, w := range words {
		core := strings.Trim(w, `.,;:()[]"'!?`)
		switch {
		case names[core] != "":
			w = strings.Replace(w, core, names[core], 1)
		case acronyms[core] || strings.ContainsAny(core, "0123456789"):
		default:
			w = strings.ToLower(w)
		}
		if start {
			r := []rune(w)
			for j, c := range r {
				if unicode.IsLetter(c) {
					r[j] = unicode.ToUpper(c)
					break
				}
			}
			w = string(r)
		}
		words[i] = w
		start = strings.HasSuffix(w, ".") || strings.HasSuffix(w, ":")
	}
	return strings.Join(words, " ")
}

// DocID is the maker's document number as people say it. NHTSA's field holds 16 characters, so a long label arrives
// cut ("ZKG Important Up", "21TC03 Region Le"): the first token that looks like a code is kept ("ZKG", "21TC03"), and
// a revision suffix is dropped ("T-SB-0142-16_Rev"). With no code in it, NHTSA's own number names it.
func DocID(doc, nhtsa string) string {
	doc = strings.TrimSpace(revision.ReplaceAllString(strings.TrimSpace(doc), ""))
	for _, tok := range strings.FieldsFunc(doc, func(r rune) bool { return r == ' ' || r == '_' }) {
		if strings.EqualFold(tok, "rev") || strings.EqualFold(tok, "obs") {
			break
		}
		if t := strings.Trim(tok, "-"); t != "" && codeToken.MatchString(tok) {
			return t
		}
	}
	return "NHTSA " + strings.TrimSpace(nhtsa)
}

// c1 maps the C1 control characters (U+0080–U+009F) some rows carry, Windows-1252 bytes once read as Latin-1, to the
// characters they stood for (U+0092 is an apostrophe, U+0096 a dash).
func c1(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 0x80 && r < 0xA0 {
			return cp1252[r-0x80]
		}
		return r
	}, s)
}

// CleanSummary makes a bulletin's summary readable: no filing tags or sender prefixes, real dashes and apostrophes
// (the files lose them to "?"), normal case, at most 240 characters.
func CleanSummary(s string) string {
	s = spaces.ReplaceAllString(strings.TrimSpace(c1(s)), " ")
	s = strings.Trim(s, `" `)
	s = tags.ReplaceAllString(s, "")
	s = strings.TrimSpace(prefixes.ReplaceAllString(s, ""))
	s = strings.TrimSpace(strings.TrimPrefix(s, "(Repair Procedure Revision)"))
	// A revision notice lists what changed in the document; the fault it covers starts at "Some 2012–2016 ...".
	if revNotice.MatchString(s) {
		loc := condStart.FindStringIndex(s)
		if loc == nil {
			return ""
		}
		s = s[loc[0]:]
	}
	s = yearRange.ReplaceAllString(s, "$1–$2")
	s = apos.ReplaceAllString(s, "$1’$2")
	// A bullet the file lost to "?" ("such as: ? Difficulty to pair. ? Intermittent ...").
	s = bullet.ReplaceAllStringFunc(s, func(m string) string {
		g := bullet.FindStringSubmatch(m)
		if g[1] == "" {
			return "; " + g[2]
		}
		return g[1] + " " + g[2]
	})
	s = strings.ReplaceAll(s, "\uFFFD", "-")
	s = sentenceCase(s)
	return cut(s, 240)
}

// cut keeps at most max runes: whole sentences when the first ones fill at least half of it, else whole words and "…"
// (Dec 15: "...applied during the vehi…").
func cut(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	head := string(r[:max])
	if i := strings.LastIndex(head, ". "); i >= 0 && len([]rune(head[:i])) >= max/2 {
		return head[:i+1]
	}
	head = string(r[:max-1])
	if i := strings.LastIndex(head, " "); i > 0 {
		head = head[:i]
	}
	return strings.TrimRight(head, " ,;:-–") + "…"
}

// ParseBulletin reads one tab-separated row of NHTSA's manufacturer communications file (TSBS.txt), or false. Each
// row names one component; a bulletin about several parts has several rows.
func ParseBulletin(line string) (Bulletin, bool) {
	c := strings.Split(strings.TrimRight(line, "\r\n"), "\t")
	if len(c) < 14 || !bulletinTypes[strings.TrimSpace(c[6])] {
		return Bulletin{}, false
	}
	mk, md := strings.ToUpper(strings.TrimSpace(c[7])), strings.ToUpper(strings.TrimSpace(c[8]))
	year, err := strconv.Atoi(strings.TrimSpace(c[9]))
	if err != nil || strings.Contains(md, "PLUG") {
		return Bulletin{}, false
	}
	for _, t := range Targets {
		if mk != t.Make || year < t.From || !t.Model.MatchString(md) {
			continue
		}
		raw := c[13]
		// The hybrid's own bulletins, or the model's bulletins that say they're about the hybrid.
		if !strings.Contains(md, "HYBRID") && !strings.Contains(strings.ToUpper(raw), "HYBRID") {
			return Bulletin{}, false
		}
		summary := CleanSummary(raw)
		doc := strings.TrimSpace(c[3])
		id := DocID(doc, c[0])
		// A fix: a warranty extension, or a change to the car read from the whole text. Toyota's TechTips (T-TT-) and
		// inspection or diagnostic guidance are help for the mechanic, never "ask whether it was done".
		fix := strings.TrimSpace(c[6]) == "Warranty Program/Extension" ||
			(fixWords.MatchString(raw) && !strings.HasPrefix(id, "T-TT-") && !guidance.MatchString(summary))
		part, _ := TopPart(c[10])
		if part == "" || summary == "" || noise.MatchString(summary) || junk.MatchString(summary) || !condition.MatchString(summary) {
			return Bulletin{}, false
		}
		rev := 0
		if m := revision.FindStringSubmatch(doc); m != nil {
			rev, _ = strconv.Atoi(m[2])
		}
		return Bulletin{
			ID: id, NHTSA: strings.TrimSpace(c[0]), Type: strings.TrimSpace(c[6]),
			Date: strings.TrimSpace(c[4]), Parts: []string{part}, Summary: summary, Fix: fix, target: t.Key, year: year, rev: rev,
		}, true
	}
	return Bulletin{}, false
}

// Part is one part's complaints for a model year.
type Part struct {
	Part  string `json:"part"`
	Sub   string `json:"sub,omitempty"`
	N     int    `json:"n"`
	Crash int    `json:"crash"`
	Fire  int    `json:"fire"`
	// WithMiles complaints that gave the miles; Miles their 25th, 50th and 75th percentile (nil under 5).
	WithMiles int        `json:"withMiles"`
	Miles     []int      `json:"miles"`
	Bands     [4]int     `json:"bands"`
	Bulletins []Bulletin `json:"bulletins"`
}

// Year is one model year of one family.
type Year struct {
	N     int    `json:"n"`
	Parts []Part `json:"parts"`
}

const (
	MinPart  = 3
	MaxParts = 8
	MaxBull  = 3
)

func quartiles(xs []int) []int {
	if len(xs) < 5 {
		return nil
	}
	s := append([]int(nil), xs...)
	sort.Ints(s)
	at := func(q float64) int {
		i := q * float64(len(s)-1)
		lo := int(i)
		hi := lo + 1
		if hi >= len(s) {
			hi = lo
		}
		return int(math.Round((float64(s[lo])+(float64(s[hi])-float64(s[lo]))*(i-float64(lo)))/1000) * 1000)
	}
	return []int{at(0.25), at(0.5), at(0.75)}
}

// Build counts the hybrids' complaints per family, model year and part, and attaches the matching bulletins.
func Build(complaints []Complaint, kinds map[string]Kind, bulletins []Bulletin) map[string]map[string]Year {
	type acc struct {
		miles       int
		crash, fire bool
		subs        map[string]bool
	}
	per := map[string]map[int]map[string]map[string]*acc{} // target → year → part → odi
	all := map[string]map[int]map[string]bool{}
	for _, c := range complaints {
		if !IsHybrid(c, kinds) || c.ODI == "" {
			continue
		}
		if per[c.Target] == nil {
			per[c.Target], all[c.Target] = map[int]map[string]map[string]*acc{}, map[int]map[string]bool{}
		}
		if per[c.Target][c.Year] == nil {
			per[c.Target][c.Year], all[c.Target][c.Year] = map[string]map[string]*acc{}, map[string]bool{}
		}
		all[c.Target][c.Year][c.ODI] = true
		if c.Part == "" || c.Part == "UNKNOWN OR OTHER" {
			continue
		}
		parts := per[c.Target][c.Year]
		if parts[c.Part] == nil {
			parts[c.Part] = map[string]*acc{}
		}
		a := parts[c.Part][c.ODI]
		if a == nil {
			a = &acc{subs: map[string]bool{}}
			parts[c.Part][c.ODI] = a
		}
		a.miles = max(a.miles, c.Miles)
		a.crash = a.crash || c.Crash
		a.fire = a.fire || c.Fire
		if c.Sub != "" {
			a.subs[c.Sub] = true
		}
	}

	// Newest revision of each bulletin, per family and year.
	type bkey struct {
		t  string
		y  int
		id string
	}
	best := map[bkey]Bulletin{}
	for _, b := range bulletins {
		k := bkey{b.target, b.year, b.ID}
		was, ok := best[k]
		switch {
		case !ok || b.Date > was.Date || (b.Date == was.Date && b.rev > was.rev):
			b.Parts = append([]string(nil), b.Parts...)
			best[k] = b
		case b.Date == was.Date && b.rev == was.rev:
			// Another row of the same document: another part it covers.
			for _, p := range b.Parts {
				if !contains(was.Parts, p) {
					was.Parts = append(was.Parts, p)
				}
			}
			best[k] = was
		}
	}

	out := map[string]map[string]Year{}
	for t, years := range per {
		out[t] = map[string]Year{}
		for y, parts := range years {
			var list []Part
			for name, odis := range parts {
				if len(odis) < MinPart {
					continue
				}
				p := Part{Part: name, N: len(odis), Bulletins: []Bulletin{}}
				var miles []int
				subs := map[string]int{}
				for _, a := range odis {
					if a.crash {
						p.Crash++
					}
					if a.fire {
						p.Fire++
					}
					if a.miles > 0 {
						miles = append(miles, a.miles)
						p.Bands[min(3, a.miles/50_000)]++
					}
					for s := range a.subs {
						subs[s]++
					}
				}
				p.WithMiles = len(miles)
				p.Miles = quartiles(miles)
				// The part's most named detail, when most of its complaints name it.
				for s, n := range subs {
					if n*2 > p.N && (p.Sub == "" || n > subs[p.Sub] || (n == subs[p.Sub] && s < p.Sub)) {
						p.Sub = s
					}
				}
				for k, b := range best {
					if k.t == t && k.y == y && contains(b.Parts, name) {
						p.Bulletins = append(p.Bulletins, b)
					}
				}
				// Warranty extensions first (a free fix), then the newest; the same letter sent under several
				// IDs is listed once.
				sort.Slice(p.Bulletins, func(i, j int) bool {
					a, b := p.Bulletins[i], p.Bulletins[j]
					if wa, wb := a.Type == "Warranty Program/Extension", b.Type == "Warranty Program/Extension"; wa != wb {
						return wa
					}
					if a.Date != b.Date {
						return a.Date > b.Date
					}
					return a.ID < b.ID
				})
				seen := map[string]bool{}
				kept := p.Bulletins[:0]
				for _, b := range p.Bulletins {
					key := strings.ToLower(b.Summary)
					if r := []rune(key); len(r) > 60 {
						key = string(r[:60])
					}
					if !seen[key] {
						seen[key] = true
						kept = append(kept, b)
					}
				}
				p.Bulletins = kept
				if len(p.Bulletins) > MaxBull {
					p.Bulletins = p.Bulletins[:MaxBull]
				}
				list = append(list, p)
			}
			sort.Slice(list, func(i, j int) bool {
				if list[i].N != list[j].N {
					return list[i].N > list[j].N
				}
				return list[i].Part < list[j].Part
			})
			if len(list) > MaxParts {
				list = list[:MaxParts]
			}
			if list == nil {
				list = []Part{}
			}
			out[t][strconv.Itoa(y)] = Year{N: len(all[t][y]), Parts: list}
		}
	}
	return out
}

func contains(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}
