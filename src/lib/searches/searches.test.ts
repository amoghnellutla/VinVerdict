import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { matches, readSearchForm, sourceOf, toRow, type SearchInput } from "./match";
import { reviewFound } from "./review";
import type { FoundListing } from "./store";

const NOW = new Date("2026-12-06T12:00:00Z");
const form = (o: Record<string, string>) => (k: string) => o[k] ?? null;

describe("saved search form", () => {
  it("reads Amogh's example: Camry Hybrid 2020–2024 up to $15k, 15,000 miles a year", () => {
    const r = readSearchForm(form({ make: "Toyota", model: "Camry Hybrid", minYear: "2020", maxYear: "2024", maxPrice: "$15,000", maxPerYear: "15000" }), NOW);
    expect(r).toEqual({ ok: true, value: expect.objectContaining({ make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2024, maxPrice: 15_000, maxPerYear: 15_000, seller: "all", name: "Toyota Camry Hybrid 2020–2024" }) });
  });
  it("refuses what it can't search", () => {
    expect(readSearchForm(form({ make: "T", model: "Camry" }), NOW).ok).toBe(false);
    expect(readSearchForm(form({ make: "Toyota", model: "<script>" }), NOW).ok).toBe(false);
    expect(readSearchForm(form({ make: "Toyota", model: "Camry", minYear: "2024", maxYear: "2020" }), NOW).ok).toBe(false);
    expect(readSearchForm(form({ make: "Toyota", model: "Camry", zip: "1234" }), NOW).ok).toBe(false);
  });
});

const car = (o: Partial<MarketCar> = {}): MarketCar => ({
  id: "x", source: "marketcheck", vin: null, year: 2022, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: 14_500, miles: 40_000,
  feesIncluded: null, color: null, dealer: "D", city: "Edison", state: "NJ", lat: null, lng: null, url: "https://d.example.com/1", carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: 20, seller: "dealer", ...o,
});
const search: SearchInput = { name: "s", make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2024, maxPrice: 15_000, maxMiles: null, maxPerYear: 15_000, seller: "all", cleanTitle: false, zip: null };

describe("does a found car fit the search?", () => {
  it("keeps a fit, drops what's outside the limits", () => {
    expect(matches(car(), search, NOW)).toBe(true);
    expect(matches(car({ price: 15_500 }), search, NOW)).toBe(false);
    expect(matches(car({ year: 2019 }), search, NOW)).toBe(false);
    expect(matches(car({ hybrid: null }), search, NOW)).toBe(false);
    expect(matches(car({ model: "Corolla" }), search, NOW)).toBe(false);
    expect(matches(car({ miles: 90_000 }), search, NOW)).toBe(false); // about 18,300 a year on a 2022
    expect(matches(car({ accident: "reported" }), search, NOW)).toBe(false);
    // A Facebook card without miles is kept: its page is read for them.
    expect(matches(car({ miles: null }), search, NOW)).toBe(true);
    expect(matches(car({ model: "Camry Hybrid" }), search, NOW)).toBe(true);
  });
  it("stores only http(s) links and names the source", () => {
    expect(toRow(car({ url: "javascript:alert(1)" }), "x")).toBeNull();
    expect(sourceOf("https://www.facebook.com/marketplace/item/1/")).toBe("facebook");
    expect(sourceOf("https://newjersey.craigslist.org/cto/d/x/1.html")).toBe("craigslist");
  });
});

const found = (i: number, o: Partial<MarketCar> = {}, extra: Partial<FoundListing> = {}): FoundListing => {
  const c = car({ id: `f${i}`, url: `https://d${i}.example.com/car`, price: 14_000 + i * 100, miles: 30_000 + i * 2_000, ...o });
  return { id: i, searchId: 1, url: c.url!, source: "marketcheck", car: c, price: c.price, vin: c.vin, prices: [{ p: c.price, at: "2026-12-01T00:00:00Z" }], firstSeen: "2026-12-01T00:00:00Z", lastSeen: "2026-12-06T00:00:00Z", ...extra };
};

describe("genuine? and best value first", () => {
  it("flags a bad VIN, a VIN for another car, scam words, and a bait price; puts them last", () => {
    const list = [
      ...Array.from({ length: 10 }, (_, i) => found(i)),
      found(20, { vin: "4T1C31AK8RU067425" }),
      found(21, { vin: "1HGCV1F30LA000001", year: 2022 }),
      found(22, { adText: "2022 Toyota Camry Hybrid LE $9,000. I'm deployed overseas, the car is with a shipping company. Pay the deposit by gift card." }, { price: 9_000 }),
    ];
    const r = reviewFound(list, search, {
      vins: { "4T1C31AK8RU067425": { valid: true, year: 2024, make: "TOYOTA", model: "Camry" }, "1HGCV1F30LA000001": { valid: false } },
      sightings: [],
      now: NOW,
    });
    const by = (id: number) => r.find((x) => x.id === id)!;
    expect(by(20).flags.find((f) => f.level === "stop")?.text).toMatch(/decodes to a different car \(year 2024/);
    expect(by(21).flags[0].text).toMatch(/fails its check digit/);
    expect(by(22).stop).toBe(true);
    expect(r.slice(-3).every((x) => x.stop)).toBe(true);
    expect(by(3).flags.some((f) => f.text.startsWith("No VIN"))).toBe(true);
  });
  it("says when the same VIN is listed elsewhere at another price, and when a price dropped", () => {
    const f = found(1, { vin: "4T1C31AK8RU067425", year: 2024 }, { prices: [{ p: 15_000, at: "2026-11-20T00:00:00Z" }, { p: 14_100, at: "2026-12-05T00:00:00Z" }] });
    const r = reviewFound([f], search, { vins: { "4T1C31AK8RU067425": { valid: true, year: 2024, make: "TOYOTA", model: "Camry" } }, sightings: [{ vin: "4T1C31AK8RU067425", url: "https://fb.example/2", price: 12_500, source: "facebook" }], now: NOW });
    expect(r[0].flags.map((x) => x.text)).toEqual(expect.arrayContaining(["The VIN matches the ad (NHTSA)", expect.stringMatching(/also listed at \$12,500 \(facebook\)/), "Price down $900 since first seen"]));
  });
});
