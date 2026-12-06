import { describe, expect, it } from "vitest";
import type { MarketCar } from "./market";
import { nationalRank, parseStats, priceAt, shareBelow } from "./national";

// MarketCheck's real answer (Dec 2026): 2022–2024 Camry Hybrids, 79,552–129,552 miles, sold nationwide in 90 days.
const SOLD = {
  num_found: 2471,
  stats: { price: { min: 10700, max: 37213, count: 2293, missing: 178, mean: 21620.27, median: 21400.97, percentiles: { "5.0": 17127.2, "25.0": 19645.49, "50.0": 21400.97, "75.0": 23373.17, "90.0": 25393.04, "95.0": 26882.17, "99.0": 29927.38 } } },
};

const car = (i: number, price: number, fee: number | null = null): MarketCar => ({
  id: `n${i}`, source: "marketcheck", vin: null, year: 2023, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles: 100_000,
  feesIncluded: null, color: null, dealer: "D", city: null, state: "PA", lat: null, lng: null, url: `https://d${i}.example.com/`, carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: 30, seller: "dealer", fee: fee == null ? { amount: null, source: "unknown" } : { amount: fee, source: "dealer" },
});

describe("the national picture: every similar car in the US", () => {
  it("reads MarketCheck's price stats and its percentiles", () => {
    const s = parseStats(SOLD)!;
    expect(s).toMatchObject({ n: 2293, min: 10700, max: 37213 });
    expect(priceAt(s, 25)).toBeCloseTo(19645.49, 1);
    expect(priceAt(s, 10)).toBeGreaterThan(17127);
    expect(priceAt(s, 10)).toBeLessThan(19645);
    expect(shareBelow(s, 21400.97)).toBeCloseTo(0.5, 3);
    expect(shareBelow(s, 9000)).toBe(0);
    expect(shareBelow(s, 40000)).toBe(1);
    expect(parseStats({ num_found: 3 })).toBeNull();
  });

  it("counts the cheap end exactly, car by car, with each dealer's fee", () => {
    const stats = { n: 300, min: 17_000, max: 30_000, median: 22_000, pct: [[5, 18_000], [25, 20_000], [75, 24_000]] as [number, number][] };
    const cheapest = [car(1, 17_000, 900), car(2, 17_500), car(3, 18_000, 0), car(4, 18_400), car(5, 19_000)];
    // $17,800 + $799 = $18,599: cheaper are 17,900 (17,000 + 900), 17,500 (fee unknown), 18,000 and 18,400.
    const r = nationalRank({ price: 17_800, fee: 799 }, stats, cheapest)!;
    expect(r.exact).toBe(true);
    expect(r.cheaper).toBe(4);
    expect(r.tier).toBe("good");
    expect(r.offers.opening).toBe(17_500);
    expect(r.offers.walkAway).toBeLessThanOrEqual(18_599);
  });

  it("above the cheapest fetched cars, reads the position off the national percentiles", () => {
    const stats = { n: 300, min: 17_000, max: 30_000, median: 22_000, pct: [[5, 18_000], [25, 20_000], [75, 24_000]] as [number, number][] };
    const r = nationalRank({ price: 23_000, fee: 0 }, stats, [car(1, 17_000), car(2, 17_500)])!;
    expect(r.exact).toBe(false);
    expect(r.share).toBeCloseTo(0.625, 2);
    expect(r.tier).toBe("fair");
    expect(r.offers.target).toBeLessThanOrEqual(r.offers.walkAway);
  });

  it("top 1% of the whole country is Great; a bait price is Too cheap to trust", () => {
    const stats = { n: 1_000, min: 15_000, max: 30_000, median: 22_000, pct: [[5, 18_000], [25, 20_000], [75, 24_000]] as [number, number][] };
    expect(nationalRank({ price: 15_500, fee: 0 }, stats, [car(1, 15_000), car(2, 16_000), car(3, 16_500)])!.tier).toBe("great");
    expect(nationalRank({ price: 9_000, fee: 0 }, stats, [car(1, 15_000)])!.tier).toBe("suspect");
    // Fewer than 20 in the whole country: never a top-1% call.
    expect(nationalRank({ price: 15_500, fee: 0 }, { ...stats, n: 12 }, [car(1, 16_000)])!.tier).toBe("good");
  });
});
