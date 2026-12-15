package main

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// row builds a complaint line in NHTSA's layout (31 tab-separated fields).
func row(odi, make, model, year, part, vin string, miles int, crash string, fuel string) string {
	c := make31()
	c[1], c[3], c[4], c[5], c[6], c[8], c[11], c[14], c[17], c[29] = odi, make, model, year, crash, "N", part, vin, fmt.Sprint(miles), fuel
	c[19] = "private words that must never be copied"
	return strings.Join(c, "\t")
}

func make31() []string { return make([]string, 31) }

func bulletin(id, doc, typ, make, model, year, parts, summary string) string {
	return strings.Join([]string{id, "", "20240101", doc, "20231115", "", typ, make, model, year, parts, "", "", summary}, "\t")
}

var kinds = map[string]Kind{"4T1BD1FK*FU": Hybrid, "4T1BF1FK*FU": Gas, "1HGCR5F7*EC": PlugIn}

func TestOnlyHybridsCount(t *testing.T) {
	lines := []string{
		row("1", "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM:12V BATTERY", "4T1BD1FK0FU", 60_000, "N", ""),
		row("2", "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM", "4T1BF1FK0FU", 60_000, "N", ""), // the gas Camry
		row("3", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM", "", 60_000, "N", ""),     // no VIN, says hybrid
		row("4", "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM", "", 60_000, "N", "HE"),          // no VIN, hybrid fuel
		row("5", "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM", "", 60_000, "N", ""),            // no VIN, nothing said
		row("6", "HONDA", "ACCORD HYBRID", "2014", "ENGINE", "1HGCR5F70EC", 10_000, "N", ""),     // a plug-in's VIN
		row("7", "TOYOTA", "CAMRY SOLARA", "2015", "ENGINE", "", 1, "N", "HE"),
		row("8", "TOYOTA", "CAMRY", "2009", "ENGINE", "", 1, "N", "HE"), // before the family's years
		row("9", "TOYOTA", "CAMRY", "2025", "ENGINE", "", 1, "N", ""),   // every 2025 Camry is a hybrid
	}
	var cs []Complaint
	for _, l := range lines {
		if c, ok := ParseComplaint(l); ok {
			cs = append(cs, c)
		}
	}
	if len(cs) != 7 {
		t.Fatalf("parsed %d target rows, want 7", len(cs))
	}
	var hybrid []string
	for _, c := range cs {
		if IsHybrid(c, kinds) {
			hybrid = append(hybrid, c.ODI)
		}
	}
	if strings.Join(hybrid, ",") != "1,3,4,9" {
		t.Fatalf("hybrids %v, want 1,3,4,9", hybrid)
	}
}

func TestCountsOncePerComplaintAndPart(t *testing.T) {
	var cs []Complaint
	add := func(odi string, part string, miles int, crash string) {
		c, _ := ParseComplaint(row(odi, "TOYOTA", "CAMRY", "2015", part, "4T1BD1FK0FU", miles, crash, ""))
		cs = append(cs, c)
	}
	// Complaint 1 names two details of the electrical system: one complaint for that part.
	add("1", "ELECTRICAL SYSTEM:12V BATTERY", 40_000, "N")
	add("1", "ELECTRICAL SYSTEM:WIRING", 40_000, "N")
	for i, m := range []int{55_000, 80_000, 110_000, 130_000, 170_000} {
		add(fmt.Sprint(10+i), "ELECTRICAL SYSTEM:12V BATTERY", m, map[bool]string{true: "Y", false: "N"}[i == 0])
	}
	add("30", "ENGINE", 90_000, "N") // two complaints only: not listed
	add("31", "ENGINE", 0, "N")
	out := Build(cs, kinds, nil)
	y := out["camry-hybrid"]["2015"]
	if y.N != 8 || len(y.Parts) != 1 {
		t.Fatalf("got n=%d parts=%d, want 8 complaints and 1 part", y.N, len(y.Parts))
	}
	p := y.Parts[0]
	if p.Part != "ELECTRICAL SYSTEM" || p.N != 6 || p.Crash != 1 || p.WithMiles != 6 || p.Sub != "12V BATTERY" {
		t.Fatalf("part %+v", p)
	}
	if fmt.Sprint(p.Miles) != "[61000 95000 125000]" || p.Bands != [4]int{1, 2, 2, 1} {
		t.Fatalf("miles %v bands %v", p.Miles, p.Bands)
	}
}

func TestBulletinsMatchTheFailingParts(t *testing.T) {
	var bs []Bulletin
	for _, l := range []string{
		bulletin("1", "T-SB-0001-20", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM", "Some vehicles may exhibit a no-start; replace the 12V battery."),
		bulletin("2", "T-SB-0001-20 Rev1", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM", "Revised: replace the 12V battery and update the ECU."),
		bulletin("3", "T-SB-0002-20", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "STRUCTURE:BODY", "Protective film for transportation and storage."),
		bulletin("4", "T-SB-0003-20", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM", "Gas engine alternator noise."),
		bulletin("5", "T-SB-0004-20", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM", "Hybrid system warning light: update the hybrid control ECU."),
		bulletin("6", "T-SB-0005-20", "Other", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM", "Dealer newsletter."),
		bulletin("7", "T-SB-0006-20", "Warranty Program/Extension", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE", "Engine warranty extension."),
	} {
		if b, ok := ParseBulletin(l); ok {
			bs = append(bs, b)
		}
	}
	if len(bs) != 4 {
		t.Fatalf("parsed %d bulletins, want 4 (no shipping note, no gas-only, no newsletter)", len(bs))
	}
	var cs []Complaint
	for i := 0; i < 3; i++ {
		c, _ := ParseComplaint(row(fmt.Sprint(i), "TOYOTA", "CAMRY", "2015", "ELECTRICAL SYSTEM", "4T1BD1FK0FU", 50_000, "N", ""))
		cs = append(cs, c)
	}
	p := Build(cs, kinds, bs)["camry-hybrid"]["2015"].Parts[0]
	var ids []string
	for _, b := range p.Bulletins {
		ids = append(ids, b.ID)
	}
	// The revision replaces the original (one entry, its newer words); the engine program isn't about this part.
	if strings.Join(ids, ",") != "T-SB-0001-20,T-SB-0004-20" && strings.Join(ids, ",") != "T-SB-0004-20,T-SB-0001-20" {
		t.Fatalf("bulletins %v", ids)
	}
	for _, b := range p.Bulletins {
		if b.ID == "T-SB-0001-20" && !strings.Contains(b.Summary, "Revised") {
			t.Fatalf("kept the older revision: %q", b.Summary)
		}
	}
}

func TestNothingPersonalLeaves(t *testing.T) {
	c, _ := ParseComplaint(row("1", "TOYOTA", "CAMRY", "2015", "ENGINE", "4T1BD1FK0FU", 1, "N", ""))
	if strings.Contains(fmt.Sprintf("%+v", c), "private") {
		t.Fatal("complaint text was kept")
	}
}

func TestChunkNames(t *testing.T) {
	got := chunks("cmpl", "COMPLAINTS", time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC))
	want := ffdd + "cmpl/COMPLAINTS_RECEIVED_2025-2026.zip"
	if len(got) != 4 || got[3] != want || !strings.HasSuffix(got[0], "2010-2014.zip") {
		t.Fatalf("%v", got)
	}
}

func TestOldComponentNames(t *testing.T) {
	for in, want := range map[string]string{
		"SERVICE BRAKES, HYDRAULIC:ANTILOCK":           "SERVICE BRAKES",
		"FUEL SYSTEM, GASOLINE:STORAGE:TANK ASSEMBLY":  "FUEL/PROPULSION SYSTEM",
		"ENGINE AND ENGINE COOLING:EXHAUST SYSTEM":     "ENGINE",
		"ELECTRICAL SYSTEM:12V/24V/48V BATTERY:CABLES": "ELECTRICAL SYSTEM",
	} {
		if got, _ := TopPart(in); got != want {
			t.Errorf("%s: %s, want %s", in, got, want)
		}
	}
	if _, sub := TopPart("ELECTRICAL SYSTEM:12V/24V/48V BATTERY:CABLES"); sub != "12V/24V/48V BATTERY" {
		t.Errorf("sub %q", sub)
	}
}

func TestCleanSummary(t *testing.T) {
	got := CleanSummary("TOYOTA:  HYBRID/BATTERY CONTROL SYSTEM.  SOME MODEL YEAR VEHICLES MAY EXHIBIT A MIL ON CONDITION WITH DTC P0A84.  IMPROVEMENTS HAVE BEEN MADE TO THE HV ECU SOFTWARE.       *PE  UPDATED 8/28/12.       *PE")
	want := "Hybrid/battery control system. Some model year vehicles may exhibit a MIL on condition with DTC P0A84. Improvements have been made to the HV ECU software."
	if got != want {
		t.Fatalf("\n got %q\nwant %q", got, want)
	}
	if got := CleanSummary("TSB: Some 2018 ? 2022 model year Camry vehicles may exhibit a squeal. Toyota?s fix."); got != "Some 2018–2022 model year Camry vehicles may exhibit a squeal. Toyota’s fix." {
		t.Fatalf("%q", got)
	}
}

func TestBulletinRowsAndDuplicates(t *testing.T) {
	var bs []Bulletin
	for _, l := range []string{
		// One bulletin, two rows: it covers both parts.
		bulletin("1", "T-SB-0100-21", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE AND ENGINE COOLING:ENGINE", "Some vehicles may exhibit a rattle; replace the inverter pump."),
		bulletin("1", "T-SB-0100-21", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM:WIRING", "Some vehicles may exhibit a rattle; replace the inverter pump."),
		// The same letter under three IDs.
		bulletin("2", "Z2G_Dealer_Letter", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE", "DL: Toyota has received reports of paint peeling on certain vehicles."),
		bulletin("3", "Z3G_Dealer_Letter", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE", "DL: Toyota has received reports of paint peeling on certain vehicles."),
		// Fixes nothing.
		bulletin("4", "T-SB-0119-15", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE", "OBSOLETE NOTICE: This bulletin is now obsolete. Please see T-SB-0009-26."),
		bulletin("5", "T-SB-0009-26", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE", "This bulletin includes basic procedures for performing a rescue charge on Ni-MH high voltage (HV) batteries."),
		bulletin("6", "11-4-2014", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ENGINE", "SUMMARY TO BE PROVIDED ON A FUTURE DATE."),
	} {
		if b, ok := ParseBulletin(l); ok {
			bs = append(bs, b)
		}
	}
	if len(bs) != 4 {
		t.Fatalf("parsed %d rows, want 4", len(bs))
	}
	var cs []Complaint
	for i := 0; i < 6; i++ {
		part := []string{"ENGINE", "ELECTRICAL SYSTEM"}[i%2]
		c, _ := ParseComplaint(row(fmt.Sprint(i), "TOYOTA", "CAMRY", "2015", part, "4T1BD1FK0FU", 50_000, "N", ""))
		cs = append(cs, c)
	}
	y := Build(cs, kinds, bs)["camry-hybrid"]["2015"]
	got := map[string]int{}
	for _, p := range y.Parts {
		got[p.Part] = len(p.Bulletins)
	}
	if got["ENGINE"] != 2 || got["ELECTRICAL SYSTEM"] != 1 {
		t.Fatalf("bulletins per part %v, want engine 2 (pump + one paint letter), electrical 1", got)
	}
}

func TestSummaryRepairs(t *testing.T) {
	if got := CleanSummary("Some 2012\u00962014 vehicles may exhibit a noise. Toyota\u0092s fix."); got != "Some 2012–2014 vehicles may exhibit a noise. Toyota’s fix." {
		t.Fatalf("%q", got)
	}
	if got := CleanSummary("REVISION NOTICE May 23, 2019 Rev1: ? The Applicable Warranty has been updated. Some 2012\u00962016 model year Camry Hybrid vehicles may exhibit a MIL."); got != "Some 2012–2016 model year Camry Hybrid vehicles may exhibit a MIL." {
		t.Fatalf("%q", got)
	}
	if got := CleanSummary("REVISION NOTICE July 01, 2019 Rev2: ? Applicability has been updated."); got != "" {
		t.Fatalf("a notice with no fault in it should be empty, got %q", got)
	}
	if b, ok := ParseBulletin(bulletin("8", "X-2", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "STRUCTURE", "Dealer Daily Message: ***Phase 2; Customer Renotification and Repair Phase*** Repair is Now Available for Peeling of Factory-Applied Paint")); ok {
		t.Fatalf("kept a re-notice: %q", b.Summary)
	}
	if got := CleanSummary("Region Email: Toyota has received reports regarding the brake booster."); got != "Toyota has received reports regarding the brake booster." {
		t.Fatalf("%q", got)
	}
}

func TestMoreLeadIns(t *testing.T) {
	if got := CleanSummary(`"Service bulletin - The MIL comes on with DTC P2DE1."`); got != "The MIL comes on with DTC P2DE1." {
		t.Fatalf("%q", got)
	}
	if got := CleanSummary("TSB: REVISION NOTICE July 01, 2019 Rev2: ? Applicability has been updated."); got != "" {
		t.Fatalf("%q", got)
	}
	for _, s := range []string{
		"American Honda Motor Co., Inc. (AHM) is investigating certain 2017 Accord Hybrids with a customer complaint of the MIL.",
		"Owner Notification Letter - Our records indicate that a PRODUCT UPDATE has not been completed on this vehicle.",
	} {
		if b, ok := ParseBulletin(bulletin("9", "X-1", "Service Bulletin/Repair Instructions", "HONDA", "ACCORD HYBRID", "2017", "ENGINE", s)); ok {
			t.Errorf("kept %q", b.Summary)
		}
	}
}

func TestDocID(t *testing.T) {
	for doc, want := range map[string]string{
		"ZKG Important Up": "ZKG", "21TC03 Region Le": "21TC03", "T-SB-0142-16_Rev": "T-SB-0142-16", "ZKK - Dealer Pac": "ZKK",
		"A26-091 v1": "A26-091", "Toyota PRO19-02": "PRO19-02", "Customer Support": "NHTSA 10999", "T-SB-0015-20 Rev": "T-SB-0015-20",
		"TSB-0187-09REV1": "TSB-0187-09", "Z2G_Dealer_Lette": "Z2G", "Special Service": "NHTSA 10999",
	} {
		if got := DocID(doc, "10999"); got != want {
			t.Errorf("%q: %q, want %q", doc, got, want)
		}
	}
	if b, ok := ParseBulletin(bulletin("9", "T-TT-0754-24", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM", "Customers have expressed concerns about the performance of Qi Wireless Chargers.")); ok {
		t.Errorf("kept %q", b.Summary)
	}
}

func TestFixReadFromTheWholeSummary(t *testing.T) {
	long := "Some 2012–2016 model year Camry Hybrid vehicles may exhibit a MIL ON condition with DTC P0A7A. " + strings.Repeat("Background on the condition and how to confirm it. ", 6) + "Replace the inverter assembly."
	b, ok := ParseBulletin(bulletin("1", "T-SB-0142-16", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "ELECTRICAL SYSTEM", long))
	if !ok || !b.Fix || strings.Contains(b.Summary, "Replace the inverter") {
		t.Fatalf("ok=%v fix=%v summary=%q", ok, b.Fix, b.Summary)
	}
	tip, ok := ParseBulletin(bulletin("2", "T-SB-0094-21", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2015", "STRUCTURE", "Some vehicles may exhibit a musty smell after water gets in."))
	if !ok || tip.Fix {
		t.Fatalf("ok=%v fix=%v", ok, tip.Fix)
	}
	if got := CleanSummary("Some customers may encounter Bluetooth concerns such as: ? Difficulty to pair the phone. ? Intermittent failure to connect."); got != "Some customers may encounter Bluetooth concerns such as: Difficulty to pair the phone. Intermittent failure to connect." {
		t.Fatalf("%q", got)
	}
	// Guidance for the mechanic is never a fix (Dec 15: "Ask whether it was done" on a water pump's diagnostic tips).
	guide, ok := ParseBulletin(bulletin("3", "T-SB-0103-20", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2016", "ENGINE",
		"This Service Bulletin provides updated non-electric water pump leak inspection and diagnostic tips for some 2008-2025 model year Toyota vehicles. Replace the water pump if it leaks."))
	if !ok || guide.Fix {
		t.Fatalf("diagnostic tips: ok=%v fix=%v", ok, guide.Fix)
	}
	techTip, ok := ParseBulletin(bulletin("4", "T-TT-0537-19", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2020", "ELECTRICAL SYSTEM",
		"Some vehicles may exhibit a blind spot monitor warning. Update the sensor calibration after a repair."))
	if !ok || techTip.Fix {
		t.Fatalf("TechTip: ok=%v fix=%v", ok, techTip.Fix)
	}
	// A warranty extension is a fix whatever it says; general how-tos aren't kept at all.
	ext, ok := ParseBulletin(bulletin("5", "Z2G", "Warranty Program/Extension", "TOYOTA", "CAMRY HYBRID", "2016", "STRUCTURE",
		"Toyota has received reports of paint peeling on certain vehicles with Blizzard Pearl paint."))
	if !ok || !ext.Fix {
		t.Fatalf("warranty: ok=%v fix=%v", ok, ext.Fix)
	}
	for _, s := range []string{
		"Flash reprogramming allows the Electronic Control Unit (ECU) software to be updated without replacing the ECU on hybrid vehicles.",
		"Some ECUs can set a DTC that is common with other ECUs. This can lead to accidental use of the wrong repair manual on hybrid vehicles.",
		"Vehicle replacement certification labels (the vinyl label installed on the driver door or door post) and VIN plates may be ordered for hybrid vehicles.",
		"When certain vehicle ECUs are replaced, the ECU Security Key must be written in order for that ECU to communicate on the hybrid vehicle network.",
		"Some 2021-2025 model year Toyota hybrid vehicles may require the download and installation of vehicle specific software when the Electronic Control Unit is replaced.",
		"In February of 2022, the 3G network will no longer support the in-vehicle services that the hybrid vehicle has previously supported.",
		"Honda is offering hybrid owners a free update to the telematics control unit (TCU) software for an upcoming network service change.",
	} {
		if _, ok := ParseBulletin(bulletin("6", "T-SB-0021-25", "Service Bulletin/Repair Instructions", "TOYOTA", "CAMRY HYBRID", "2025", "ENGINE", s)); ok {
			t.Fatalf("kept a how-to: %q", s)
		}
	}
}

func TestCutAtSentencesOrWords(t *testing.T) {
	long := "Toyota has received reports of paint peeling on certain vehicles with the original factory-applied Blizzard Pearl or Super White paint colors. " +
		"These reports indicate that vehicles with these specific paint colors, applied during the vehicle assembly process, may experience paint peeling on the roof."
	if got := cut(long, 240); got != "Toyota has received reports of paint peeling on certain vehicles with the original factory-applied Blizzard Pearl or Super White paint colors." {
		t.Fatalf("sentence: %q", got)
	}
	words := strings.Repeat("abcdefghi ", 30)
	got := cut(words, 50)
	if !strings.HasSuffix(got, "abcdefghi…") || len([]rune(got)) > 50 {
		t.Fatalf("words: %q", got)
	}
	if cut("short", 240) != "short" {
		t.Fatal("short text changed")
	}
}
