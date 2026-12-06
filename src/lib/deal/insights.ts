/**
 * What the Deal finder says beyond the label, worked out from the same cars (pure):
 * - a better car for about the same money (newer, or far fewer miles, for at most a little more out the door);
 * - what similar cars sold for (MarketCheck's "recently sold": the last asking price before each left the market,
 *   and how long it was listed), so the offer rests on cars that actually went;
 * - whether this car has sat longer than similar cars took to sell (a dealer under pressure).
 */

import type { MarketCar } from "./market";
import { costOf, sameKind, type DealRank, type DealTarget } from "./rank";

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/** How much more (price + fee) still counts as "about the same money". */
export const SAME_MONEY = 500;

/**
 * Cars that cost at most SAME_MONEY more (price + fee) but are a newer model year (up to two), or have at least
 * 15,000 fewer miles: newest first, then fewest miles. Looked for among all the similar cars found, not just the ones
 * ranked with this car (those are by design the same year and miles). Each has its link; reported accidents are left
 * out, and so is anything cheaper than `floor` (the price only 10% of cars like THIS one are listed under: a newer,
 * lower-mileage car below that usually has a reason, a branded title or damage, or is bait).
 */
export function betterForTheMoney(r: DealRank, pool: MarketCar[], t: DealTarget, max = 3, floorPrice?: number): (MarketCar & { cost: number })[] {
  const floor = floorPrice ?? r.lines.p10;
  return pool
    .filter((c) => c.url && sameKind(c, t) && c.accident !== "reported" && c.year != null && c.miles != null && c.year <= t.year + 2)
    .map((c) => ({ ...c, cost: costOf(c) }))
    .filter((c) => c.cost <= r.cost + SAME_MONEY && c.cost >= floor && (c.year! > t.year || c.miles! <= t.miles - 15_000))
    .sort((a, b) => b.year! - a.year! || a.miles! - b.miles!)
    .slice(0, max);
}

export type SoldSummary = {
  n: number;
  /** Middle last asking price (price + fee when the fee is known). */
  midCost: number;
  /** Middle days listed before it went; null when the feed didn't say. */
  midDays: number | null;
  /** The ones closest in miles, for the list. */
  closest: MarketCar[];
};

/** Similar cars that recently left the market: same kind, a model year either side, within 25,000 miles. At least 3. */
export function soldSummary(sold: MarketCar[], t: DealTarget): SoldSummary | null {
  const like = sold.filter((c) => sameKind(c, t) && c.accident !== "reported" && c.year != null && Math.abs(c.year - t.year) <= 1 && c.miles != null && Math.abs(c.miles - t.miles) <= 25_000);
  if (like.length < 3) return null;
  const days = like.map((c) => c.daysListed).filter((d): d is number => d != null && d >= 0);
  return {
    n: like.length,
    midCost: Math.round(median(like.map(costOf))!),
    midDays: days.length >= 3 ? Math.round(median(days)!) : null,
    closest: [...like].sort((a, b) => Math.abs(a.miles! - t.miles) - Math.abs(b.miles! - t.miles)).slice(0, 5),
  };
}

/** "Listed 64 days; similar cars sold after about 31": only when this car has sat clearly longer (1.5×, 14+ days more). */
export function underPressure(daysListed: number | null, soldDays: number | null): boolean {
  return daysListed != null && soldDays != null && daysListed >= soldDays * 1.5 && daysListed - soldDays >= 14;
}
