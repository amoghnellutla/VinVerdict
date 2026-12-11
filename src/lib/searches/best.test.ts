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

  it("cars with a clean title on record are ordered by the car, not by which free checks happened to run first", () => {
    const clean = { cleanTitle: true };
    const best = bestAcross([{ search: { id: 1, name: "s" }, reviewed: [
      car(1, { ...searched, car: clean, below: -165, tier: "fair", flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }] }),
      car(2, { car: clean, below: 1_486 }),
      car(3, { ...searched, car: clean, below: 205 }),
      // Without a clean title on record: the most checks done still comes first.
      car(4, { below: 3_000 }),
      car(5, { ...searched, below: 100 }),
    ] }], 5);
    expect(best.map((b) => b.r.id)).toEqual([2, 3, 1, 5]);
    expect(best[0].done).toHaveLength(0);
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

describe("best so far and the deep check (Amogh 2026-12-11)", () => {
  const deep = (decision: "skip" | "closer-look" | "strong") => ({ key: "k", decision, headline: "h", reasons: [] }) as never;
  it("a car the deep check said to skip is off the board and listed apart; a deep-checked one rises", async () => {
    const { ruledOut } = await import("./best");
    const items = [{ search: { id: 1, name: "Camry" }, reviewed: [car(1, { car: { cleanTitle: true } }), car(2, { car: { cleanTitle: true } }), car(3, { car: { cleanTitle: true }, below: 3_000 })] }];
    const answers: Record<number, unknown> = { 3: deep("skip"), 2: deep("closer-look") };
    const deepOf = (r: Reviewed) => answers[r.id] as never;
    const best = bestAcross(items, 8, deepOf);
    expect(best.map((b) => b.r.id)).toEqual([2, 1]);
    expect(best[0].deep?.decision).toBe("closer-look");
    expect(ruledOut(items, deepOf).map((x) => x.r.id)).toEqual([3]);
  });
});

describe("one car once on the board", () => {
  it("the same VIN found by two searches shows once", () => {
    const a = { search: { id: 1, name: "A" }, reviewed: [car(1, { car: { cleanTitle: true } })] };
    const b = { search: { id: 2, name: "B" }, reviewed: [car(2, { vin: "VIN1", car: { cleanTitle: true, vin: "VIN1" } })] };
    expect(bestAcross([a, b], 8).length).toBe(1);
  });
});

describe("worth asking the seller about (no VIN yet)", () => {
  it("the best-priced cars that only lack a VIN, from every search, each once, biggest saving first; never bait, sold or passed", async () => {
    const { askFirst } = await import("./best");
    const noVin = (id: number, o: Partial<Omit<Reviewed, "car">> = {}) => car(id, { vin: null, car: { vin: null }, source: "facebook", alsoOn: [], ...o } as never);
    const items = [
      { search: { id: 1, name: "Camry" }, reviewed: [
        noVin(1, { below: 1_500 }),
        noVin(2, { below: 4_000, tier: null, titleRisk: true }), // far under: ask for the title first
        noVin(3, { below: 2_000, stop: true }), // too cheap to trust
        noVin(4, { below: 2_500, maybeSold: true }),
        noVin(5, { below: 900, tier: "fair" }),
        noVin(6, { below: 3_000, track: { status: "passed" } as never }),
        car(7, { below: 5_000 }), // has a VIN: the board's
      ] },
      { search: { id: 2, name: "Camry 2021+" }, reviewed: [noVin(8, { below: 2_200, alsoOn: [{ source: "Craigslist", url: "https://d1.example.com", price: 15_000 }] as never }), noVin(9, { below: 1_800 })] },
    ];
    expect(askFirst(items).map((x) => x.r.id)).toEqual([2, 8, 9]);
    expect(askFirst(items, 1).map((x) => x.r.id)).toEqual([2]);
  });
});
