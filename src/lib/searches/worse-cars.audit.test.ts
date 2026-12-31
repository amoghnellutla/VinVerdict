/**
 * Priced under cars that should ask less (Dec 30, 2026): a search that stops at $20,000 never sees what low-mile cars ask,
 * so a 2026 Camry with 4,030 miles at $16,800 read "good" against a typical price of $18,970. Made-up cars and VINs.
 */
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { vinCheckDigit } from "@/lib/vin";
import { promising } from "./deep-plan";
import { decide } from "./eligibility";
import type { SavedSearch } from "./match";
import { phoneWorthy, reviewFound, TITLE_RISK_FLAG, type Reviewed } from "./review";
import { foundFrom, type FoundRow } from "./store";

const NOW = new Date("2026-12-30T18:00:00Z");
const vinAt = (n: number) => {
  const v = `4T1C31AK0NU${100_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const search = { id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2021, maxYear: 2027, maxPrice: 20_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: null, lastCollectorRun: null, market: null } as unknown as SavedSearch;
let id = 0;
const row = (price: number, miles: number | null, year: number, c: Partial<MarketCar> = {}, source?: string): FoundRow => {
  const n = ++id, url = `https://www.example-motors.com/car/${n}`, vin = vinAt(n);
  return { id: n, search_id: 1, url, source: source ?? "example-motors.com", price, vin, prices: [], first_seen: "2026-12-29T12:00:00Z", last_seen: "2026-12-30T12:00:00Z", track: null, car: { id: url, url, vin, year, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles, seller: "dealer", dealer: "Example Motors", city: null, state: null, color: null, photo: null, ...c } } as unknown as FoundRow;
};
/** Six ordinary 2022s with 95,000 miles and up, $18,300 to $18,800, and one with few miles, so a low-mile car can be priced here. */
const others = (c: Partial<MarketCar> = {}, n = 6) => Array.from({ length: n }, (_, k) => row(18_300 + k * 100, 95_000 + k * 1_777, 2022, c)).concat(row(19_500, 25_000, 2022, c));
const one = (mine: FoundRow, rest = others()): Reviewed => reviewFound([mine, ...rest].map(foundFrom), search, { vins: {}, sightings: [], now: NOW, lastDealerRun: null } as never).find((r) => r.id === mine.id)!;
const said = (r: Reviewed) => r.flags.find((f) => f.text.startsWith(TITLE_RISK_FLAG) && f.text.includes("no newer"))?.text;

describe("a car cheaper than cars that should ask less", () => {
  it("has its title checked first, with the figures, and isn't called a good deal", () => {
    const r = one(row(16_800, 4_030, 2024));
    expect(said(r)).toContain("$16,800 is less than the middle price ($18,500) of 6 cars here that are no newer and have at least 40,000 more miles");
    expect(r).toMatchObject({ typical: null, below: null, tier: null, stop: false });
    const d = decide(r, { now: NOW });
    expect(d.outcome).toBe("checking");
    expect(d.concerns).toContain("Price is unusually low, and its title isn't on record yet");
    expect(phoneWorthy(r, { now: NOW })).toBe(false);
  });
  it("still gets a free deep check: a real bargain looks the same until its title is read", () => {
    const r = one(row(16_800, 4_030, 2024));
    expect(promising(r, decide(r, { now: NOW }))).toBe("plausible");
  });
  it("is found for a generation with too few cars here", () => {
    expect(said(one(row(16_800, 4_030, 2026)))).toContain("of 6 cars here");
  });
  it("a clean title on record settles it", () => {
    const r = one(row(16_800, 4_030, 2024, { cleanTitle: true }, "dealer"));
    expect(said(r)).toBeUndefined();
    expect(r.typical).not.toBeNull();
  });
  it.each([
    ["at their price or more", row(18_500, 4_030, 2024), undefined],
    ["fewer than 40,000 miles between them", row(17_900, 60_000, 2024), undefined],
    ["the others are newer", row(17_900, 4_030, 2021), undefined],
    ["only four to compare with", row(16_800, 4_030, 2024), others({}, 4)],
    ["its miles aren't known", row(17_900, null, 2024), undefined],
    ["their prices include the dealer's fees and its own doesn't", row(16_800, 4_030, 2024), others({ feesIncluded: true })],
  ])("nothing is said: %s", (_, mine, rest) => {
    expect(said(one(mine, rest))).toBeUndefined();
  });
  it("one car on several sites counts once", () => {
    const [first, ...more] = others().slice(0, 6);
    const copies = Array.from({ length: 5 }, () => row(18_300, 95_000, 2022, { vin: first.car!.vin }));
    expect(said(one(row(16_800, 4_030, 2024), [first, ...copies, ...more.slice(0, 3)]))).toBeUndefined();
  });
});
