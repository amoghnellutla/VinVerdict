/**
 * One car, its dealer's own ad and the copies on sites whose cards don't name the dealer (Dec 30, 2026): the site's address
 * was kept as the dealer's name, so a CarGurus copy looked like another dealer's car and sat beside its own listing with no
 * VIN and none of what was known about it (190 of 903 cars in the Dec 25 searches). Made-up VINs.
 */
import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { isListingSite } from "@/lib/host";
import { vinCheckDigit } from "@/lib/vin";
import { decide } from "./eligibility";
import type { SavedSearch } from "./match";
import { reviewFound } from "./review";
import { foundFrom, type FoundRow } from "./store";

const NOW = new Date("2026-12-30T18:00:00Z");
const vinAt = (n: number) => {
  const v = `4T1BD1FK0EU${100_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const search = { id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: null, lastCollectorRun: null, market: null } as unknown as SavedSearch;
let id = 0;
/** A saved row, the way the database holds it. */
const row = (url: string, price: number, c: Partial<MarketCar>, vin: string | null = null): FoundRow =>
  ({
    id: ++id, search_id: 1, url, source: new URL(url).hostname.replace("www.", ""), price, vin, prices: [], first_seen: "2026-12-29T12:00:00Z", last_seen: "2026-12-30T12:00:00Z", track: null,
    car: { id: url, url, vin, year: 2014, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles: 179_874, seller: "dealer", dealer: null, city: "Milford", state: "CT", color: null, photo: null, ...c },
  }) as unknown as FoundRow;
const cars = (...rows: FoundRow[]) => reviewFound(rows.map(foundFrom), search, { vins: {}, sightings: [], now: NOW, lastDealerRun: null } as never);
const own = (c: Partial<MarketCar> = {}) => row("https://www.example-motors.com/car/1", 7_965, { dealer: "Example Motors", ...c }, vinAt(1));

describe("a site's address isn't a dealer's name", () => {
  it("a new card from a listing site names no dealer; a dealer's own website still does", () => {
    const text = "2014 Toyota Camry Hybrid LE\n$8,664\n179,874 mi\nMilford, CT";
    expect(cardToCar({ u: "https://www.cargurus.com/Cars/listing/1", t: text }, "www.cargurus.com")!.dealer).toBeNull();
    expect(cardToCar({ u: "https://www.example-motors.com/car/1", t: text }, "www.example-motors.com")!.dealer).toBe("example-motors.com");
  });
  it("a row saved before the fix is read the same way", () => {
    expect(foundFrom(row("https://www.cargurus.com/Cars/listing/1", 8_664, { dealer: "cargurus.com" })).car.dealer).toBeNull();
    expect(foundFrom(own()).car.dealer).toBe("Example Motors");
  });
  it("only the address itself, and never one that sells its own cars", () => {
    for (const x of ["cargurus.com", "Cars.com", "sfbay.craigslist.org"]) expect(isListingSite(x), x).toBe(true);
    for (const x of ["carvana.com", "carmax.com", "bestcars.com", "cars.com Motors", "Example Motors", "", null]) expect(isListingSite(x), String(x)).toBe(false);
  });
});

describe("a dealer's car and its copies are one car", () => {
  it("the copy joins the ad that has the VIN, and its price is said", () => {
    const out = cars(own(), row("https://www.cargurus.com/Cars/listing/1", 8_664, { dealer: "cargurus.com" }), row("https://www.cars.com/vehicledetail/1/", 8_664, { dealer: "cars.com" }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ vin: vinAt(1), price: 7_965 });
    expect(out[0].alsoOn.map((a) => a.price)).toEqual([8_664, 8_664]);
  });
  it("what the dealer's own ad says against it holds for the copy", () => {
    const [r, ...rest] = cars(own({ history: { title: "branded", provider: "Carfax", channel: "history-section" } } as never), row("https://www.cargurus.com/Cars/listing/1", 8_664, { dealer: "cargurus.com" }));
    expect(rest).toEqual([]);
    expect(decide(r, { now: NOW })).toMatchObject({ outcome: "excluded", code: "branded" });
  });
  it("rounded miles with no place: only at the same price to the dollar", () => {
    const at = (miles: number, c: Partial<MarketCar> = {}, price = 8_100) => row("https://www.autotrader.com/cars-for-sale/vehicle/1", price, { dealer: "autotrader.com", miles, city: null, state: null, ...c });
    expect(cars(own(), at(179_000))).toHaveLength(2);
    expect(cars(own({ miles: 180_000 }), at(180_000))).toHaveLength(2);
    // Autotrader cuts 179,874 to 179,000; a price to the dollar too was never two cars (none of 329 in the Dec 25 searches).
    const [one, ...rest] = cars(own(), at(179_000, {}, 7_965));
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ vin: vinAt(1), car: { miles: 179_874 } });
    // The same town settles it; another town in the state doesn't, even at the same price.
    expect(cars(own(), at(180_000, { city: "Hartford", state: "CT" }, 7_965))).toHaveLength(2);
    expect(cars(own(), at(180_000, { city: "Milford", state: "CT" }))).toHaveLength(1);
    expect(cars(own(), at(180_000, { city: "Hartford", state: "CT" }))).toHaveLength(2);
  });
  it("another named dealer's ad, or a private seller's, is still its own offer", () => {
    expect(cars(own(), row("https://www.other-motors.com/car/9", 9_900, { dealer: "Other Motors" }))).toHaveLength(2);
    expect(cars(own(), row("https://www.facebook.com/marketplace/item/1/", 6_500, { dealer: "facebook.com", seller: "private" }))).toHaveLength(2);
  });
});
