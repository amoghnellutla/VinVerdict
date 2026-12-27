import { describe, expect, it } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import type { DeepResult } from "./deep-result";
import { cleanDeep } from "./deep-result";
import { deepNote, digestLine, fastNotes, milesShort, noteMessages, phoneNotes, sendNow, shortName, titleWords } from "./phone";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";
import { runView } from "./run-view";
import type { RunFit } from "./collector-run";
import { allDeep, deepOk, withReport } from "./fixtures/deep-ok";

const SINCE = "2026-12-12T13:48:00.000Z";
// Dec 24 Best so far fix: a phone alert is a Best so far pick, so a car that goes now needs what a pick needs on top
// of the Dec 22 rule: an independent, current "no accidents" (his history check, or a named provider's dated summary)
// and the fee basis. The ad's word alone is never a deal: such a car goes in the digest as "To check", with what's missing.
const AT = "2026-12-12T14:00:00Z";
const mine = { status: null, quote: null, note: "", history: "clean", at: AT } as Reviewed["track"];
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
const bare = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed => {
  const vin = realVin(id);
  return {
    id, searchId: 1, url: `https://www.craigslist.org/view/d/car-${id}/${id}`, vin, price: 12_900, cost: 13_600, below: 1_500, perYear: 10_000, stop: false, titleRisk: false, maybeSold: false,
    tier: "good", flags: [{ level: "good", text: VIN_MATCH_TEXT }], research: null, track: null, source: "craigslist", alsoOn: [], firstSeen: AT, lastSeen: AT, checkedAt: AT, typical: 14_400,
    ...o,
    car: { year: 2016, make: "Toyota", model: "Camry", hybrid: true, trim: "XLE", vin, miles: 88_000, color: "silver", city: "Raleigh", state: "NC", cleanTitle: true, accident: null, miss: undefined, ...(o.car ?? {}) },
  } as unknown as Reviewed;
};
const car = (...a: Parameters<typeof bare>) => withReport(bare(...a));
const fit = (id: number): RunFit => ({ url: `https://www.craigslist.org/view/d/car-${id}/${id}`, label: "car", where: "Craigslist raleigh", search: "Camry Hybrid" });

describe("phone notifications: the car, then only the facts that decide it (Amogh's layout)", () => {
  it("a Strong candidate reads like his example, one fact per line", () => {
    expect(deepNote(deep())).toEqual({
      title: "Strong candidate: 2019 Camry Hybrid LE",
      lines: ["Title: Clean (your check)", "Price: $15,000 (fair $14.2k–15.8k)", "Color: Black", "Miles: 100k"],
      url: "https://www.craigslist.org/view/d/x/1",
    });
  });
  it("the title says where it comes from: the ad's word is the seller's, and nothing is 'verified'", () => {
    const n = deepNote(deep({ fit: { ...deep().fit, title: { status: "clean", from: "the ad says so" } } }));
    expect(n.lines[0]).toBe("Title: Clean (seller says, not verified)");
    expect(titleWords("unknown", null)).toBe("Not on record yet");
  });
  it("a fact that isn't known is left out, never guessed", () => {
    const n = deepNote(deep({ money: null, miles: null, fit: { ...deep().fit, color: null } }));
    expect(n.lines).toEqual(["Title: Clean (your check)", "Price: $15,000"]);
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
    // Cars 4 and 5 are the deep checks' cars, seen before this run, with everything a pick needs.
    const was = { firstSeen: "2026-12-01T00:00:00Z", track: mine, car: { seller: "private" } };
    // Each has a complete deep check (needed since Dec 25): cars 4 and 5 from this run, car 1 from an earlier one.
    const rows = [car(1, { tier: "great", track: mine, car: { seller: "private" } }), car(2), car(3, { firstSeen: "2026-12-01T00:00:00Z" }), car(4, { ...was, url: deep().url, price: 15_000 }), car(5, { ...was, url: "https://x.example/2", price: 13_300 })];
    const full = (r: Reviewed, o: Partial<DeepResult>) => { const k = deepOk(r, AT); return deep({ url: r.url, miles: r.car.miles, key: k.key, vin: k.vin, done: k.done, open: [], fit: { ...deep().fit, year: 2016 }, ...o }); };
    const view = runView(rows.map((r) => ({ ...fit(1), url: r.url })), rows);
    const out = phoneNotes([full(rows[3], {}), full(rows[4], { decision: "closer-look", name: "2017 Honda Accord Hybrid EX-L", price: 13_300 }), deepOk(rows[0], "2026-12-11T12:00:00.000Z"), deep({ url: "https://x.example/3", decision: "skip" }),
      deep({ url: "https://x.example/4", at: "2026-12-11T12:00:00.000Z" })], view, SINCE);
    // An answer without its buyer's report (cars 4 and 5) is never complete, so it can't back a pick (Dec 26); one with a
    // report is its own note (below).
    expect(out.urgent.map((n) => n.title)).toEqual(["Great deal: 2016 Camry Hybrid XLE"]);
    expect(out.urgent[0].lines).toEqual(["Title: Clean (your check)", "Price: $12,900", "Color: Silver", "Miles: 88k"]);
    // Car 2 has only the ad's "clean title" and no accident history: To check, not a Good deal (Dec 24 Best so far fix).
    expect(out.digest.map((d) => d.line)).toEqual([
      "To check: 2019 Camry Hybrid LE, $15,000, 88k mi, deep check incomplete: still needs its buyer's report on the Deep checks page",
      "To check: 2017 Accord Hybrid EX-L, $13,300, 88k mi, deep check incomplete: still needs its buyer's report on the Deep checks page",
      "To check: 2016 Camry Hybrid XLE, $12,900, 88k mi, accident history unavailable",
    ]);
  });
  it("a deep check's Strong isn't sent as one while the board still lacks a check, or knows bad news", () => {
    const at_ = { firstSeen: "2026-12-01T00:00:00Z", url: deep().url };
    const notes = (r: Reviewed) => phoneNotes([deep()], runView([{ ...fit(1), url: r.url }], [r]), SINCE);
    const checking = notes(car(4, at_));
    expect(checking.urgent).toEqual([]);
    expect(checking.digest.map((d) => d.line)).toEqual(["To check: 2019 Camry Hybrid LE, $15,000, 100k mi, accident history unavailable"]);
    const hurt = notes(car(4, { ...at_, car: { accident: "reported" } }));
    expect([...hurt.urgent, ...hurt.digest]).toEqual([]);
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
    const reviewed = [car(1, { tier: "great", track: mine, car: { seller: "private" } }), car(2), car(3, { tier: "great" })];
    const urls = new Set([car(1).url, car(2).url]);
    const posted = { [car(1).url]: Date.parse("2026-12-13T19:12:00Z") / 1000 };
    const out = fastNotes(reviewed, urls, posted, "America/New_York", allDeep(AT));
    expect(out.urgent).toEqual([{ title: "Just listed: 2016 Camry Hybrid XLE", lines: ["Title: Clean (your check)", "Price: $12,900", "Color: Silver", "Miles: 88k", "Posted 2:12 PM in Raleigh, NC"], url: car(1).url }]);
    // The ad's word only: To check, not a Good deal (Dec 24 Best so far fix).
    expect(out.digest.map((d) => d.line)).toEqual(["To check: 2016 Camry Hybrid XLE, $12,900, 88k mi, accident history unavailable"]);
  });
  it("nothing that only looks cheap: a stop warning, a car he passed on, or one not verified never goes now", () => {
    const reviewed = [car(1, { tier: "great", stop: true }), car(2, { tier: "great", track: { status: "passed" } as Reviewed["track"] }), car(3, { tier: "great", flags: [] })];
    const out = fastNotes(reviewed, new Set(reviewed.map((r) => r.url)), {}, "America/New_York");
    expect(out.urgent).toEqual([]);
    expect(out.digest.map((d) => d.url)).toEqual([car(3).url]);
  });
});

