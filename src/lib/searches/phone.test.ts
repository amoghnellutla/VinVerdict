import { describe, expect, it } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import type { DeepResult } from "./deep-result";
import { cleanDeep } from "./deep-result";
import { deepNote, digestLine, fastNotes, milesShort, noteMessages, phoneNotes, sendNow, shortName, titleWords } from "./phone";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";
import { runView } from "./run-view";
import type { RunFit } from "./collector-run";

const SINCE = "2026-12-12T13:48:00.000Z";
const realVin = (serial: number) => {
  const v = `4T1BD1FK0FU${String(100000 + serial)}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const deep = (o: Partial<DeepResult> = {}): DeepResult => ({
  key: "craigslist.org/x", url: "https://www.craigslist.org/view/d/x/1", name: "2019 Toyota Camry Hybrid LE", price: 15_000, at: "2026-12-12T14:02:00.000Z", miles: 100_400,
  decision: "strong", headline: "A strong candidate", by: "ai", reasons: ["Priced under its fair range"], confirmed: [], assumptions: [],
  money: { low: 14_200, high: 15_800, likely: 15_000, label: "Fair", open: 14_300, walkAway: 15_500, basis: "40 similar cars", confidence: "high" },
  todo: [], changeMind: [], priced: true, note: null,
  fit: { year: 2019, make: "Toyota", model: "Camry", hybrid: true, price: 15_000, color: "black", title: { status: "clean", from: "your history report" }, accident: { status: "none", from: "your history report" } },
  ...o,
});
const car = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed => {
  const vin = realVin(id);
  return {
    id, searchId: 1, url: `https://www.craigslist.org/view/d/car-${id}/${id}`, vin, price: 12_900, cost: 13_600, below: 1_500, perYear: 10_000, stop: false, titleRisk: false, maybeSold: false,
    tier: "good", flags: [{ level: "good", text: VIN_MATCH_TEXT }], research: null, track: null, source: "craigslist", alsoOn: [], firstSeen: "2026-12-12T14:00:00Z",
    ...o,
    car: { year: 2016, make: "Toyota", model: "Camry", hybrid: true, trim: "XLE", vin, miles: 88_000, color: "silver", city: "Raleigh", state: "NC", cleanTitle: true, accident: null, miss: undefined, ...(o.car ?? {}) },
  } as unknown as Reviewed;
};
const fit = (id: number): RunFit => ({ url: `https://www.craigslist.org/view/d/car-${id}/${id}`, label: "car", where: "Craigslist raleigh", search: "Camry Hybrid" });

