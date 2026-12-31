/**
 * A salvage ad and its quiet copy (Dec 30, 2026): "clean title only" left out a 2017 Accord Hybrid whose Craigslist ad said
 * its title was branded, and the same car's Autotrader card stayed a good price with no warning. Made-up cars and VINs.
 */
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { vinCheckDigit } from "@/lib/vin";
import { decide } from "./eligibility";
import type { SavedSearch } from "./match";
import { BRANDED_COPY_FLAG, onlyVinMissing, phoneWorthy, reviewFound, type Reviewed } from "./review";
import { leftFor } from "./run-view";
import { foundFrom, type FoundRow } from "./store";

const NOW = new Date("2026-12-30T18:00:00Z");
const vinAt = (n: number) => {
  const v = `4T1BD1FK0EU${100_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const search = { id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: null, lastCollectorRun: null, market: null } as unknown as SavedSearch;
let id = 0;
const row = (url: string, price: number, c: Partial<MarketCar> = {}, vin: string | null = null, track: unknown = null): FoundRow =>
  ({
    id: ++id, search_id: 1, url, source: new URL(url).hostname.replace("www.", ""), price, vin, prices: [], first_seen: "2026-12-29T12:00:00Z", last_seen: "2026-12-30T12:00:00Z", track,
    car: { id: url, url, vin, year: 2014, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles: 95_863, seller: "dealer", dealer: null, city: null, state: null, color: null, photo: null, ...c },
  }) as unknown as FoundRow;
const cars = (...rows: FoundRow[]) => reviewFound(rows.map(foundFrom), search, { vins: {}, sightings: [], now: NOW, lastDealerRun: null } as never);
const salvage = (c: Partial<MarketCar> = {}, price = 12_950, vin: string | null = null) => row("https://www.craigslist.org/view/d/a-town-2014-camry/1", price, { titleBranded: true, seller: "private", ...c }, vin);
const copy = (c: Partial<MarketCar> = {}, price = 12_950, vin: string | null = null, track: unknown = null) => row("https://www.autotrader.com/cars-for-sale/vehicle/1", price, c, vin, track);
const warned = (r: Reviewed) => r.flags.some((f) => f.level === "check" && f.text.startsWith(BRANDED_COPY_FLAG));

describe("a car whose other ad says its title is branded", () => {
  it("is warned about, though that ad itself is left out, and says why it's held", () => {
    const out = cars(salvage(), copy());
    expect(out).toHaveLength(1);
    expect(warned(out[0])).toBe(true);
    expect(out[0]).toMatchObject({ titleRisk: true, stop: false });
    expect(decide(out[0], { now: NOW })).toMatchObject({ outcome: "review", code: "title-risk", reason: BRANDED_COPY_FLAG });
    expect(leftFor(out[0])).toEqual({ reason: "title-risk", why: BRANDED_COPY_FLAG });
    expect(phoneWorthy(out[0], { now: NOW })).toBe(false);
    expect(onlyVinMissing(out[0], true)).toBe(false);
  });
  it("at another price and with a VIN on one of them too: the odometer reading is the car's", () => {
    expect(warned(cars(salvage({}, 9_900), copy({}, 12_950, vinAt(1)))[0])).toBe(true);
    expect(warned(cars(salvage({}, 9_900, vinAt(1)), copy())[0])).toBe(true);
  });
  it("on a site that cuts the miles to the thousand, at the same price to the dollar", () => {
    const [r] = cars(salvage(), copy({ miles: 95_000 }));
    expect(warned(r)).toBe(true);
    expect(r.flags.find((f) => f.text.startsWith(BRANDED_COPY_FLAG))!.text).toContain("about the same miles (95,863) and the same price");
  });
  it("a Carfax badge on the copy doesn't settle it; his own history check does", () => {
    expect(warned(cars(salvage(), copy({ cleanTitle: true }))[0])).toBe(true);
    expect(warned(cars(salvage(), copy({}, 12_950, vinAt(1), { history: "clean", at: "2026-12-30T12:00:00Z" }))[0])).toBe(false);
  });
});

describe("another car is never tarred with it", () => {
  it.each([
    ["two different VINs", salvage({}, 12_950, vinAt(2)), copy({}, 12_950, vinAt(1))],
    ["other miles", salvage({ miles: 95_864 }), copy()],
    ["miles rounded to a thousand at about the same price", salvage({}, 12_900), copy({ miles: 95_000 })],
    ["miles rounded to a hundred at another price", salvage({ miles: 95_800 }, 9_900), copy({ miles: 95_800 })],
    ["another year", salvage({ year: 2015 }), copy()],
    ["another trim", salvage({ trim: "XLE" }), copy()],
    ["another model", salvage({ model: "Corolla" }), copy()],
    ["no miles", salvage({ miles: null }), copy({ miles: null })],
    ["a clean ad", salvage({ titleBranded: undefined }), copy({ seller: "dealer" })],
  ])("%s", (_, a, b) => {
    expect(cars(a, b).filter(warned)).toEqual([]);
  });
});