describe("a Good deal under 100k miles with a clean title on record goes now (Amogh, 2026-12-22)", () => {
  const now = (r: Reviewed) => sendNow(r, deepOk(r, AT));
  const dealer = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}) =>
    car(id, { source: "dealer", ...o, car: { feesIncluded: true, history: { accidents: 0, provider: "AutoCheck", asOf: "2026-12-10", channel: "history-section" }, ...(o.car ?? {}) } });
  it("Good, 88k miles, Carfax clean through the dealer feed: now, headed Good deal, the title with its source", () => {
    const view = runView([fit(1)], [dealer(1)]);
    const out = phoneNotes([deepOk(dealer(1), "2026-12-11T12:00:00Z")], view, SINCE);
    expect(out.urgent).toEqual([{ title: "Good deal: 2016 Camry Hybrid XLE", lines: ["Title: Clean (Carfax)", "Price: $12,900", "Color: Silver", "Miles: 88k"], url: dealer(1).url }]);
    expect(out.digest).toEqual([]);
  });
  it("his own history report says clean: now, from any site", () => {
    expect(now(car(1, { track: mine, car: { seller: "private" } }))).toBe(true);
  });
  it("waits for the digest: the ad's word only, 100k miles or more, miles unknown, or a check that fails", () => {
    expect(now(car(1))).toBe(false);
    expect(now(dealer(2, { car: { miles: 100_000 } }))).toBe(false);
    expect(now(dealer(3, { car: { miles: null } }))).toBe(false);
    expect(now(dealer(4, { flags: [] }))).toBe(false);
    expect(now(dealer(5, { titleRisk: true }))).toBe(false);
    expect(now(dealer(6, { track: { history: "problem" } as Reviewed["track"] }))).toBe(false);
    expect(now(dealer(7, { tier: "fair" }))).toBe(false);
  });
  it("the fast lane uses the same rule: Just listed", () => {
    const out = fastNotes([dealer(1)], new Set([dealer(1).url]), {}, "America/New_York", allDeep(AT));
    expect(out.urgent.map((n) => n.title)).toEqual(["Just listed: 2016 Camry Hybrid XLE"]);
  });
  it("a Great deal goes now as before, whatever its miles", () => {
    expect(now(car(1, { tier: "great", track: mine, car: { miles: 140_000, seller: "private" } }))).toBe(true);
  });
});
