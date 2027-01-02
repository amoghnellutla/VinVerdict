import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { ledgerOf } from "@/lib/searches/listed";
import type { SavedSearch } from "@/lib/searches/match";
import { DEALER_PATTERN_FLAG, reviewFound, sightingsOf } from "@/lib/searches/review";
import type { FoundListing } from "@/lib/searches/store";
import { modelGroups } from "./groups";
import { profileSearchInput } from "./policy";

const now = new Date("2026-12-28T12:00:00Z");
const marker = { ...profileSearchInput(null), id: 9, active: true, lastDealerRun: null, lastCollectorRun: null } as SavedSearch;
let id = 0;
const found = (title: string, price: number, miles: number | null, more: Partial<MarketCar> = {}): FoundListing => {
  const url = `https://www.cars.com/vehicledetail/${++id}/`;
  const car = { ...cardToCar({ u: url, t: `${title}\n$${price}\n${miles ?? ""} mi` }, "x", now)!, miles, ...more };
  return { id, searchId: 9, url, source: "cars.com", car, price, vin: more.vin ?? null, prices: [{ p: price, at: now.toISOString() }], firstSeen: now.toISOString(), lastSeen: now.toISOString(), track: null };
};
const review = (rows: FoundListing[]) => reviewFound(rows, marker, { vins: {}, sightings: sightingsOf(rows), now });
const VIN = "4T1BF1FK5GU123456";
const FOUR = ["Toyota Corolla LE", "Honda Civic LX", "Mazda Mazda3 i", "Honda Accord Hybrid"];

describe("the marker search's cars, priced by their own model", () => {
  it("a Corolla isn't priced by the pricier cars beside it", () => {
    const corollas = [70, 80, 90, 100, 110, 120, 130].map((m) => found("2015 Toyota Corolla LE", 12_000 - (m - 70) * 40, m * 1_000 + 11));
    const lexus = [70, 80, 90, 100, 110, 120, 130].map((m) => found("2015 Lexus ES 300h", 22_000 - (m - 70) * 60, m * 1_000 + 13));
    const out = review([...corollas, ...lexus]);
    expect(out).toHaveLength(14);
    const middle = out.find((r) => r.url === corollas[3].url)!;
    expect(middle.typical).toBeGreaterThan(9_500);
    expect(middle.typical).toBeLessThan(12_500);
    expect(middle.stop).toBe(false);
  });
  it("one car read under two model names stays one car", () => {
    const rows = [found("2016 Toyota Camry LE", 11_000, 90_123, { vin: VIN }), found("2016 Toyota Camry Hybrid LE", 11_000, 90_123, { vin: VIN, hybrid: true }), found("2016 Toyota Camry LE", 11_000, 90_123)];
    expect(modelGroups(rows).map((g) => g.rows.length)).toEqual([3]);
    expect(review(rows)).toHaveLength(1);
  });
  it("an ad that doesn't say hybrid counts when another ad of the same car does, and alone it isn't his", () => {
    const plain = found("2016 Toyota Camry LE", 10_500, 90_123, { vin: VIN, accident: "reported" });
    expect(review([plain])).toHaveLength(0);
    const [x, ...more] = review([found("2016 Toyota Camry Hybrid LE", 11_000, 90_123, { vin: VIN, hybrid: true }), plain]);
    expect(more).toEqual([]);
    expect([x, ...(x.merged ?? [])].map((r) => r.url)).toContain(plain.url);
    expect([x, ...(x.merged ?? [])].some((r) => r.car.accident === "reported")).toBe(true);
  });
  it("the same miles under two VINs are two cars", () => {
    const rows = [found("2016 Toyota Camry LE", 11_000, 90_123, { vin: VIN }), found("2016 Toyota Camry Hybrid LE", 11_000, 90_123, { vin: "4T1BF1FK5GU123457", hybrid: true })];
    expect(modelGroups(rows)).toHaveLength(2);
  });
  it("leaves out what the policy rules out and keeps a car of any price or miles", () => {
    const out = review([found("2009 Honda Civic LX", 5_000, 100_001), found("2012 Toyota Prius Two", 9_000, 90_001), found("2018 Honda Civic LX", 31_000, 5_001), found("2014 Toyota Corolla LE", 3_900, 210_001), found("2011 Hyundai Sonata GLS", 3_900, 110_001)]);
    expect(out.map((r) => r.car.year).sort()).toEqual([2014, 2018]);
    expect(out.every((r) => !r.car.miss)).toBe(true);
  });
  it("another seller's live ad never vouches for a listing that was taken down", () => {
    const at = "2026-12-27T00:00:00.000Z";
    const taken = found("2016 Toyota Camry Hybrid LE", 11_000, 90_123, { vin: VIN, seller: "dealer", dealer: "Hill Auto" });
    const listed = ledgerOf([[{ key: `cars.com/vehicledetail/${taken.id}`, url: taken.url, state: "gone", at, goneAt: at, signal: "Cars.com: page not found (HTTP 404)" }]]);
    const look = (dealer: string | null) => {
      const live = found("2016 Toyota Camry Hybrid LE", 11_000, 90_123, { vin: VIN, seller: "dealer", dealer });
      const rows = [taken, live];
      const out = reviewFound(rows, marker, { vins: {}, sightings: sightingsOf(rows), now, listed });
      return { gone: out.filter((r) => r.gone).map((r) => r.url), open: out.filter((r) => !r.gone).map((r) => r.url), live: live.url };
    };
    // A seller that isn't named may be another one: the live ad stands on its own.
    for (const who of ["Lakeside Motors", null]) {
      const x = look(who);
      expect(x.gone).toEqual([taken.url]);
      expect(x.open).toEqual([x.live]);
    }
    // The same dealer listing it again is that dealer's offer.
    const same = look("Hill Auto LLC");
    expect(same.gone).toEqual([]);
    expect(same.open).toEqual([same.live]);
  });
  it("a car its round hasn't come back to isn't called sold for two weeks", () => {
    const quiet = (days: number) => ({ ...found("2016 Honda Civic LX", 9_000, 80_001), lastSeen: new Date(now.getTime() - days * 86_400_000).toISOString() });
    expect(review([quiet(6)])[0].maybeSold).toBe(false);
    expect(review([quiet(15)])[0].maybeSold).toBe(true);
  });
  it("a dealer far under typical on every model is a pattern, as in any search", () => {
    const market = FOUR.flatMap((m) => [80, 85, 90, 95, 100, 105].map((k) => found(`2015 ${m}`, 12_000 - (k - 80) * 20, k * 1_000 + 7, { seller: "dealer", dealer: `Lot ${k}` })));
    const cheap = FOUR.map((m) => found(`2015 ${m}`, 9_000, 91_009, { seller: "dealer", dealer: "Too Good Motors" }));
    const out = review([...market, ...cheap]);
    const has = (url: string) => out.find((r) => r.url === url)!.flags.some((f) => f.text.startsWith(DEALER_PATTERN_FLAG));
    for (const c of cheap) expect(has(c.url)).toBe(true);
    for (const c of market) expect(has(c.url)).toBe(false);
  });
});
