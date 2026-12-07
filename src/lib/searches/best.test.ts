import { describe, expect, it } from "vitest";
import { bestAcross } from "./best";
import type { Reviewed } from "./review";

const car = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, url: `https://d${id}.example.com`, vin: `VIN${id}`, price: 15_000, cost: 15_000, below: 1_000, perYear: 12_000, stop: false, titleRisk: false, maybeSold: false, tier: "good", flags: [], research: null, track: null, dealerReport: null, source: "dealer",
    ...o,
    car: { vin: `VIN${id}`, cleanTitle: null, accident: null, miss: undefined, ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const at = "2026-12-07T12:00:00Z";
const searched = { research: { verdict: "none" as const, headline: "x", at, seen: 4 } };

describe("best for you right now, across searches", () => {
  it("clean title on record first, then the most free checks done; never serious, flagged, outside or unchecked cars", () => {
    const camry = { search: { id: 1, name: "Camry" }, reviewed: [
      car(1, { ...searched }),
      car(2, { car: { cleanTitle: true }, source: "dealer" }),
      car(3, { stop: true, ...searched }),
      car(4, { titleRisk: true, ...searched }),
      car(5, {}), // nothing checked yet
    ] };
    const accord = { search: { id: 2, name: "Accord" }, reviewed: [
      car(6, { ...searched, flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }] }),
      car(7, { ...searched, car: { miss: "perYear" } }),
      car(8, { ...searched, tier: "overpay" }),
    ] };
    const best = bestAcross([camry, accord]);
    expect(best.map((b) => b.r.id)).toEqual([2, 6, 1]);
    expect(best[0]).toMatchObject({ verified: true, search: { name: "Camry" } });
    expect(best[1].done).toHaveLength(2); // web search + NHTSA match: closer than car 1
  });

  it("among equals, fewer miles a year first", () => {
    const best = bestAcross([{ search: { id: 1, name: "s" }, reviewed: [car(1, { ...searched, perYear: 22_000 }), car(2, { ...searched, perYear: 9_000 }), car(3, { ...searched, perYear: 17_000 })] }]);
    expect(best.map((b) => b.r.id)).toEqual([2, 3, 1]);
  });
});

describe("best for you: both models side by side", () => {
  it("takes at most 3 from one search when there are several", () => {
    const many = { search: { id: 1, name: "Camry" }, reviewed: [1, 2, 3, 4, 5].map((i) => car(i, { car: { cleanTitle: true } })) };
    const accord = { search: { id: 2, name: "Accord" }, reviewed: [car(9, { ...searched })] };
    const best = bestAcross([many, accord]);
    expect(best.filter((b) => b.search.name === "Camry")).toHaveLength(3);
    expect(best.some((b) => b.search.name === "Accord")).toBe(true);
  });
});
