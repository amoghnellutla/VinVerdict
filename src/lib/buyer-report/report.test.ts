import { describe, expect, it } from "vitest";
import { summarizeHistory } from "@/lib/history/summary";
import { fitCheck, type FitCar } from "@/lib/rules/rules";
import { photoFindings } from "@/lib/ai/photo-read";
import { readPage } from "./page";
import { buildReport, fitReport, niceMake, reportProblems, type Alt, type ReportInput } from "./report";
import * as A from "./accord2017.fixture";
import { cleanReport } from "./clean";

const fit: FitCar = {
  year: 2017, make: "HONDA", model: "Accord", hybrid: true, price: 9_995, fee: null, color: "gray",
  title: { status: "clean", from: "the ad says so" }, accident: { status: "unknown", from: null },
};

function accord(over: Partial<ReportInput> = {}): ReportInput {
  const history = summarizeHistory(A.HISTORY, A.NOW);
  return {
    key: "priorityonecoastal.com/Inventory/Details/7bfdc538", url: A.URL, name: "2017 Honda Accord Hybrid Touring", price: 9_995, miles: 192_910, vin: A.VIN, at: A.NOW.toISOString(),
    car: { year: 2017, make: "HONDA", model: "Accord", trim: "Touring", hybrid: true, color: "Grey", plant: "Sayama, Japan", vinOk: true, decodedTrim: "Hybrid Touring", decoded: true },
    seller: { name: "Priority One Coastal", kind: "dealer", city: "Newport", state: "NC" },
    rules: fitCheck({ maxAsking: 15_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, fit).items,
    verdict: A.VERDICT, money: A.MONEY, history, recalls: A.RECALLS, complaints: A.COMPLAINTS,
    battery: { text: "Hybrid battery warranty: past Honda's 8-year/100,000-mile term (192,910 miles is 92,910 past its 100,000-mile limit)", over: true, href: "https://hondanews.com/en-US/releases/2017-honda-accord-hybrid-press-kit-powertrain" },
    breaks: [], checklist: ["Hybrid battery: ask for a health reading (state of health) from a Honda dealer's scan tool"], stops: [],
    page: readPage(A.PAGE_TEXT, []),
    photos: { total: 24, reads: A.PHOTO_READS, findings: photoFindings(A.PHOTO_READS, { miles: 192_910, vin: A.VIN }) },
    alternatives: A.ALTERNATIVES, buyerState: "NC", gaps: [], now: A.NOW,
    ...over,
  };
}

describe("the dealer page", () => {
  const p = readPage(A.PAGE_TEXT, []);
  it("reads the fee terms, the claims and the phone", () => {
    expect(p.feeTerms).toBe("excluded");
    expect(p.docFee).toBeNull();
    expect(p.claims.cleanHistory?.toLowerCase()).toBe("clean carfax");
    expect(p.claims.noAccidents).toBe(true);
    expect(p.claims.owners).toBe(2);
    expect(p.claims.bhph).toBe(true);
    expect(p.phone).toBe("(252) 773-0100");
    expect(p.equipment).toEqual(expect.arrayContaining(["leather", "sunroof", "adaptive cruise", "backup camera"]));
  });
  it("finds a free Carfax link among the page's links", () => {
    expect(readPage("", ["https://www.carfax.com/VehicleHistory/p/Report.cfx?partner=DVW_1&vin=JHMCR6F76HC002158"]).links.carfax).toMatch(/carfax\.com/);
  });
});

describe("photos the check didn't open (Dec 27: 3 of a dealer's 36 were read)", () => {
  const page = (n: number) => ({ ...readPage(A.PAGE_TEXT, []), photoCount: n });
  it("counts the page's own number, and says only what the ones it looked at don't show", () => {
    expect(readPage("2014 Honda Accord Hybrid\n$4,699\nPhotos (36)\nShare Vehicle").photoCount).toBe(36);
    const r = buildReport(accord({ page: page(36) }));
    expect(r.photos).toMatchObject({ read: A.PHOTO_READS.length, total: 36 });
    expect(r.photos?.missing.join(" ")).not.toMatch(/\bNo photo\b/);
  });
  it("points at the dashboard photo whose miles it couldn't read, by its place in the gallery", () => {
    const reads = [{ n: 1, shows: "exterior" as const }, { n: 26, shows: "dashboard" as const }].map((x) => ({ ...x, signs: [], lights: [], odometer: null, vin: null }));
    const text = (r: typeof reads) => buildReport(accord({ page: page(36), photos: { total: 8, reads: r, findings: [] } })).photos!.missing.join("\n");
    expect(text(reads)).toContain("the dashboard is in photo 26, so look there yourself");
    expect(text(reads)).not.toMatch(/don't show the odometer/);
    expect(text(reads.slice(0, 1))).toContain("The photos looked at don't show the odometer reading");
  });
  it("control: with every photo looked at, a missing one is missing", () => {
    const n = A.PHOTO_READS.length;
    const reads = A.PHOTO_READS.map((r) => ({ ...r, shows: "exterior" as const }));
    const r = buildReport(accord({ page: page(n), photos: { total: n, reads, findings: [] } }));
    expect(r.photos?.missing).toContain("No photo shows the odometer reading");
  });
  it("writes the VIN's model once", () => {
    const a = accord();
    expect(buildReport({ ...a, car: { ...a.car, decodedTrim: "Accord Hybrid Touring" } }).car[0].text).toMatch(/2017 Honda Accord Hybrid Touring/);
  });
});

describe("deep-report corpus: the 2017 Accord Hybrid Touring (the check called 0% useful)", () => {
  const r = buildReport(accord());
  it("is decision-ready (the quality gate passes)", () => {
    expect(reportProblems(r, { history: true })).toEqual([]);
  });
  // Changed 2026-12-24 (audit Deep Check risk 2): the 2019 found the same day has no clean title on record and costs
  // $1,100 more with fees against this car's unknown fee, so it no longer flips the call; it stays in the side-by-side.
  it("keeps the 2019 already found side by side, but it doesn't flip the call (its title isn't on record)", () => {
    expect(r.call).toBe("buy-if");
    expect(r.instead).toBeNull();
    expect(r.money.alternatives.map((a) => a.url)).toContain("https://www.cargurus.com/Cars/listing/459973796");
  });
  it("doesn't count the ad's clean title as on record, and says how to settle it for free", () => {
    const title = r.rules.find((x) => x.rule === "Clean title")!;
    expect(title.status).toBe("unknown");
    expect(title.href).toBe("https://www.nicb.org/vincheck");
    expect(r.conditions).toEqual(expect.arrayContaining(["A history report shows a clean title", "A history report shows no accidents", "A hybrid battery health test comes back good"]));
  });
  it("tells the life story: one dealer group in 2020, for sale again now, 2 owners fits", () => {
    expect(r.timeline.map((t) => t.text).join("\n")).toMatch(/most from one dealer group \(names starting "Priority"\)/);
    expect(r.timeline.some((t) => /– now/.test(t.when) && /Priority One Coastal/.test(t.text))).toBe(true);
    expect(r.story.map((l) => l.text).join("\n")).toMatch(/The ad says 2 owners; 1 earlier sale on record fits that/);
  });
  it("lists what the photos show and what they leave out", () => {
    expect(r.photos?.missing.join("\n")).toMatch(/No odometer reading made out: the dashboard is in photo \d+/);
    expect(r.photos?.seen.map((l) => l.text).join(" ")).toMatch(/Worn seats or steering wheel/);
    expect(r.money.leverage.join(" ")).toMatch(/hazy or yellowed headlights/);
  });
  it("prices it out the door without guessing the dealer fee", () => {
    expect(r.money.otd.total).toBeNull();
    expect(r.money.otd.note).toMatch(/excludes tax, title and fees/);
    expect(r.money.otd.lines.find((l) => l.label === "Dealer fee")?.note).toMatch(/ask for it in writing/);
    expect(r.money.otd.lines.some((l) => /NC/.test(l.label) && l.amount === 300)).toBe(true);
    expect(r.money.offer).toBe("Open at $9,500; the asking price is already inside the fair range: don't pay more than asking");
  });
  it("names each recall and what it fixes", () => {
    expect(r.recalls.map((x) => x.id)).toEqual(["23V858000", "26V332000"]);
    expect(r.recalls[0].what).toBe("The fuel pump inside the fuel tank may fail.");
  });
  it("writes the dealer message: the Carfax the ad mentions, the out-the-door price, an odometer photo, records, recalls", () => {
    expect(r.message).toMatch(/the CARFAX report your ad mentions/i);
    expect(r.message).toMatch(/out-the-door price in writing/);
    expect(r.message).toMatch(/odometer/);
    expect(r.message).toMatch(/recalls 23V858000 and 26V332000/);
    expect(r.phone).toBe("(252) 773-0100");
  });
  it("fits the inbox (16 KB)", () => {
    expect(JSON.stringify(r).length).toBeLessThan(14_000);
  });
});

describe("the call", () => {
  it("is Skip on a Stop finding", () => {
    expect(buildReport(accord({ stops: ["Branded title: salvage"] })).call).toBe("skip");
  });
  it("is Buy if when nothing better is found and the price is fair", () => {
    expect(buildReport(accord({ alternatives: [] })).call).toBe("buy-if");
  });
});

// Audit Deep Check risk 2: only a materially better car, its clean title on record, at a comparable all-in cost,
// changes the call to "Don't buy it as listed"; the same VIN at another address is this car, not an alternative.
describe("a car already found changes the call only on facts", () => {
  const alt = (over: Partial<Alt> = {}): Alt => ({ name: "2018 Toyota Camry LE", url: "https://www.example.com/listing/alt-1", year: 2018, miles: 80_000, price: 12_400, cost: 12_400, feesIn: true, tier: "good", note: "every check passed", titleOnRecord: true, vin: "4T1B11HK5JU000001", ...over });
  const me = (alternatives: Alt[], over: Partial<ReportInput> = {}) =>
    buildReport(accord({
      price: 12_000, miles: 95_000, vin: "4T1B11HK1JU000002", alternatives,
      car: { ...accord().car, year: 2018, make: "Toyota", model: "Camry", trim: "LE", hybrid: false },
      money: { ...A.MONEY, low: 11_000, high: 13_500, likely: 12_500, open: null, walkAway: null },
      ...over,
    }));

  it("audit case: a $14,999 car with one fewer mile, unknown fees and unresolved title doesn't flip a conditional $12,000 car", () => {
    const r = me([alt({ price: 14_999, cost: 14_999, miles: 94_999, feesIn: false, titleOnRecord: undefined, note: "title not on record yet" })]);
    expect(r.call).toBe("buy-if");
    expect(r.instead).toBeNull();
    expect(r.why.join(" ")).not.toMatch(/already found/);
  });
  it("control: a newer car with its clean title on record at about the same all-in cost does", () => {
    const r = me([alt({ year: 2019, miles: 70_000, cost: 12_400 })]);
    expect(r.call).toBe("not-as-listed");
    expect(r.instead?.url).toBe("https://www.example.com/listing/alt-1");
    expect(r.why.join(" ")).toMatch(/25,000 fewer miles for \$12,400 with fees, its clean title on record/);
  });
  it("the same car's title only by the ad's word: no", () => {
    expect(me([alt({ year: 2019, miles: 70_000, titleOnRecord: undefined })]).instead).toBeNull();
  });
  it("its fees unknown: no (its cost isn't all-in)", () => {
    expect(me([alt({ year: 2019, miles: 70_000, feesIn: false })]).instead).toBeNull();
  });
  it("more than 5% dearer all-in: no", () => {
    expect(me([alt({ year: 2019, miles: 70_000, cost: 12_700 })]).instead).toBeNull();
    expect(me([alt({ year: 2019, miles: 70_000, cost: 12_600 })]).instead).not.toBeNull();
  });
  it("the same year and only a few thousand fewer miles: not materially better", () => {
    expect(me([alt({ miles: 91_000 })]).instead).toBeNull();
    expect(me([alt({ miles: 84_000 })]).instead).not.toBeNull();
  });
  it("a Fair-priced car: no", () => {
    expect(me([alt({ year: 2019, miles: 70_000, tier: "fair" })]).instead).toBeNull();
  });
  it("the same VIN at another address is this car: neither the call nor the side-by-side", () => {
    const r = me([alt({ year: 2018, miles: 60_000, vin: "4t1b11hk1ju000002", url: "https://www.othersite.example/cars/123" })]);
    expect(r.instead).toBeNull();
    expect(r.money.alternatives).toEqual([]);
  });
  it("the same listing with tracking bits is this car too", () => {
    const r = me([alt({ year: 2019, miles: 60_000, vin: null, url: `${A.URL}/?utm_source=x#photos` })]);
    expect(r.money.alternatives).toEqual([]);
  });
});

// Audit Deep Check risk 3: a Strong verdict is "Buy it" only on positive evidence: a price check, a clean title and no
// accidents on record (every rule met), the listing's page read, the fees known, the VIN decoded. Anything missing
// keeps it conditional and names what's missing.
describe("a Buy needs positive evidence", () => {
  const RULES = { maxAsking: 15_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null };
  const proven: FitCar = { ...fit, title: { status: "clean", from: "your history report" }, accident: { status: "none", from: "your history report" } };
  const strong = (over: Partial<ReportInput> = {}) =>
    buildReport(accord({
      verdict: { ...A.VERDICT, decision: "strong", headline: "A strong candidate." },
      rules: fitCheck(RULES, proven).items,
      page: readPage(`${A.PAGE_TEXT}\nDocumentation fee $499`, []),
      alternatives: [],
      ...over,
    }));

  it("a dashboard photo with other miles than the ad: not a Buy, and the condition says both numbers", () => {
    const look = (odometer: number) => strong({ photos: { total: 1, reads: [{ n: 26, shows: "dashboard", signs: [], lights: [], odometer, vin: null }], findings: [] } });
    const r = look(241_300);
    expect(r.call).toBe("buy-if");
    expect(r.conditions).toContain("The seller explains, with records, why the dashboard in photo 26 reads 241,300 miles and the ad says 192,910");
    expect(r.conditions.join()).not.toMatch(/another listing of this VIN/);
    expect(look(192_950).call).toBe("buy"); // control
    expect(strong({ page: { ...readPage(`${A.PAGE_TEXT}\nDocumentation fee $499`, []), pending: true }, photos: { total: 1, reads: [{ n: 26, shows: "dashboard", signs: [], lights: [], odometer: 192_950, vin: null }], findings: [] } }).call).toBe("buy-if");
  });
  it("everything on record: Buy it (control)", () => {
    const r = strong();
    expect(r.call).toBe("buy");
    expect(r.conditions).toEqual([]);
    expect(reportProblems(r, { history: true })).toEqual([]);
  });
  it("not priced: not Buy, and says the price is unchecked", () => {
    const r = strong({ money: null });
    expect(r.call).toBe("buy-if");
    expect(r.conditions.join(" ")).toMatch(/price check/i);
  });
  it("no rules checked: not Buy", () => {
    const r = strong({ rules: [] });
    expect(r.call).toBe("buy-if");
    expect(r.conditions.join(" ")).toMatch(/clean title/i);
  });
  it("the page wasn't read: not Buy", () => {
    const r = strong({ page: null });
    expect(r.call).toBe("buy-if");
    expect(r.conditions.join(" ")).toMatch(/listing's page/i);
  });
  it("a dealer fee not printed: not Buy, ask for the out-the-door price", () => {
    const r = strong({ page: readPage(A.PAGE_TEXT, []) });
    expect(r.call).toBe("buy-if");
    expect(r.conditions.join(" ")).toMatch(/out-the-door price in writing/i);
  });
  it("a private seller has no dealer fee to ask about (fees bounded)", () => {
    expect(strong({ seller: { name: null, kind: "private", city: null, state: "NC" }, page: readPage(A.PAGE_TEXT, []) }).call).toBe("buy");
  });
  it("the VIN decode unavailable: not Buy", () => {
    const r = strong({ car: { ...accord().car, decoded: false, decodedTrim: null } });
    expect(r.call).toBe("buy-if");
    expect(r.conditions.join(" ")).toMatch(/VIN decode/i);
  });
  it("a stored Buy without its evidence reads back as Buy if, never Buy", () => {
    const r = strong();
    const old = JSON.parse(JSON.stringify({ ...r, evidence: undefined }));
    const back = cleanReport(old)!;
    expect(back.call).toBe("buy-if");
    expect(back.conditions.length).toBeGreaterThan(0);
    expect(cleanReport(JSON.parse(JSON.stringify(r)))!.call).toBe("buy");
  });

  // R15: the same VIN listed elsewhere (synthetic addresses and sellers). Its miles, price and seller are its own facts.
  const COPY = { url: "https://www.cars.example/vehicle/77", price: 9_495, miles: 192_950, seller: "Coastal Auto Sales LLC" };
  it("a copy of the VIN at another site is shown with its own seller and price, and a few miles apart doesn't block Buy", () => {
    const r = strong({ copies: [COPY] });
    expect(r.call).toBe("buy");
    const s = r.seller.map((l) => l.text);
    expect(s[1]).toBe("The same VIN is also listed by Coastal Auto Sales LLC on cars.example for $9,495 ($500 less than here). Ask which listing is current.");
    expect(r.seller[1]).toMatchObject({ tag: "seller", source: "cars.example", href: COPY.url });
  });
  it("a copy with another odometer reading: not Buy, the miles conflict is named and asked about", () => {
    const r = strong({ copies: [{ ...COPY, miles: 128_400 }] });
    expect(r.call).toBe("buy-if");
    expect(r.evidence?.milesAgree).toBe(false);
    expect(r.seller[1].text).toMatch(/with 128,400 mi \(this ad says 192,910 mi\)\. Ask which listing is current and which odometer reading is right\./);
    expect(r.conditions.join(" ")).toMatch(/odometer photo settles the miles/);
    // Higher miles elsewhere count the same (the lower reading could be the wrong one).
    expect(strong({ copies: [{ ...COPY, miles: 240_000 }] }).call).toBe("buy-if");
  });
  it("a copy survives trimming to fit the inbox, and a copy without a usable price is left out", () => {
    const fat = strong({ copies: [COPY], checklist: Array.from({ length: 10 }, (_, k) => `Check ${k} ${"x".repeat(200)}`) });
    expect(fat.seller.length).toBeGreaterThan(3); // more seller lines than a trimmed report keeps
    const small = fitReport(fat, 2_000);
    expect(small.seller.length).toBeLessThanOrEqual(3);
    expect(small.seller.map((l) => l.text).join(" ")).toMatch(/same VIN is also listed/);
    expect(strong({ copies: [{ ...COPY, price: 0 }, { ...COPY, price: Number.NaN }] }).seller.map((l) => l.text).join(" ")).not.toMatch(/same VIN/);
  });
  it("a stored Buy carrying a page price that disagrees reads back as Buy if, whatever its stored evidence says", () => {
    const r = strong();
    const forged = JSON.parse(JSON.stringify({ ...r, pagePrice: 11_495 }));
    const back = cleanReport(forged)!;
    expect(back.call).toBe("buy-if");
    expect(back.conditions.join(" ")).toMatch(/confirms this car's VIN and current price in writing/);
    expect(cleanReport(JSON.parse(JSON.stringify({ ...r, pagePrice: r.price })))!.call).toBe("buy"); // control: same price
  });
  it("the build gate names a Buy with a page price conflict and another car's page read as this one's (controls: clean)", () => {
    const r = strong();
    expect(reportProblems(r, { history: true })).toEqual([]);
    expect(reportProblems({ ...r, pagePrice: 11_495 }, { history: true })).toContain("a Buy while the listing's page asks another price");
    const other = { ...r, call: "buy-if" as const, why: ["The listing's page showed a different car (VIN 4T1G11AK1LU000017), not this one: its words, fees and photos weren't used."] };
    expect(reportProblems(other, { history: true })).toContain("another car's page read as this one's");
    expect(reportProblems({ ...other, evidence: { ...r.evidence!, pageRead: false } }, { history: true })).not.toContain("another car's page read as this one's");
  });
  it("a stored report with a miles conflict never reads back as Buy", () => {
    const r = strong({ copies: [{ ...COPY, miles: 128_400 }] });
    const forged = JSON.parse(JSON.stringify({ ...r, call: "buy", evidence: { ...r.evidence, milesAgree: "yes" } }));
    expect(cleanReport(forged)!.call).toBe("buy-if");
  });
});

describe("makes as people write them", () => {
  it("title-cases NHTSA's capitals and keeps short ones", () => {
    expect(niceMake("HONDA")).toBe("Honda");
    expect(niceMake("MERCEDES-BENZ")).toBe("Mercedes-Benz");
    expect(niceMake("LAND ROVER")).toBe("Land Rover");
    expect(niceMake("BMW")).toBe("BMW");
    expect(niceMake("Toyota")).toBe("Toyota");
    expect(niceMake(null)).toBeNull();
  });
});

describe("what the message asks first (Dec 30: a car with no VIN, and the message never asked for it)", () => {
  it("the VIN, when the ad has none; the report's first condition says why", () => {
    const r = buildReport(accord({ vin: null }));
    expect(r.message).toMatch(/could you send me: 1\) the full VIN, with a photo of its plate/);
    expect(r.conditions[0]).toMatch(/^The seller sends the VIN/);
    expect(r.conditions.filter((c) => /VIN/.test(c))).toHaveLength(1);
    expect(buildReport(accord()).message).not.toMatch(/the full VIN/);
  });
  it("whether it's still for sale, when the ad is marked Pending, and it's never \"Buy it\"", () => {
    const page = { ...readPage(A.PAGE_TEXT, []), pending: true as const };
    const r = buildReport(accord({ page }));
    expect(r.message).toMatch(/1\) whether it's still for sale/);
    expect(r.conditions[0]).toMatch(/still for sale/);
  });
});
