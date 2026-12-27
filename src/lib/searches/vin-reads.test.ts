import { describe, expect, it } from "vitest";
import { recheckPlan, VIN_READS_PER_SITE } from "./listed-plan";
import { listedKey, ledgerOf } from "./listed";
import { reviewFound } from "./review";
import type { SearchInput } from "./match";
import type { FoundListing } from "./store";
import type { MarketCar } from "@/lib/deal/market";
import { vinCheckDigit } from "@/lib/vin";
import { onSite } from "@/lib/host";

const NOW = new Date("2026-12-26T18:00:00Z");
const SEARCH: SearchInput = { name: "Camry", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2017, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: null };
const car = (i: number, url: string, price: number, vin: string | null): FoundListing => {
  const c: MarketCar = {
    id: `f${i}`, source: "you", vin, year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price, miles: 90_000 + (i % 20) * 700 + (vin ? 333 : 0), feesIncluded: true, color: null, dealer: "A dealer",
    city: "Newark", state: "NJ", lat: null, lng: null, url, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: 10, seller: "dealer",
  };
  return { id: i, searchId: 7, url, source: "web", car: c, price, vin, prices: [{ p: price, at: "2026-12-26T17:00:00Z" }], firstSeen: "2026-12-26T17:00:00Z", lastSeen: "2026-12-26T17:30:00Z", track: null };
};
const realVin = (n: number) => {
  const v = `4T1BD1FK0GU${100_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
/** What the others ask: these have their VIN and aren't deals. */
const market = Array.from({ length: 14 }, (_, i) => car(100 + i, `https://dealer${i}.example.com/car`, 13_600 + (i % 5) * 150, realVin(i)));
const vins = Object.fromEntries(market.map((r) => [r.vin!, { valid: true, year: 2016, make: "TOYOTA", model: "Camry" }]));

/** Dec 26, 2026: 27 well-priced cars on Autotrader, CarGurus and Cars.com were held for "no VIN", and nobody had opened their pages. */
const at = (site: string, i: number) => `https://www.${site}/listing/${100 + i}`;
/** The plan for well-priced cars with no VIN at these addresses. */
const plan = (urls: string[], ledger = new Map() as Parameters<typeof recheckPlan>[1]) =>
  recheckPlan([{ search: { id: 7, name: "Camry" }, reviewed: reviewFound([...market, ...urls.map((u, i) => car(i + 1, u, 12_100 - i * 15, null))], SEARCH, { vins, sightings: [], now: NOW }) }], ledger, 12, NOW).filter((x) => urls.includes(x.url));

describe("a well-priced car that lacks only its VIN", () => {
  it("its page on a big site is read, for its search", () => {
    expect(plan([at("cargurus.com", 1)])).toEqual([{ url: at("cargurus.com", 1), expect: { year: 2016, model: "Camry", vin: null }, search: 7, read: "page" }]);
  });
  it("a private seller's page isn't read again: the run opens those whole", () => {
    for (const u of ["https://www.facebook.com/marketplace/item/123456/", "https://newyork.craigslist.org/d/camry/1.html", "https://offerup.com/item/detail/1"]) expect(plan([u]).map((x) => x.read)).toEqual([undefined]);
  });
  it(`at most ${VIN_READS_PER_SITE} on one site a run, and the other sites' still come`, () => {
    const p = plan([...Array.from({ length: 7 }, (_, i) => at("autotrader.com", i)), at("cars.com", 9)]);
    expect(p.filter((x) => x.url.includes("autotrader"))).toHaveLength(VIN_READS_PER_SITE);
    expect(p.some((x) => onSite(x.url, "cars.com"))).toBe(true);
  });
  it("read last time, it waits behind the ones never read; one taken down isn't read", () => {
    const e = (u: string, state: "listed" | "gone") => ({ key: listedKey(u), url: u, state, at: NOW.toISOString() });
    const [a, b, c] = [at("cars.com", 1), at("cars.com", 2), at("cars.com", 3)];
    expect(plan([a, b, c], ledgerOf([[e(a, "listed"), e(c, "gone")]])).map((x) => x.url)).toEqual([b, a]);
  });
});
