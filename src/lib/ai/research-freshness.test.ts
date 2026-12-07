import { describe, expect, it } from "vitest";
import { freshDays, isFresh } from "./research-freshness";

describe("when a VIN is searched again", () => {
  const now = new Date("2026-12-07T18:00:00Z");
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const seen = { sources: [{ vinTied: true }] };
  it("a record found stays found 30 days", () => {
    expect(freshDays({ searchedAt: ago(1), verdict: "problem", result: seen })).toBe(30);
    expect(isFresh({ searchedAt: ago(29 * 24), verdict: "damage" }, now)).toBe(true);
  });
  it("'nothing found' is searched again after 3 days (7 for a Fair price)", () => {
    expect(isFresh({ searchedAt: ago(2 * 24), verdict: "none", result: seen }, now)).toBe(true);
    expect(isFresh({ searchedAt: ago(3 * 24 + 1), verdict: "none", result: seen }, now)).toBe(false);
    expect(isFresh({ searchedAt: ago(5 * 24), verdict: "none", result: seen }, now, true)).toBe(true);
  });
  it("a search that didn't even see the VIN on any page is redone after 6 hours (the Brothers Camry, Dec 6)", () => {
    expect(freshDays({ searchedAt: ago(1), verdict: "none", result: { sources: [{ vinTied: false }] } })).toBe(0.25);
    expect(isFresh({ searchedAt: ago(25), verdict: "none", result: { sources: [] } }, now)).toBe(false);
  });
});

describe("a search that never saw the car isn't a check", () => {
  it("only a record found, or 'nothing found' with a page showing the VIN, counts as checked", async () => {
    const { titleSearched } = await import("@/lib/searches/review");
    const at = "2026-12-06T20:00:00Z";
    expect(titleSearched({ research: null })).toBe(false);
    expect(titleSearched({ research: { verdict: "none", headline: "x", at, seen: 0 } })).toBe(false); // the Brothers Camry on Dec 6
    expect(titleSearched({ research: { verdict: "none", headline: "x", at } })).toBe(false); // older notes without the count
    expect(titleSearched({ research: { verdict: "none", headline: "x", at, seen: 3 } })).toBe(true);
    expect(titleSearched({ research: { verdict: "problem", headline: "x", at, seen: 0 } })).toBe(true);
  });
});

describe("which cars get searched", () => {
  it("every car shown with a VIN, including one just outside the search (the Brothers Camry, Dec 7), deals first", async () => {
    const { toResearch } = await import("./research-facts");
    const now = new Date("2026-12-07T18:00:00Z");
    const car = (vin: string | null, o: object = {}) => ({ vin, stop: false, maybeSold: false, titleRisk: false, tier: "good", below: 1_000, car: { vin, miss: undefined }, ...o }) as never;
    const brothers = car("4T1C31AK2LU519652", { car: { vin: "4T1C31AK2LU519652", miss: "perYear" } });
    const inSearch = car("4T1C31AK1MU023856");
    const noVin = car(null);
    const serious = car("1HGCV3F48MA020931", { stop: true });
    const order = toResearch([brothers, noVin, serious, inSearch], new Map(), now) as unknown as { vin: string }[];
    expect(order.map((r) => r.vin)).toEqual(["4T1C31AK1MU023856", "4T1C31AK2LU519652"]);
    // Searched last night when no page showed its VIN: due again after 6 hours.
    const blind = new Map([["4T1C31AK2LU519652", { searchedAt: "2026-12-07T00:53:00Z", verdict: "none" as const, result: { sources: [] } }]]);
    expect((toResearch([brothers], blind, now) as unknown as unknown[]).length).toBe(1);
    expect((toResearch([brothers], blind, new Date("2026-12-07T03:00:00Z")) as unknown as unknown[]).length).toBe(0);
  });
});