describe("phone notifications: the car, then only the facts that decide it (Amogh's layout)", () => {
  it("a Strong candidate reads like his example, one fact per line", () => {
    expect(deepNote(deep())).toEqual({
      title: "Strong candidate: 2019 Camry Hybrid LE",
      lines: ["Title: Clean (verified)", "Price: $15,000 (fair $14.2k–15.8k)", "Color: Black", "Miles: 100k"],
      url: "https://www.craigslist.org/view/d/x/1",
    });
  });
  it("'verified' only for a record: the ad's word is the seller's", () => {
    const n = deepNote(deep({ fit: { ...deep().fit, title: { status: "clean", from: "the ad says so" } } }));
    expect(n.lines[0]).toBe("Title: Clean (seller says, not verified)");
    expect(titleWords("unknown", false)).toBe("Not on record yet");
  });
  it("a fact that isn't known is left out, never guessed", () => {
    const n = deepNote(deep({ money: null, miles: null, fit: { ...deep().fit, color: null } }));
    expect(n.lines).toEqual(["Title: Clean (verified)", "Price: $15,000"]);
    expect(deepNote(deep({ fit: { ...deep().fit, color: "N/A" } })).lines.some((l) => l.startsWith("Color"))).toBe(false);
  });
  it("short forms", () => {
    expect(shortName("2016 Honda Accord Hybrid EX-L")).toBe("2016 Accord Hybrid EX-L");
    expect(milesShort(97_400)).toBe("97k");
    expect(milesShort(640)).toBe("640");
    expect(milesShort(null)).toBeNull();
    expect(digestLine("Closer look", "2017 Honda Accord Hybrid EX-L", 13_300, [12_100, 13_900], 118_500, "clean title (seller says)"))
      .toBe("Closer look: 2017 Accord Hybrid EX-L, $13,300 (fair $12.1k–13.9k), 119k mi, clean title (seller says)");
  });
  it("Strong candidates and verified Great deals now; Closer look and the rest in the digest; a Skip never", () => {
    const view = runView([fit(1), fit(2), fit(3)], [car(1, { tier: "great" }), car(2), car(3, { firstSeen: "2026-12-01T00:00:00Z" })]);
    const out = phoneNotes([deep(), deep({ url: "https://x.example/2", decision: "closer-look", name: "2017 Honda Accord Hybrid EX-L", price: 13_300 }), deep({ url: "https://x.example/3", decision: "skip" }),
      deep({ url: "https://x.example/4", at: "2026-12-11T12:00:00.000Z" })], view, SINCE);
    expect(out.urgent.map((n) => n.title)).toEqual(["Strong candidate: 2019 Camry Hybrid LE", "Great deal: 2016 Camry Hybrid XLE"]);
    expect(out.urgent[1].lines).toEqual(["Title: Clean (seller says, not verified)", "Price: $12,900", "Color: Silver", "Miles: 88k"]);
    expect(out.digest.map((d) => d.line)).toEqual([
      "Closer look: 2017 Accord Hybrid EX-L, $13,300 (fair $14.2k–15.8k), 100k mi, clean title (verified)",
      "Good deal: 2016 Camry Hybrid XLE, $12,900, 88k mi, clean title (seller says)",
    ]);
  });
  it("a deep check with a buyer's report is its own note (kept with the report), never sent twice", () => {
    const view = runView([fit(1), fit(2)], [car(1, { tier: "great" }), car(2)]);
    const withReport = deep({ url: "https://x.example/2", decision: "closer-look", report: { call: "not-as-listed", url: "https://vinverdict.vercel.app/reports#r-x" } });
    const out = phoneNotes([withReport], view, SINCE);
    expect(out.digest.map((d) => d.line).join("\n")).not.toMatch(/Closer look/);
    expect(out.digest.some((d) => d.url === "https://x.example/2")).toBe(false);
    // The report link survives the collector's run report.
    expect(cleanDeep(JSON.parse(JSON.stringify(withReport)))!.report).toEqual({ call: "not-as-listed", url: "https://vinverdict.vercel.app/reports#r-x" });
    expect(cleanDeep(JSON.parse(JSON.stringify({ ...withReport, report: { call: "maybe", url: "javascript:x" } })))!.report).toBeUndefined();
  });
  it("an answer saved before miles were kept still reads (no Miles line)", () => {
    const { miles: _m, ...old } = deep();
    void _m;
    const d = cleanDeep(JSON.parse(JSON.stringify(old)))!;
    expect(d.miles).toBeNull();
    expect(deepNote(d).lines.some((l) => l.startsWith("Miles"))).toBe(false);
    expect(cleanDeep(JSON.parse(JSON.stringify(deep())))!.miles).toBe(100_400);
  });
});

