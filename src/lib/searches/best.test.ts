import { describe, expect, it } from "vitest";
import { bestAcross, boardGroups } from "./best";
import { allDeep, deepOk, withReport } from "./fixtures/deep-ok";
import type { Reviewed } from "./review";

/** A 17-character test VIN (the right shape; not a real car's). */
const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
const bare = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, url: `https://d${id}.example.com`, vin: V(id), price: 15_000, cost: 15_000, below: 1_000, perYear: 12_000, stop: false, titleRisk: false, maybeSold: false, tier: "good", flags: [], research: null, track: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: "2026-12-07T12:00:00Z", firstSeen: "2026-12-07T12:00:00Z",
    ...o,
    car: { vin: V(id), cleanTitle: null, accident: null, miss: undefined, ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const car = (...a: Parameters<typeof bare>) => withReport(bare(...a));
const at = "2026-12-07T12:00:00Z";
const searched = { research: { verdict: "none" as const, headline: "x", at, seen: 4 } };
const VIN_OK = { level: "good" as const, text: "The VIN matches the ad (NHTSA)" };
/**
 * Everything a pick needs since the Best so far fix (2026-12-24, lib/searches/eligibility): a VIN NHTSA matched, miles,
 * a typical price, the fee basis, and his own history check (a clean title and no accidents, from an independent source).
 */
const ready = (o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}) => ({
  flags: [VIN_OK], typical: 16_000, checkedAt: at, lastSeen: at, firstSeen: at,
  track: { status: null, quote: null, note: "", at, history: "clean" },
  ...o,
  car: { miles: 90_000, feesIncluded: true, ...(o.car ?? {}) },
}) as Partial<Omit<Reviewed, "car">> & { car?: object };

describe("best for you right now, across searches", () => {
  it("only cars with every check a pick needs; never serious, flagged, outside or unchecked cars", () => {
    const camry = { search: { id: 1, name: "Camry" }, reviewed: [
      car(1, { ...searched }),
      // A clean title through the dealer feed, the accident history unknown: no longer a pick (Dec 24 Best so far fix).
      car(2, { car: { cleanTitle: true }, source: "dealer" }),
      car(3, { ...ready(), stop: true, ...searched }),
      car(4, { ...ready(), titleRisk: true, ...searched }),
      car(5, {}), // nothing checked yet
      car(10, ready()),
    ] };
    const accord = { search: { id: 2, name: "Accord" }, reviewed: [
      car(6, { ...searched, flags: [VIN_OK] }),
      car(7, { ...ready(), ...searched, car: { miss: "perYear" } }),
      car(8, { ...ready(), ...searched, tier: "overpay" }),
    ] };
    const best = bestAcross([camry, accord], undefined, allDeep(at));
    expect(best.map((b) => b.r.id)).toEqual([10]);
    expect(best[0]).toMatchObject({ verified: true, search: { name: "Camry" }, decision: { outcome: "best" } });
    // The rest that could still become picks are "most promising to investigate", never picks: the closest first
    // (car 2's title is on record, car 6's VIN is matched), never a serious, flagged, outside or overpriced car.
    const g = boardGroups([camry, accord], allDeep(at));
    expect(g.checking.map((x) => x.r.id)).toEqual([2, 6, 1, 5]);
    expect(g.counts.best).toBe(1);
  });

  it("picks are ordered by the car, not by which free checks happened to run first", () => {
    const best = bestAcross([{ search: { id: 1, name: "s" }, reviewed: [
      car(1, { ...ready(), ...searched, below: -165, tier: "fair" }),
      car(2, { ...ready(), below: 1_486 }),
      car(3, { ...ready(), ...searched, below: 205 }),
      // Not picks: they go to "most promising to investigate", the closer to verified first (car 5's VIN is matched).
      car(4, { below: 3_000 }),
      car(5, { ...searched, below: 100, flags: [VIN_OK] }),
    ] }], 5, allDeep(at));
    expect(best.map((b) => b.r.id)).toEqual([2, 3, 1]);
    expect(best[0].done).toHaveLength(2);
    expect(boardGroups([{ search: { id: 1, name: "s" }, reviewed: [car(4, { below: 3_000 }), car(5, { ...searched, below: 100, flags: [VIN_OK] })] }]).checking.map((x) => x.r.id)).toEqual([5, 4]);
  });

  it("among equals, fewer miles a year first", () => {
    const best = bestAcross([{ search: { id: 1, name: "s" }, reviewed: [car(1, { ...ready(), perYear: 22_000 }), car(2, { ...ready(), perYear: 9_000 }), car(3, { ...ready(), perYear: 17_000 })] }], undefined, allDeep(at));
    expect(best.map((b) => b.r.id)).toEqual([2, 3, 1]);
  });
});

describe("best for you: both models side by side", () => {
  it("takes at most 3 from one search when there are several", () => {
    const many = { search: { id: 1, name: "Camry" }, reviewed: [1, 2, 3, 4, 5].map((i) => car(i, ready())) };
    const accord = { search: { id: 2, name: "Accord" }, reviewed: [car(9, ready())] };
    const best = bestAcross([many, accord], undefined, allDeep(at));
    expect(best.filter((b) => b.search.name === "Camry")).toHaveLength(3);
    expect(best.some((b) => b.search.name === "Accord")).toBe(true);
  });
});

describe("best so far and the deep check (Amogh 2026-12-11)", () => {
  it("a car the deep check said to skip is off the board and listed apart; one it calls strong rises", async () => {
    const { ruledOut } = await import("./best");
    const items = [{ search: { id: 1, name: "Camry" }, reviewed: [car(1, ready()), car(2, ready()), car(3, { ...ready(), below: 3_000 })] }];
    const says: Record<number, "skip" | "strong" | "closer-look"> = { 1: "closer-look", 2: "strong", 3: "skip" };
    const deepOf = (r: Reviewed) => deepOk(r, at, { decision: says[r.id] });
    const best = bestAcross(items, 8, deepOf);
    expect(best.map((b) => b.r.id)).toEqual([2, 1]);
    expect(best[0].deep?.decision).toBe("strong");
    expect(ruledOut(items, deepOf).map((x) => x.r.id)).toEqual([3]);
  });
});

describe("one car once on the board", () => {
  it("the same VIN found by two searches shows once", () => {
    const a = { search: { id: 1, name: "A" }, reviewed: [car(1, ready())] };
    const b = { search: { id: 2, name: "B" }, reviewed: [car(2, { ...ready(), vin: V(1), car: { vin: V(1) } })] };
    expect(bestAcross([a, b], 8, allDeep(at)).length).toBe(1);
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
