/**
 * His miles-a-year limit against a report's own figure (2026-12-26): the filter's rate is the ad's miles over the model
 * year's age, and a Carfax he attached to a real 2013 Camry Hybrid said 15,999 a year where that gave about 14,700. The whole
 * way: the pasted report, the review, the decision. Made-up VINs.
 */
import { describe, expect, it } from "vitest";
import { carfaxText, REPORT_VIN } from "@/lib/evidence/fixtures/carfax-owner-rate";
import { readPaste } from "@/lib/evidence/paste";
import { vinCheckDigit } from "@/lib/vin";
import { boardGroups } from "./best";
import { decide } from "./eligibility";
import { deepOk } from "./fixtures/deep-ok";
import { nearMiss, oneLimitPreview, stickyAdverse, whyNot, type SavedSearch } from "./match";
import { reviewFound } from "./review";
import type { FoundListing } from "./store";

const NOW = new Date("2026-12-26T18:00:00Z");
const at = "2026-12-26T12:00:00Z";
const vin = (n: number) => {
  const v = `4T1BD1FK0DU${String(100_000 + n)}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const search = (maxPerYear: number | null) => ({ id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2017, maxPrice: 15_000, maxMiles: null, maxPerYear, seller: "all", cleanTitle: true, zip: null, active: true }) as unknown as SavedSearch;
const listing = (id: number, v: string, miles: number, price: number, o: { car?: object; track?: object } = {}) =>
  ({
    id, searchId: 1, url: `https://dealer${id}.example.com/car`, source: "cars.com", vin: v, price, prices: [{ p: price, at }], firstSeen: at, lastSeen: at, track: o.track ?? null,
    car: { id: String(id), source: "you", vin: v, year: 2013, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price, miles, feesIncluded: true, color: null, dealer: `Dealer ${id}`, city: null, state: "VA", lat: null, lng: null, url: `https://dealer${id}.example.com/car`, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: 5, seller: "dealer", ...o.car },
  }) as unknown as FoundListing;
const attached = (text = carfaxText()) => {
  const p = readPaste(text, { ownVin: REPORT_VIN, now: NOW });
  if (!p.ok) throw new Error(p.message);
  return { status: null, quote: null, note: "", at, reports: [p.report] };
};
/** Its row reviewed among 12 similar cars, then decided with a complete deep check. */
const run = (cap: number | null, o: { miles?: number; car?: object; track?: object | null; year?: number } = {}) => {
  const rows = [listing(99, REPORT_VIN, o.miles ?? 204_109, 6_900, { track: o.track === null ? undefined : o.track ?? attached(), car: o.car }), ...Array.from({ length: 12 }, (_, i) => listing(i, vin(i), 170_000 + i * 2_000, 7_200 + i * 60))];
  const vins = Object.fromEntries(rows.map((r) => [r.vin!, { valid: true, status: "decoded" as const, year: 2013, make: "TOYOTA", model: "Camry" }]));
  const reviewed = reviewFound(rows, search(cap), { vins, sightings: [], now: NOW });
  const r = reviewed.find((x) => x.vin === REPORT_VIN)!;
  return { r, reviewed, d: r && decide(r, { now: NOW, deep: deepOk(r, NOW) }) };
};

describe("the filter's own rate isn't rounded", () => {
  // 13.98 years on Dec 26, 2026: 210,385 miles is 15,049 a year, which rounds to 15,000.
  const c = (miles: number) => ({ ...listing(1, vin(1), miles, 7_000).car }) as never;
  it("15,049 a year is over a 15,000 limit, 14,990 isn't", () => {
    expect(whyNot(c(210_385), search(15_000), NOW)).toBe("perYear");
    expect(nearMiss(c(210_385), search(15_000), NOW)).toBe("perYear");
    expect(oneLimitPreview(c(210_385), search(15_000), NOW)).toMatchObject({ limit: "maxPerYear", to: 15_500 });
    expect(whyNot(c(209_500), search(15_000), NOW)).toBeNull();
  });
});

