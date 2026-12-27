/**
 * The one decision (lib/searches/eligibility `decide`), gate by gate: each test takes one thing away from a car that is a
 * pick, and the car stops being one. The first test is the control: with everything in place it is "best". Made-up VINs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import { bestAcross } from "./best";
import { reviewCard } from "./car-report";
import { decide, type DecideContext } from "./eligibility";
import { deepOk } from "./fixtures/deep-ok";
import * as listing from "./listing-check";
import { leadsOf, newGoodDeals, type Reviewed } from "./review";
import { notBacked } from "./run-view";
import { sinceLast } from "./since";
import { recommend } from "./workbook";

const NOW = new Date("2026-12-26T18:00:00Z");
const at = "2026-12-26T12:00:00Z";
const vinAt = (n: number) => {
  const v = `4T1BD1FK0GU${100_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const history = { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section" };
const car = (o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id: 1, searchId: 1, url: "https://dealer1.example.com/car", vin: vinAt(1), price: 12_000, prices: [{ p: 12_000, at }], cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }], typical: 12_800, research: null, dealerReport: null, source: "cars.com", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(), track: null, budget: 15_000,
    ...o,
    car: { vin: vinAt(1), year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", dealer: "Example Motors", history, ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const of = (r: Reviewed, ctx: DecideContext = {}) => decide(r, { now: NOW, deep: deepOk(r, NOW), ...ctx });

beforeEach(() => vi.restoreAllMocks());

it("control: with everything in place the car is a pick", () => expect(of(car())).toMatchObject({ outcome: "best", code: "best" }));

describe("unknown is never a pass", () => {
  it("no accident history", () => expect(of(car({ car: { history: { ...history, accidents: undefined } } }))).toMatchObject({ outcome: "checking", code: "history-missing" }));
  it("no title on record: the seller's word doesn't count", () => {
    const r = car({ car: { cleanTitle: true, history: { ...history, title: undefined } } });
    expect(of(r)).toMatchObject({ outcome: "checking", code: "title-missing", title: { state: "seller" } });
    expect(reviewCard({ r, decision: of(r) }).title).toBe("The seller says the title is clean; no record yet.");
  });
  it("a record's clean title is named with its source", () => expect(reviewCard({ r: car(), decision: of(car()) }).title).toBe("Clean title reported (AutoCheck, Dec 20, 2026)."));
});

describe("two independent origins: the offer, and a history source that names itself", () => {
  const tick = { status: null, quote: null, note: "", at: "2026-12-24T12:00:00Z", history: "clean" } as const;
  const report = { facts: { accidents: 0, title: "clean", provider: "Carfax", asOf: "2026-12-20" }, at: "2026-12-24T12:00:00Z", label: "your attached Carfax", vin: vinAt(1) } as const;
  const none = { history: undefined };
  it("his own tick alone isn't one, nor is a report that names no provider; NHTSA's VIN match isn't either", () => {
    const ticked = of(car({ track: tick, car: none }));
    expect(ticked).toMatchObject({ outcome: "checking", code: "one-source" });
    expect(ticked.action).toMatch(/^Paste the Carfax or AutoCheck/);
    expect(ticked.checks.find((c) => c.id === "accidents")!.status).toBe("missing");
    expect(of(car({ track: { ...tick, history: null, reports: [{ ...report, facts: { ...report.facts, provider: undefined } }] }, car: none } as never)).code).toBe("one-source");
  });
  it("the report itself is, attached to this VIN and no other", () => {
    expect(of(car({ track: { ...tick, reports: [report] }, car: none } as never)).outcome).toBe("best");
    expect(of(car({ track: { ...tick, reports: [{ ...report, vin: vinAt(2) }] }, car: none } as never)).code).toBe("one-source");
  });
  it("one provider on three sites is one origin, and a second one that disagrees is a conflict, not outvoted", () => {
    const twin = (id: number, h: object = {}) => car({ id, url: `https://site${id}.example.com/car`, car: { history: { ...history, ...h } } });
    expect(of(car(), { twins: [twin(2), twin(3)] }).accident).toMatchObject({ state: "none", providers: ["AutoCheck"] });
    expect(of(car(), { twins: [twin(2), twin(3), twin(4, { provider: "Carfax", accidents: 1 })] })).toMatchObject({ outcome: "review", code: "accident", accident: { state: "conflict" } });
  });
});

describe("a clean title counts for 30 days", () => {
  const titled = (asOf: string) => of(car({ car: { history: { ...history, title: undefined } }, track: { status: null, quote: null, note: "", at: asOf, reports: [{ facts: { title: "clean", provider: "Carfax", asOf }, at: asOf, label: "your attached Carfax", vin: vinAt(1) }] } } as never));
  it("then it's history: shown with its date, never a pick", () => {
    expect(titled("2026-11-27").outcome).toBe("best");
    const old = titled("2026-11-26");
    expect(old).toMatchObject({ outcome: "checking", code: "title-missing", title: { state: "stale" } });
    expect(old.title.text).toMatch(/Nov 26, 2026.*it's history, not proof of today's title/);
  });
  it("a branded one never expires", () => {
    const r = car({ track: { status: null, quote: null, note: "", at, reports: [{ facts: { title: "branded", provider: "Carfax", asOf: "2019-01-01" }, at, label: "x", vin: vinAt(1) }] } } as never);
    expect(of(r)).toMatchObject({ outcome: "excluded", code: "branded" });
  });
});

describe("the VIN is the ad's car", () => {
  it("an NHTSA conflict takes it out", () => {
    const r = car({ stop: true, flags: [{ level: "stop", text: "The VIN decodes to a different car (year 2014, NHTSA): it may be copied from another car" }] });
    expect(of(r)).toMatchObject({ outcome: "excluded", code: "stop" });
  });
  it("no match yet holds it", () => expect(of(car({ flags: [] })).code).toBe("vin-not-matched"));
});

describe("a price label alone never makes a deal", () => {
  const SINCE = "2026-12-26T06:00:00Z";
  const yes = (x: Reviewed) => of(x).outcome === "best";
  it("the PC's new deals, the Excel pick and what's new since the last look name only the board's picks", () => {
    const [good, lacking] = [car(), car({ id: 2, url: "https://dealer2.example.com/car", vin: vinAt(2), tier: "great", car: { vin: vinAt(2), history: undefined, cleanTitle: true } })];
    expect(newGoodDeals([good, good, lacking], SINCE, (x) => deepOk(x, NOW), NOW).map((d) => d.url)).toEqual([good.url]);
    expect(newGoodDeals([good], SINCE, undefined, NOW)).toEqual([]); // no deep check: praised nowhere, even mid-run
    expect(leadsOf([good, lacking], SINCE)).toHaveLength(2); // still opened first, and nothing on them says deal
    expect(JSON.stringify(leadsOf([good], SINCE))).not.toMatch(/phone/);
    const titled = car({ car: { cleanTitle: true } });
    expect(recommend([titled, lacking], yes).pick?.id).toBe(1);
    expect(recommend([titled, lacking]).pick).toBeNull();
    expect(sinceLast([good, lacking], SINCE, yes).freshDeals.map((x) => x.id)).toEqual([1]);
    expect(sinceLast([good, lacking], SINCE).freshDeals).toEqual([]);
  });
});

describe("the free check of the listing's own words is part of the decision, on every surface", () => {
  const wire = { adText: "2016 Toyota Camry Hybrid XLE $12,000 100,000 miles. Send the balance by wire transfer and we ship the car to you, no viewing." };
  it("a serious finding takes it out of the board and off the phone, whoever reviewed it", () => {
    const r = car({ car: wire });
    expect(of(r)).toMatchObject({ outcome: "excluded", code: "stop" });
    expect(of(r).reason).toMatch(/^The free listing check found: /);
    const items = (x: Reviewed) => [{ search: { id: 1, name: "s" }, reviewed: [x] }];
    expect(bestAcross(items(car()), 5, (x) => deepOk(x, NOW), { now: NOW })).toHaveLength(1);
    expect(bestAcross(items(r), 5, (x) => deepOk(x, NOW), { now: NOW })).toHaveLength(0);
    expect(notBacked([r.url], [r], (x) => deepOk(x, NOW)).get(r.url)).toMatch(/listing check found/);
  });
  it("an accident in the words counts against a summary that says none", () => {
    expect(of(car({ listing: { serious: [], accident: true } }))).toMatchObject({ outcome: "review", code: "accident", accident: { state: "conflict" } });
  });
  it("a check that couldn't run is not a pass", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(of(car({ listing: null }))).toMatchObject({ outcome: "checking", code: "listing-unchecked" });
    const broken = Object.defineProperty({ ...car().car }, "adText", { get() { throw new Error("unreadable"); }, enumerable: false });
    expect(listing.listingCheck({ url: "https://x.example.com/1", price: 1, car: broken })).toBeNull();
  });
});