describe("the seller message that travels with each phone note", () => {
  it("each noted car gets the same message the Auto search page offers; a car not in the run gets none", () => {
    const view = runView([fit(1), fit(2)], [car(1, { tier: "great" }), car(2)]);
    const notes = phoneNotes([deep()], view, SINCE);
    const msgs = noteMessages(notes, view);
    expect(Object.keys(msgs).sort()).toEqual([car(1).url, car(2).url].sort());
    expect(msgs[car(1).url]).toMatch(/^Hi, I'm interested in the 2016 Toyota Camry Hybrid XLE with 88,000 miles listed at \$12,900\. Is it still available\?/);
    expect(msgs[deep().url]).toBeUndefined();
  });
});

describe("the fast lane's notes: 'Just listed' for a verified Great deal, the rest at 12 PM", () => {
  it("a Great deal just found goes now with when and where it was posted; a Good one waits; a car not just found isn't noted", () => {
    const reviewed = [car(1, { tier: "great" }), car(2), car(3, { tier: "great" })];
    const urls = new Set([car(1).url, car(2).url]);
    const posted = { [car(1).url]: Date.parse("2026-12-13T19:12:00Z") / 1000 };
    const out = fastNotes(reviewed, urls, posted, "America/New_York");
    expect(out.urgent).toEqual([{ title: "Just listed: 2016 Camry Hybrid XLE", lines: ["Title: Clean (seller says, not verified)", "Price: $12,900", "Color: Silver", "Miles: 88k", "Posted 2:12 PM in Raleigh, NC"], url: car(1).url }]);
    expect(out.digest.map((d) => d.line)).toEqual(["Good deal: 2016 Camry Hybrid XLE, $12,900, 88k mi, clean title (seller says)"]);
  });
  it("nothing that only looks cheap: a stop warning, a car he passed on, or one not verified never goes now", () => {
    const reviewed = [car(1, { tier: "great", stop: true }), car(2, { tier: "great", track: { status: "passed" } as Reviewed["track"] }), car(3, { tier: "great", flags: [] })];
    const out = fastNotes(reviewed, new Set(reviewed.map((r) => r.url)), {}, "America/New_York");
    expect(out.urgent).toEqual([]);
    expect(out.digest.map((d) => d.url)).toEqual([car(3).url]);
  });
});

describe("a Good deal under 100k miles with a clean title on record goes now (Amogh, 2026-12-22)", () => {
  const dealer = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}) => car(id, { source: "dealer", ...o });
  it("Good, 88k miles, Carfax clean through the dealer feed: now, headed Good deal, title verified", () => {
    const view = runView([fit(1)], [dealer(1)]);
    const out = phoneNotes([], view, SINCE);
    expect(out.urgent).toEqual([{ title: "Good deal: 2016 Camry Hybrid XLE", lines: ["Title: Clean (verified)", "Price: $12,900", "Color: Silver", "Miles: 88k"], url: dealer(1).url }]);
    expect(out.digest).toEqual([]);
  });
  it("his own history report says clean: now, from any site", () => {
    expect(sendNow(car(1, { track: { history: "clean" } as Reviewed["track"] }))).toBe(true);
  });
  it("waits for the digest: the ad's word only, 100k miles or more, miles unknown, or a check that fails", () => {
    expect(sendNow(car(1))).toBe(false);
    expect(sendNow(dealer(2, { car: { miles: 100_000 } }))).toBe(false);
    expect(sendNow(dealer(3, { car: { miles: null } }))).toBe(false);
    expect(sendNow(dealer(4, { flags: [] }))).toBe(false);
    expect(sendNow(dealer(5, { titleRisk: true }))).toBe(false);
    expect(sendNow(dealer(6, { track: { history: "problem" } as Reviewed["track"] }))).toBe(false);
    expect(sendNow(dealer(7, { tier: "fair" }))).toBe(false);
  });
  it("the fast lane uses the same rule: Just listed", () => {
    const out = fastNotes([dealer(1)], new Set([dealer(1).url]), {}, "America/New_York");
    expect(out.urgent.map((n) => n.title)).toEqual(["Just listed: 2016 Camry Hybrid XLE"]);
  });
  it("a Great deal goes now as before, whatever its miles", () => {
    expect(sendNow(car(1, { tier: "great", car: { miles: 140_000 } }))).toBe(true);
  });
});
