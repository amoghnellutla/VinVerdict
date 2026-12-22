import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { cardToCar } from "@/lib/deal/collect";
import { matches, type SearchInput } from "@/lib/searches/match";
import { reviewFound } from "@/lib/searches/review";
import type { GenPrice } from "@/lib/searches/generation-price";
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

describe("a generation with few cars in a search never borrows the others' prices (live audit 2026-12-11)", () => {
  // 24 2015-2017 cars around $11-14k, and one 2023 Accord-like newer car at $11,858: its real generation asks ~$24k.
  const build = () => {
    const list: FoundListing[] = [];
    let i = 0;
    const add = (year: number, price: number, miles: number) => {
      const c = car({ year, price, miles, hybrid: true, url: `https://d.example.com/${++i}`, seller: "dealer", source: "marketcheck" });
      list.push({ id: i, searchId: 1, url: c.url!, source: "marketcheck", car: c, price, vin: null, prices: [{ p: price, at: "2026-12-01T00:00:00Z" }], firstSeen: "2026-12-01T00:00:00Z", lastSeen: "2026-12-06T00:00:00Z", track: null });
    };
    for (let k = 0; k < 24; k++) add(2015 + (k % 3), 11_000 + k * 120, 80_000 + (k % 5) * 4_000);
    add(2023, 11_858, 75_000);
    return list;
  };
  const newer = (r: ReturnType<typeof reviewFound>) => r.find((x) => x.car.year === 2023)!;

  it("with no market figure for its generation it has no typical price and no deal label: said, not guessed", () => {
    const r = reviewFound(build(), { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW });
    expect(newer(r).typical).toBeNull();
    expect(newer(r).tier).toBeNull();
    // The older generation is still ranked among its own 24.
    expect(r.filter((x) => x.car.year! < 2018 && x.tier).length).toBe(24);
  });

  it("uses its own generation's market price: well under the cheapest quarter is too cheap to trust only on 20+ listings", () => {
    const sure = { gen: { make: "Toyota", model: "Camry", name: "XV70", from: 2018, to: 2024 }, low: 22_000, mid: 24_000, high: 26_000, n: 34, miles: null, assumption: false } as unknown as GenPrice;
    const r = reviewFound(build(), { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: (c) => (c.year === 2023 ? sure : null) });
    expect(newer(r).typical).toBe(24_000);
    expect(newer(r).flags.map((f) => f.text)).toEqual(expect.arrayContaining([expect.stringMatching(/too cheap to trust/)]));
    // On a thin market sample (under 20 listings) it's never called bait, but priced half its generation's middle with
    // no clean title on record it gets no deal label: check the title first.
    const thin = { ...sure, n: 9, assumption: true } as GenPrice;
    const r2 = reviewFound(build(), { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: (c) => (c.year === 2023 ? thin : null) });
    expect(newer(r2).stop).toBe(false);
    expect(newer(r2).titleRisk).toBe(true);
    expect(newer(r2).tier).toBeNull();
    // A little under the cheapest quarter is Good.
    const near = { ...thin, low: 12_000, mid: 13_000, high: 14_000 } as GenPrice;
    const r3 = reviewFound(build(), { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: (c) => (c.year === 2023 ? near : null) });
    expect(newer(r3).tier).toBe("good");
  });

  it("a car whose miles aren't known gets no deal label from its generation's prices (audit 2026-12-22_1405)", () => {
    // A 2014 Camry XLE Hybrid at $8,149 was a "Good deal": the dealer feed had no miles, so it was placed among its
    // generation's asking prices at every mileage. Its own page says 183k miles. Unknown miles: ask, never a deal label.
    const near = { gen: { make: "Toyota", model: "Camry", name: "XV70", from: 2018, to: 2024 }, low: 12_000, mid: 13_000, high: 14_000, n: 9, miles: null, assumption: true } as unknown as GenPrice;
    const list = build();
    const c = list.find((f) => f.car.year === 2023)!;
    c.car = { ...c.car, miles: null };
    const r = newer(reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: (x) => (x.year === 2023 ? near : null) }));
    expect(r.tier).toBeNull();
    expect(r.flags.map((f) => f.text)).toContain("Miles not shown: ask, or open the listing");
  });

  it("'too cheap to trust' needs the market table to agree when it has 20+ of the generation at similar miles", () => {
    // 24 2015-2017 cars whose prices fall with miles, and one at $7,400.
    const list = build().filter((f) => f.car.year !== 2023);
    list.forEach((f, k) => {
      const miles = 60_000 + k * 3_000;
      const price = k === 0 ? 7_400 : 14_000 - k * 110 + (k % 3) * 150;
      Object.assign(f, { price, car: { ...f.car, miles, price } });
    });
    const low = list[0];
    const cheap = (r: ReturnType<typeof reviewFound>) => r.find((x) => x.url === low.url)!.flags.some((f) => /too cheap to trust/.test(f.text));
    expect(cheap(reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW }))).toBe(true);
    const xv50 = (mid: number, n: number) => ({ gen: { make: "Toyota", model: "Camry", name: "XV50", from: 2012, to: 2017 }, low: mid - 1_000, mid, high: mid + 1_000, n, miles: null, assumption: n < 20 }) as unknown as GenPrice;
    // The market says such cars ask about $9,500: $7,400 is cheap, not bait.
    expect(cheap(reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: () => xv50(9_500, 30) }))).toBe(false);
    // On fewer than 20 listings the market figure doesn't overrule; nor when it agrees the price is far under.
    expect(cheap(reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: () => xv50(9_500, 9) }))).toBe(true);
    expect(cheap(reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: () => xv50(12_500, 30) }))).toBe(true);
  });

  it("placed by its price plus its dealer fee against the generation's price plus fee, never its bare price against them", () => {
    const g = { gen: { make: "Toyota", model: "Camry", name: "XV70", from: 2018, to: 2024 }, low: 12_000, mid: 13_000, high: 14_000, n: 30, miles: null, assumption: false, withFee: { low: 12_500, mid: 13_500, high: 14_500, n: 30 } } as unknown as GenPrice;
    const list = build();
    const c = list.find((f) => f.car.year === 2023)!;
    c.car = { ...c.car, fee: { amount: 1_500, source: "ad" } };
    const r = newer(reviewFound(list, { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: (x) => (x.year === 2023 ? g : null) }));
    // $11,858 + $1,500 = $13,358, inside $12,500-$14,500 with the fees: Fair (its bare $11,858 is under the asking quarter).
    expect(r.cost).toBe(13_358);
    expect(r.tier).toBe("fair");
    expect(r.typical).toBe(13_500);
    expect(r.below).toBe(142);
  });

  it("placed in its generation's quarters, never Great (the table gives quarters, not the top 1%)", () => {
    const g = { gen: { make: "Toyota", model: "Camry", name: "XV70", from: 2018, to: 2024 }, low: 11_000, mid: 12_000, high: 13_000, n: 40, miles: null, assumption: false } as unknown as GenPrice;
    const r = reviewFound(build(), { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, gen: (c) => (c.year === 2023 ? g : null) });
    expect(newer(r).tier).toBe("fair");
    expect(newer(r).typical).toBe(12_000);
  });
});
