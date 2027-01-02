/**
 * Listings that used to drop out of sight between a page and the board (Dec 29 funnel audit). Synthetic cars; the names
 * are the ones NHTSA's own decoder gives for these patterns (read Dec 30, 2026).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));

import type { DecodedVin } from "@/lib/nhtsa/parse";
import { linkVin } from "@/lib/deal/collect";
import { decideAll } from "@/lib/searches/best";
import { reviewFound, sightingsOf, type VinInfo } from "@/lib/searches/review";
import { foundFrom, type FoundRow } from "@/lib/searches/store";
import { gatesOf } from "@/lib/profile/facts";
import { NATIONWIDE_SEDAN, profileSearchInput } from "@/lib/profile/policy";
import { specFor } from "@/lib/profile/catalog";
import { stampFor } from "@/lib/profile/stamp";
import { vinCheckDigit } from "@/lib/vin";

const NOW = new Date("2026-12-20T15:00:00Z");
const MARKER = { ...profileSearchInput("08540"), id: 9, active: true, lastDealerRun: null, lastCollectorRun: null };
const vin = (pattern: string, serial: number) => { const v = `${pattern}${String(serial).padStart(17 - pattern.length, "0")}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const decoded = (v: string, o: Partial<DecodedVin>): DecodedVin => ({
  vin: v, year: 2014, make: null, model: null, trim: null, body: "Sedan/Saloon", doors: 4, driveType: null, transmission: null, transmissionKind: "automatic", fuel: "Gasoline", curbWeightLb: null, displacementL: null, cylinders: 4,
  electrification: null, errorCode: "0", errorText: "", clean: true, ...o,
} as DecodedVin);
let id = 0;
const row = (o: { url?: string; price?: number; vin?: string | null; source?: string } & Record<string, unknown>): FoundRow => {
  const { url, price = 9_000, vin: v = null, source = "facebook", ...car } = o;
  const u = url ?? `https://www.facebook.com/marketplace/item/9${String(++id).padStart(6, "0")}/`;
  return {
    id: ++id, search_id: 9, url: u, source, price, vin: v, prices: [{ p: price, at: NOW.toISOString() }], first_seen: NOW.toISOString(), last_seen: NOW.toISOString(), track: null,
    car: { id: u, source: "you", vin: v, year: 2014, make: "Toyota", model: "Corolla", trim: "LE", hybrid: null, price, miles: 90_123, feesIncluded: null, color: null, dealer: null, city: "Trenton", state: "NJ", lat: null, lng: null, url: u, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: null, seller: "private", ...car } as unknown as FoundRow["car"],
  };
};
// Another car's own search: the nationwide one keeps only the owner's models (lib/profile/seeds).
const BMW = { ...MARKER, make: "BMW", model: "3 Series", minYear: 2010, maxYear: 2027 };
const board = (rows: FoundRow[], decodes: DecodedVin[] = [], search: typeof MARKER = MARKER) => {
  const found = rows.map(foundFrom);
  const vins = Object.fromEntries(decodes.map((d): [string, VinInfo] => [d.vin!, { valid: true, status: "decoded", year: d.year, make: d.make, model: d.model, decoded: d }]));
  const reviewed = reviewFound(found, search, { vins, sightings: sightingsOf(found), now: NOW, lastDealerRun: null, strict: true, buyer: stampFor([MARKER]) });
  return decideAll([{ search: { id: 9, name: "n" }, reviewed }], undefined, { now: NOW });
};
const identity = (x: ReturnType<typeof board>[number]) => gatesOf(x.decision)!.find((g) => g.id === "identity")!.state;

describe("a make NHTSA names by the badge, and ads by the family", () => {
  it.each([["328d", "WBA3D3C5", { fuel: "Diesel", displacementL: 2 }], ["320i", "WBA3B1C5", { displacementL: 2 }], ["330e", "WBA8E1C3", { fuel: "Gasoline, Electric", electrification: "PHEV (Plug-in Hybrid Electric Vehicle)", displacementL: 2 }]] as const)("a BMW 3 Series whose VIN says %s is the car in the ad", (model, wmi, o) => {
    const v = vin(`${wmi}0EK`, 12_345);
    const [x] = board([row({ make: "BMW", model: "3 Series", trim: null, vin: v })], [decoded(v, { make: "BMW", model, ...o })], BMW);
    expect([x.decision.code, x.decision.reason]).not.toContain("stop");
    expect(identity(x)).toBe("pass");
  });
  it.each([["528i", "a 5 Series"], ["X3", "an X3"], ["Camry", "a Camry"]])("a VIN that says %s in a 3 Series ad is still another car", (model) => {
    const v = vin("WBA3D3C50EK", 54_321);
    const [x] = board([row({ make: "BMW", model: "3 Series", trim: null, vin: v })], [decoded(v, { make: "BMW", model })], BMW);
    expect(identity(x)).toBe("conflict");
  });
  it("a Mercedes is on EPA's list under its badge, never under another one", () => {
    const of = (model: string, trim: string | null, year = 2014) => specFor({ year, make: "Mercedes-Benz", model, decoded: decoded("x", { make: "MERCEDES-BENZ", model, trim, year, displacementL: 2 }) }, 30);
    expect(of("CLA-Class", "CLA250").mpg).toMatchObject({ high: 30 });
    expect(of("E-Class", "E300", 2017).mpg?.high).toBeLessThan(30);
    // No badge in the decode, or one EPA doesn't have: not known, never a neighbour's rating.
    expect(of("CLA-Class", null).mpg).toBeNull();
    expect(of("CLA-Class", "CLA999").mpg).toBeNull();
    expect(of("E-Class", "Luxury").mpg).toBeNull();
  });
});

describe("one offer never swallows another", () => {
  const same = { price: 7_500, miles: 120_000, trim: null };
  it("two private ads without a VIN, in two states, with the same round miles and price, are two cars", () => {
    expect(board([row({ ...same, city: "Trenton", state: "NJ" }), row({ ...same, price: 7_400, city: "Tulsa", state: "OK" })])).toHaveLength(2);
    expect(board([row({ ...same, miles: 119_400, city: "Trenton", state: "NJ" }), row({ ...same, city: "Tulsa", state: "OK" })])).toHaveLength(2);
  });
  it("the same exact odometer is one car wherever it's posted, and round miles in one state still join", () => {
    expect(board([row({ ...same, miles: 122_903, state: "NJ" }), row({ ...same, miles: 122_903, city: "Philadelphia", state: "PA" })])).toHaveLength(1);
    expect(board([row({ ...same, state: "NJ" }), row({ ...same, city: "Camden", state: "NJ", price: 7_400 })])).toHaveLength(1);
    expect(board([row({ ...same, state: "NJ" }), row({ ...same, city: null, state: null, price: 7_400 })])).toHaveLength(1);
  });
});

describe("a listing saved before the reader knew its name", () => {
  const page = "Marketplace\n2016 Scion ia Sedan 4D\n$11,500\nListed 3 days ago in Trenton, NJ\nAbout this vehicle\nDriven 88,123 miles\nSeller's description\nRuns great.\n";
  it("is named from its own saved page, and shown", () => {
    const [x] = board([row({ make: null, model: null, trim: null, year: 2016, adText: page })]);
    expect(x?.r.car).toMatchObject({ make: "Scion", model: "iA" });
    expect(x.decision.outcome).toBe("checking");
  });
  it("only from the same model year's words, and never over a name it has", () => {
    expect(board([row({ make: null, model: null, trim: null, year: 2013, adText: page })])).toHaveLength(0);
    expect(board([row({ year: 2016, adText: page })])[0].r.car).toMatchObject({ make: "Toyota", model: "Corolla" });
  });
});

it("the policy asks for 30 MPG (the numbers above rest on it)", () => expect(NATIONWIDE_SEDAN.epaCombinedMpgMin).toBe(30));

it("a TrueCar link with a right VIN in it gives that VIN; a wrong check digit or another site's link gives none", () => {
  expect(linkVin("https://www.truecar.com/used-cars-for-sale/listing/1HGCR6F75EA007880/2014-honda-accord/")).toBe("1HGCR6F75EA007880");
  expect(linkVin("https://www.truecar.com/used-cars-for-sale/listing/1HGCR6F75EA007881/")).toBeNull();
  expect(linkVin("https://lot.example.com/used-cars-for-sale/listing/1HGCR6F75EA007880/")).toBeNull();
});
