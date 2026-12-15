import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { cardsToAdd, type AdoptSearch } from "./adopt";

const NOW = new Date("2026-12-15T12:00:00Z");
const car = (o: Partial<MarketCar> = {}): MarketCar => ({
  id: "x", source: "you", vin: null, year: 2022, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: 14_500, miles: 40_000,
  feesIncluded: null, color: null, dealer: null, city: null, state: null, lat: null, lng: null, url: null, carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: null, seller: "dealer", ...o,
});
const base = { make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2024, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all" as const, cleanTitle: false, zip: null };
const camry: AdoptSearch = { ...base, id: 1, name: "Camry Hybrid", active: true };
const accord: AdoptSearch = { ...base, id: 2, name: "Accord Hybrid", make: "Honda", model: "Accord", active: true };
const tc = (n: number) => `https://www.truecar.com/used-cars-for-sale/listing/4T1F31AK${n}/`;

describe("cards Lens adds to Auto search", () => {
  it("adds a new card that fits into the search it fits, with its own address and source", () => {
    const out = cardsToAdd([{ u: tc(1), car: car() }, { u: tc(2), car: car({ make: "Honda", model: "Accord" }) }], [camry, accord], new Set(), 40, NOW);
    expect(out.get(1)?.map((r) => r.url)).toEqual([tc(1)]);
    expect(out.get(1)?.[0].source).toBe("truecar.com");
    expect(out.get(1)?.[0].car.url).toBe(tc(1));
    expect(out.get(2)?.map((r) => r.url)).toEqual([tc(2)]);
  });
  it("leaves alone what doesn't fit, what he already has or passed, a paused search, and repeats", () => {
    const cards = [
      { u: tc(1), car: car({ price: 21_000 }) },
      { u: tc(2), car: car({ hybrid: false }) },
      { u: tc(3), car: car() },
      { u: tc(4), car: car() },
      { u: tc(4), car: car() },
    ];
    const out = cardsToAdd(cards, [camry], new Set([tc(3)]), 40, NOW);
    expect(out.get(1)?.map((r) => r.url)).toEqual([tc(4)]);
    expect(cardsToAdd([{ u: tc(5), car: car() }], [{ ...camry, active: false }], new Set(), 40, NOW).size).toBe(0);
  });
  it("adds at most max a page", () => {
    const cards = Array.from({ length: 10 }, (_, i) => ({ u: tc(i), car: car() }));
    expect(cardsToAdd(cards, [camry], new Set(), 3, NOW).get(1)).toHaveLength(3);
  });
});