describe("the report's figure and the model year's on opposite sides of his limit", () => {
  it("asks him, naming both and the limit", () => {
    const { d } = run(15_000);
    expect(d).toMatchObject({ outcome: "review", code: "mileage-basis", reason: "CARFAX estimates 15,999 miles a year; by model year it's 14,596; your limit is 15,000" });
  });

  it("a limit both are under, everything else in place: a pick", () => {
    const { d } = run(16_000);
    expect(d.reason).toMatch(/No accidents reported by your attached Carfax as of Dec 26, 2026/);
    expect(d).toMatchObject({ outcome: "best", title: { state: "record" } });
  });

  it("a limit both are over: outside his search, both said", () => {
    const { d } = run(14_000);
    expect(d).toMatchObject({ outcome: "excluded", code: "outside-search" });
    expect(d.reason).toMatch(/15,999.*14,596.*14,000/);
  });

  it("no limit, no question", () => expect(run(null).d.outcome).toBe("best"));

  it("over by model year, under by the report: his to decide, and shown, not left out", () => {
    const { d, reviewed } = run(14_500, { track: attached(carfaxText({ perYear: "13,900" })) });
    expect(d).toMatchObject({ outcome: "review", code: "mileage-basis" });
    expect(boardGroups([{ search: { id: 1, name: "Camry" }, reviewed }], undefined, { now: NOW }).review.map((x) => x.r.vin)).toContain(REPORT_VIN);
    // The listing's own words saying so don't get it back in.
    const claim = run(14_500, { track: null, car: { history: { accidents: 0, milesPerYear: 13_900, provider: "Carfax", asOf: "2026-12-20", channel: "listing-text" } } });
    expect(claim.d).toMatchObject({ outcome: "excluded", code: "outside-search" });
  });

  it("another VIN's figure is never this car's", () => {
    const { d } = run(15_000, { track: null, car: { history: { accidents: 0, milesPerYear: 40_000, provider: "Carfax", asOf: "2026-12-20", channel: "history-section", vin: vin(50) } } });
    expect(d.code).not.toBe("mileage-basis");
  });
});

describe("the report's readings against the ad's miles", () => {
  it("9 miles more on a dated reading is no rollback", () => {
    const { d } = run(16_000);
    expect(d.checks.find((c) => c.id === "odometer")?.status).toBe("ok");
  });
  it("65,000 more is a doubt to settle", () => {
    const { d } = run(16_000, { miles: 140_000 });
    expect(d).toMatchObject({ outcome: "review", code: "odometer", reason: "CARFAX shows 204,118 miles on Dec 17, 2026, more than the ad's 140,000" });
  });
  it("an odometer brand is a doubt and a total loss takes it out, whatever else is clean", () => {
    expect(run(16_000, { track: attached(carfaxText({ odometerBrands: "Problem Reported" })) }).d).toMatchObject({ outcome: "review", code: "odometer" });
    expect(run(16_000, { track: attached(carfaxText({ totalLoss: "Total loss reported to CARFAX." })) }).d).toMatchObject({ outcome: "excluded", code: "stop" });
    expect(run(16_000, { track: attached(carfaxText({ damageBrands: "Problem Reported" })) }).d).toMatchObject({ outcome: "excluded", code: "branded" });
  });
  it("very high miles are said as miles, never as taxi, fleet or rideshare", () => {
    const { d } = run(null, { track: attached(carfaxText({ perYear: "38,000" })) });
    expect(d.use).toEqual({ labels: ["personal"], conflict: false, taxiFrom: null });
    expect([...d.concerns, ...d.checks.map((c) => c.text)].join(" ")).not.toMatch(/taxi|fleet|rideshare|rental/i);
  });
  it("a later read without them keeps an odometer record and the report's rate", () => {
    const base = listing(1, vin(1), 100_000, 7_000).car;
    const kept = stickyAdverse({ ...base, history: { accidents: 0, asOf: "2026-12-20" } }, { ...base, history: { odometerProblem: true, totalLoss: true, milesPerYear: 15_999, asOf: "2026-12-01" } });
    expect(kept.history).toMatchObject({ odometerProblem: true, totalLoss: true, milesPerYear: 15_999 });
  });
});
