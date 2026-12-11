import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { cardToCar } from "@/lib/deal/collect";
import { matches, type SearchInput } from "@/lib/searches/match";
import { reviewFound } from "@/lib/searches/review";
import type { FoundListing } from "@/lib/searches/store";
import { alwaysHybrid, GENERATIONS, generationOf, generationText, noHybridThatYear } from "./generations";

const NOW = new Date("2026-12-10T12:00:00Z");

describe("the generation table", () => {
  it("covers every year from 2013 with no gaps or overlaps per model", () => {
    for (const [make, model] of [["Toyota", "Camry"], ["Honda", "Accord"]]) {
      for (let y = 2013; y <= 2027; y++) {
        const all = GENERATIONS.filter((g) => g.make === make && g.model === model && y >= g.from && (g.to == null || y <= g.to));
        expect(all.length, `${make} ${model} ${y}`).toBe(1);
      }
    }
  });
  it("puts each car in its own generation", () => {
    expect(generationOf("Toyota", "Camry", 2015)?.name).toBe("XV50");
    expect(generationOf("toyota", "camry", 2021)?.name).toBe("XV70");
    expect(generationOf("Toyota", "Camry", 2025)?.name).toBe("XV80");
    expect(generationOf("Honda", "Accord", 2017)?.name).toBe("9th generation");
    expect(generationOf("Honda", "Accord", 2018)?.name).toBe("10th generation");
    expect(generationOf("Honda", "Accord", 2024)?.name).toBe("11th generation");
    expect(generationOf("Toyota", "Corolla", 2020)).toBeNull();
    expect(generationOf("Toyota", "Camry", null)).toBeNull();
    expect(generationText(generationOf("Toyota", "Camry", 2019)!)).toBe("2018–2024 Camry Hybrid (XV70)");
    expect(generationText(generationOf("Toyota", "Camry", 2026)!)).toBe("2025 and newer Camry (XV80, all hybrid)");
  });
  it("knows the years with no hybrid and the years with only hybrids (FuelEconomy.gov)", () => {
    expect(noHybridThatYear("Honda", "Accord", 2016)).toBe(true);
    expect(noHybridThatYear("Honda", "Accord", 2013)).toBe(true);
    expect(noHybridThatYear("Honda", "Accord", 2017)).toBe(false);
    expect(noHybridThatYear("Toyota", "Camry", 2016)).toBe(false);
    expect(alwaysHybrid("Toyota", "Camry", 2025)).toBe(true);
    expect(alwaysHybrid("Toyota", "Camry", 2024)).toBe(false);
    expect(alwaysHybrid("Honda", "Accord", 2025)).toBe(false);
  });
});

const car = (o: Partial<MarketCar> = {}): MarketCar => ({
  id: "x", source: "you", vin: null, year: 2025, make: "Toyota", model: "Camry", trim: "LE", hybrid: null, price: 14_500, miles: 20_000,
  feesIncluded: null, color: null, dealer: null, city: "Edison", state: "NJ", lat: null, lng: null, url: "https://www.facebook.com/marketplace/item/9/", carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: null, seller: "private", ...o,
});
const search: SearchInput = { name: "s", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2026, maxPrice: 15_000, maxMiles: null, maxPerYear: 15_000, seller: "all", cleanTitle: false, zip: null };

describe("2025+ Camry is a hybrid whatever the ad says", () => {
  it("a hybrid search keeps a 2025 Camry whose ad doesn't say hybrid; a gas search drops it", () => {
    expect(matches(car(), search, NOW)).toBe(true);
    expect(matches(car({ hybrid: false }), search, NOW)).toBe(true);
    expect(matches(car(), { ...search, hybrid: false }, NOW)).toBe(false);
    // A 2024 without the word is still not a hybrid.
    expect(matches(car({ year: 2024 }), search, NOW)).toBe(false);
  });
  it("a collected 2025 Camry card is marked hybrid", () => {
    const c = cardToCar({ u: "https://www.facebook.com/marketplace/item/9/", t: "$14,500\n2025 Toyota Camry LE\nEdison, NJ\n20K miles" }, "facebook");
    expect(c?.hybrid).toBe(true);
  });
});

describe("a hybrid in a year that had none", () => {
  it("flags a '2016 Accord Hybrid' to check", () => {
    const accord = car({ make: "Honda", model: "Accord", year: 2016, hybrid: true, price: 12_000, miles: 80_000, url: "https://d.example.com/a" });
    const f: FoundListing = { id: 1, searchId: 1, url: accord.url!, source: "marketcheck", car: accord, price: accord.price, vin: null, prices: [{ p: accord.price, at: "2026-12-01T00:00:00Z" }], firstSeen: "2026-12-01T00:00:00Z", lastSeen: "2026-12-06T00:00:00Z", track: null };
    const r = reviewFound([f], { model: "Accord", hybrid: true }, { vins: {}, sightings: [], now: NOW });
    expect(r[0].flags.map((x) => x.text)).toEqual(expect.arrayContaining([expect.stringMatching(/Honda made no Accord Hybrid for 2016 \(FuelEconomy\.gov\)/)]));
  });
});

describe("deals ranked within each generation (Amogh 2026-12-10: find the top 1% per generation)", () => {
  it("each generation with 20+ cars gets its own Great; a cheap old car isn't ranked against newer ones", () => {
    const list: FoundListing[] = [];
    let i = 0;
    const add = (year: number, price: number, miles: number) => {
      const c = car({ year, price, miles, hybrid: true, url: `https://d.example.com/${++i}`, seller: "dealer", source: "marketcheck" });
      list.push({ id: i, searchId: 1, url: c.url!, source: "marketcheck", car: c, price, vin: null, prices: [{ p: price, at: "2026-12-01T00:00:00Z" }], firstSeen: "2026-12-01T00:00:00Z", lastSeen: "2026-12-06T00:00:00Z", track: null });
    };
    for (let k = 0; k < 24; k++) add(2015 + (k % 3), 11_000 + k * 120, 80_000 + (k % 5) * 4_000);
    for (let k = 0; k < 24; k++) add(2021 + (k % 3), 17_000 + k * 120, 30_000 + (k % 5) * 4_000);
    const r = reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW });
    const great = r.filter((x) => x.tier === "great").map((x) => generationOf(x.car.make, x.car.model, x.car.year)!.name).sort();
    expect(great).toEqual(["XV50", "XV70"]);
    // Judged against its own generation, no ordinary 2015-2017 price looks like a salvage one.
    expect(r.filter((x) => x.titleRisk).length).toBe(0);
  });
});
