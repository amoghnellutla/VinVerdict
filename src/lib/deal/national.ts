/**
 * The national picture (Amogh, 2026-12-06: "I want nationwide deals so it makes actual sense"): where this car's
 * out-the-door cost stands among EVERY similar car for sale in the US, not just the ones fetched. Pure.
 *
 * MarketCheck answers one search with the count of all matching cars nationwide and their price percentiles
 * (5th…99th), and the cars themselves sorted cheapest first. So:
 * - at the cheap end (where Great and Good are decided) the position is counted exactly, car by car, with each
 *   dealer's fee in (the fetched cars are the cheapest in the country, so no cheaper car is missing);
 * - above the cheapest fetched car, the position is read off the national percentiles (asking prices, fees not
 *   known for those), and said to be from percentiles.
 */

import type { MarketCar } from "./market";
import { PRIVATE } from "@/lib/value/estimate";
import { costOf, TOO_CHEAP, type DealTier } from "./rank";

/** MarketCheck's `stats=price` answer: every matching car's asking price, summarised. */
export type PriceStats = { n: number; min: number; max: number; median: number; pct: [number, number][] };

export function parseStats(body: unknown): PriceStats | null {
  const s = (body as { stats?: { price?: Record<string, unknown> } })?.stats?.price;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (!s) return null;
  const n = num(s.count);
  const min = num(s.min);
  const max = num(s.max);
  const median = num(s.median);
  const raw = (s.percentiles ?? {}) as Record<string, unknown>;
  const pct = Object.entries(raw)
    .map(([k, v]) => [Number(k), num(v)] as const)
    .filter((x): x is [number, number] => Number.isFinite(x[0]) && x[1] != null)
    .sort((a, b) => a[0] - b[0]);
  if (!n || min == null || max == null || median == null) return null;
  return { n, min, max, median, pct };
}

/** The curve of price against percentile: min at 0, the published percentiles, max at 100 (never decreasing). */
function curve(s: PriceStats): [number, number][] {
  const pts: [number, number][] = [[0, s.min], ...s.pct, [50, s.median], [100, s.max]];
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let hi = -Infinity;
  return pts.map(([p, v]) => [p, (hi = Math.max(hi, v))] as [number, number]);
}

/** The asking price at a percentile (10 = the price only 10% of similar cars are listed under). */
export function priceAt(s: PriceStats, percentile: number): number {
  const c = curve(s);
  for (let i = 1; i < c.length; i++) {
    const [p0, v0] = c[i - 1];
    const [p1, v1] = c[i];
    if (percentile <= p1) return p1 === p0 ? v1 : v0 + ((percentile - p0) / (p1 - p0)) * (v1 - v0);
  }
  return s.max;
}

/** The share of similar cars listed below `price` (0–1), from the percentiles. */
export function shareBelow(s: PriceStats, price: number): number {
  const c = curve(s);
  if (price <= c[0][1]) return 0;
  for (let i = 1; i < c.length; i++) {
    const [p0, v0] = c[i - 1];
    const [p1, v1] = c[i];
    if (price <= v1) return (v1 === v0 ? p1 : p0 + ((price - v0) / (v1 - v0)) * (p1 - p0)) / 100;
  }
  return 1;
}

export type NationalRank = {
  /** Similar cars for sale in the whole US (MarketCheck dealers). */
  n: number;
  /** How many of them cost less (price + fee at the cheap end); a whole number when counted exactly. */
  cheaper: number;
  share: number;
  /** Counted car by car (true) or read off the national percentiles (false). */
  exact: boolean;
  tier: DealTier;
  tierNote: string | null;
  /** Asking prices nationwide at the 10th, 25th and 50th percentiles (a quarter of cars are listed under p25). */
  lines: { p10: number; p25: number; p50: number; p75: number; cheapest: number };
  /** Offers as price + this car's fee (the caller adds tax and state fees): never above this car's own. */
  offers: { opening: number; target: number; walkAway: number; alreadyCheapest: boolean };
};

const down100 = (n: number) => Math.floor(n / 100) * 100;

/**
 * This car's place among every similar car for sale nationwide. `cheapest` are the cheapest cars of the same search,
 * sorted by price (each with its fee when known); `stats` summarise all `n` of them.
 */
export function nationalRank(t: { price: number; fee?: number | null; privateSeller?: boolean }, stats: PriceStats, cheapest: MarketCar[]): NationalRank | null {
  if (stats.n < 1) return null;
  const tFee = t.fee ?? 0;
  const tCost = t.price + tFee;
  const rows = [...cheapest].sort((a, b) => a.price - b.price);
  const lastPrice = rows.length ? rows[rows.length - 1].price : -Infinity;
  // Every car not fetched is priced at or above the last fetched one, so its cost is too: the count is exact.
  const exact = rows.length >= stats.n || tCost <= lastPrice;
  const cheaper = exact
    ? rows.filter((r) => costOf(r) < tCost).length + rows.filter((r) => costOf(r) === tCost).length / 2
    : Math.round(shareBelow(stats, t.price) * stats.n);
  const share = Math.min(1, cheaper / stats.n);
  let tier: DealTier = share <= 0.01 ? "great" : share <= 0.25 ? "good" : share <= 0.75 ? "fair" : "overpay";
  let tierNote: string | null = null;
  if (tier === "great" && stats.n < 20) {
    tier = "good";
    tierNote = `It's among the cheapest of the ${stats.n} similar cars for sale in the US, but a top-1% call needs at least 20 of them.`;
  }
  const lines = { p10: Math.round(priceAt(stats, 10)), p25: Math.round(priceAt(stats, 25)), p50: Math.round(stats.median), p75: Math.round(priceAt(stats, 75)), cheapest: rows.length ? Math.min(...rows.map(costOf)) : Math.round(stats.min) };
  // Too cheap to trust: 30%+ under the middle AND in the cheapest 5% nationwide. The middle is dealers' asking
  // prices, so a private seller is held to it less the usual private-sale discount (no dealer markup).
  const middle = stats.median * (t.privateSeller ? 1 + PRIVATE : 1);
  if (stats.n >= 3 && tCost <= (1 - TOO_CHEAP) * middle && tCost < priceAt(stats, 5)) {
    tier = "suspect";
    tierNote = `${Math.round((1 - tCost / middle) * 100)}% below the middle asking price of the ${stats.n} similar cars for sale in the US${t.privateSeller ? " (less the usual private-sale discount)" : ""}. That can be real (damage, a seller in a hurry), but it's the bait fake listings use: see the car, the title and the seller's ID in person before any money changes hands.`;
  }
  // Opening: the cheapest similar car in the country (with its fee). Walk away above the price a quarter of them are
  // listed under, plus this car's own fee; aim for the 10% line plus its fee. Never above this car's own cost.
  const opening = Math.min(tCost, down100(lines.cheapest));
  const walkAway = Math.min(tCost, down100(lines.p25 + tFee));
  const target = Math.min(walkAway, Math.max(opening, down100(lines.p10 + tFee)));
  return { n: stats.n, cheaper, share, exact, tier, tierNote, lines, offers: { opening, target, walkAway, alreadyCheapest: tCost <= lines.cheapest } };
}
