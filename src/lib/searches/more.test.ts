import { describe, expect, it } from "vitest";
import { moreFor } from "./more";
import { bestAcross } from "./best";
import type { Reviewed } from "./review";

const car = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, url: `https://d${id}.example.com`, vin: `VIN${id}`, price: 15_500, cost: 15_500, below: 500, perYear: 14_000, stop: false, titleRisk: false, maybeSold: false, tier: "good", flags: [], research: null, track: null, dealerReport: null, source: "dealer",
    ...o,
    car: { vin: `VIN${id}`, cleanTitle: null, accident: null, miss: undefined, miles: 80_000, ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const searched = { research: { verdict: "none" as const, headline: "x", at: "2026-12-07T12:00:00Z", seen: 3 } };

describe("what a little more buys you", () => {
  it("groups the good cars just outside the search by how far out, with the reach and the best one", () => {
    const groups = moreFor([
      car(1, { price: 16_200, car: { miss: "price" }, ...searched }),
      car(2, { price: 16_400, car: { miss: "price", cleanTitle: true } }),
      car(3, { price: 16_000, car: { miss: "price" }, stop: true }), // serious: never offered
      car(4, { price: 16_100, car: { miss: "price", vin: null }, vin: null }), // no VIN: never offered
      car(5, { perYear: 17_500, car: { miss: "perYear" }, ...searched }),
      car(6, {}), // inside the search
    ]);
    expect(groups.map((g) => g.miss)).toEqual(["price", "perYear"]);
    const price = groups[0];
    expect(price.cars.map((c) => c.id)).toEqual([2, 1]); // the clean title on record first
    expect(price).toMatchObject({ verified: 1, reach: 16_400 });
    expect(groups[1]).toMatchObject({ reach: 17_500, verified: 0 });
  });

  it("Best for you never lists a car without a VIN", () => {
    const best = bestAcross([{ search: { id: 1, name: "s" }, reviewed: [car(1, { vin: null, car: { vin: null, cleanTitle: true } }), car(2, { car: { cleanTitle: true } })] }]);
    expect(best.map((b) => b.r.id)).toEqual([2]);
  });
});
