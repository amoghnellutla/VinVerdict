/**
 * A "private" ad whose car is a dealer's (run audit, Dec 30, 2026): a 2014 Camry Hybrid on Facebook, no VIN, 191,200 miles,
 * was the car a dealer in the same small town had on CarGurus with its VIN and 191,176 miles, for more. The warning needed
 * the VIN in both ads. Made-up names and VINs.
 */
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { vinCheckDigit } from "@/lib/vin";
import { decide } from "./eligibility";
import type { SavedSearch } from "./match";
import { DEALER_COPY_FLAG, fraudDoubt, reviewFound, type Reviewed } from "./review";
import { leftFor } from "./run-view";
import { foundFrom, type FoundRow } from "./store";

const NOW = new Date("2026-12-30T18:00:00Z");
const vinAt = (n: number) => {
  const v = `4T1BD1FK0EU${100_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const search = { id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: null, lastCollectorRun: null, market: null } as unknown as SavedSearch;
let id = 0;
const row = (url: string, price: number, c: Partial<MarketCar>, vin: string | null): FoundRow =>
  ({
    id: ++id, search_id: 1, url, source: new URL(url).hostname.replace("www.", ""), price, vin, prices: [], first_seen: "2026-12-29T12:00:00Z", last_seen: "2026-12-30T12:00:00Z", track: null,
    car: { id: url, url, vin, year: 2014, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles: 191_176, seller: "dealer", dealer: null, city: "Milford", state: "CT", color: null, photo: null, ...c },
  }) as unknown as FoundRow;
const cars = (...rows: FoundRow[]) => reviewFound(rows.map(foundFrom), search, { vins: {}, sightings: [], now: NOW, lastDealerRun: null } as never);
const own = (c: Partial<MarketCar> = {}, price = 5_398, vin: string | null = vinAt(1)) => row("https://www.cargurus.com/Cars/listing/1", price, { feesIncluded: true, dealer: "Example Wheels", ...c }, vin);
const ad = (c: Partial<MarketCar> = {}, price = 4_950, vin: string | null = null) => row("https://www.facebook.com/marketplace/item/1/", price, { seller: "private", miles: 191_200, ...c }, vin);
const said = (out: Reviewed[]) => out.find((r) => r.car.seller === "private")!.flags.find((f) => f.text.startsWith(DEALER_COPY_FLAG))?.text;

describe("a private ad whose car is a dealer's", () => {
  it("says so, with the dealer's price, miles and VIN, and is never recommended", () => {
    const out = cars(own(), ad());
    expect(out).toHaveLength(2);
    expect(said(out)).toContain(`Example Wheels, $5,398, 191,176 miles`);
    expect(said(out)).toContain(`The VIN there is ${vinAt(1)}`);
    const r = out.find((x) => x.car.seller === "private")!;
    expect(fraudDoubt(r)).toBe(true);
    expect(leftFor(r)!.why).toBe(said(out));
    expect(decide(r, { now: NOW })).toMatchObject({ outcome: "review", reason: said(out) });
  });
  it("names the dealer when a copy on another site names none, in whatever order they came", () => {
    const copy = () => row("https://www.facebook.com/marketplace/item/9/", 4_950, { feesIncluded: true }, null);
    for (const out of [cars(copy(), own(), ad()), cars(own(), copy(), ad())]) expect(said(out)).toContain("Example Wheels, $5,398");
  });
  it("miles shown but impossible are said as that, not as missing", () => {
    const flags = (adText: string | null, year = 2018) => cars(ad({ miles: null, year, adText } as never))[0].flags.map((f) => f.text).join("\n");
    expect(flags("2018 Toyota Camry LE\n$7,100\nDriven 300 miles\nAbout this vehicle")).toMatch(/The ad says 300 miles, which can't be right for a 2018/);
    expect(flags("2018 Toyota Camry LE\n$7,100\nAbout this vehicle")).toContain("Miles not shown");
  });
  it("the dealer's own ad carries no such doubt", () => {
    expect(fraudDoubt(cars(own(), ad()).find((r) => r.car.seller === "dealer")!)).toBe(false);
  });
  it.each([
    ["the exact reading, wherever each says it is", own({ miles: 191_176, city: "Hartford" }), ad({ miles: 191_176 })],
    ["miles to the thousand in the same town at about the price", own({}, 5_200), ad({ miles: 191_000 })],
    ["the ad with the VIN is the private one", own({ miles: 191_176 }, 5_398, null), ad({ miles: 191_176 }, 4_950, vinAt(1))],
    ["the dealer's ad is over the search's price", own({ miles: 191_176 }, 15_900), ad({ miles: 191_176 })],
  ])("%s", (_, a, b) => {
    expect(said(cars(a, b))).toBeDefined();
  });
});

describe("no other car is doubted", () => {
  it.each([
    ["another town, rounded miles", own({ city: "Hartford" }), ad()],
    ["no town, rounded miles", own(), ad({ city: null, state: null })],
    ["a hundred miles off", own({ miles: 191_301 }), ad()],
    ["miles to the thousand at another price", own({}, 7_400), ad({ miles: 191_000 })],
    ["another trim", own({ trim: "XLE" }), ad()],
    ["another year", own({ year: 2015 }), ad()],
    ["two different VINs", own(), ad({ miles: 191_176 }, 4_950, vinAt(2))],
    ["a big site's card that doesn't show it's a dealer's", own({ dealer: null, feesIncluded: null }), ad()],
    ["another private seller's ad", own({ seller: "private", dealer: null }), ad()],
  ])("%s", (_, a, b) => {
    expect(cars(a, b).flatMap((r) => r.flags).filter((f) => f.text.startsWith(DEALER_COPY_FLAG))).toEqual([]);
  });
  it("the same VIN on both keeps the surer words, once", () => {
    const f = cars(own(), ad({}, 4_950, vinAt(1))).flatMap((r) => r.flags);
    expect(f.filter((x) => x.text.startsWith(DEALER_COPY_FLAG))).toEqual([]);
  });
});
