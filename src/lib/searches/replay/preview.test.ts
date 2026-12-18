/**
 * AS-04 "Why didn't this match?": the one limit that, changed alone, lets a car in. Only the buyer's own limits (price,
 * miles, miles a year, years); never a model, powertrain, plug-in, seller kind, branded title or accident; never two
 * limits at once; nothing saved. Run: npx vitest run src/lib/searches/replay
 */
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { matches, oneLimitPreview, type SavedSearch } from "../match";
import { at, base, SEARCHES } from "./harness";

const NOW = new Date(at("09:00"));
const carOf = (price: number, o: Partial<MarketCar> = {}) => ({ ...base({ id: "P1", price, observed: at("08:00") }).car!, price, ...o }) as MarketCar;
const A: SavedSearch = { ...SEARCHES.A };

describe("AS-04: Why didn't this match? (one limit, a preview)", () => {
  it("over the price: the next $100 at or over it, and the car then fits", () => {
    const c = carOf(15_350);
    const p = oneLimitPreview(c, A, NOW)!;
    expect(p).toMatchObject({ limit: "maxPrice", from: 15_000, to: 15_400 });
    expect(p.text).toBe("Would fit with a top price of $15,400 (yours: $15,000). A preview only: your search isn't changed.");
    expect(matches(c, { ...A, maxPrice: p.to }, NOW)).toBe(true);
    // A dollar over is still over: $15,001 previews $15,100, never $15,000.
    expect(oneLimitPreview(carOf(15_001), A, NOW)!.to).toBe(15_100);
  });

  it("over the miles, over the miles a year, outside the years", () => {
    expect(oneLimitPreview(carOf(14_000, { miles: 120_001 }), A, NOW)).toMatchObject({ limit: "maxMiles", from: 120_000, to: 121_000 });
    const perYear = oneLimitPreview(carOf(14_000, { miles: 100_000 }), { ...A, maxPerYear: 12_000 }, NOW)!;
    expect(perYear.limit).toBe("maxPerYear");
    expect(matches(carOf(14_000, { miles: 100_000 }), { ...A, maxPerYear: perYear.to }, NOW)).toBe(true);
    expect(oneLimitPreview(carOf(14_000, { year: 2017 }), A, NOW)).toMatchObject({ limit: "minYear", from: 2018, to: 2017 });
    expect(oneLimitPreview(carOf(14_000, { year: 2025 }), A, NOW)).toMatchObject({ limit: "maxYear", from: 2024, to: 2025 });
  });

  it("never previews away identity, title, accident or seller rules", () => {
    for (const o of [
      { model: "Corolla" },
      { hybrid: false },
      { trim: "LE Plug-in" },
      { titleBranded: true },
      { accident: "reported" as const },
      { seller: "private" as const },
    ] satisfies Partial<MarketCar>[]) {
      const s = "seller" in o ? { ...A, seller: "dealer" as const } : A;
      expect(oneLimitPreview(carOf(14_000, o), s, NOW)).toBeNull();
      // Negative control: the same rule with the car over the price is still no preview (the first reason wins).
      expect(oneLimitPreview(carOf(15_350, o), s, NOW)).toBeNull();
    }
  });

  it("outside two limits at once: no single change lets it in, so no preview", () => {
    expect(oneLimitPreview(carOf(15_350, { miles: 125_000 }), A, NOW)).toBeNull();
  });

  it("a car that fits needs no preview, and the search itself is never changed", () => {
    const before = JSON.stringify(A);
    expect(oneLimitPreview(carOf(14_000), A, NOW)).toBeNull();
    oneLimitPreview(carOf(15_350), A, NOW);
    expect(JSON.stringify(A)).toBe(before);
  });
});
