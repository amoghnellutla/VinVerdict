import { costOf } from "@/lib/deal/rank";
import type { MarketCar } from "@/lib/deal/market";
import { placeOf, sourceName } from "./review";

/**
 * Cheaper similar cars the owner's Auto searches already found, for any car he checks: the evidence for an offer,
 * free (his stored listings). Similar = same hybrid-ness, a model year either side, at most 25,000 more miles; still
 * listed (seen in the last 7 days); and cheaper by price plus fee by at least $300. Never the same car (link or VIN).
 * Cheapest first, at most `max`.
 */
export type FoundSimilar = { url: string; source: string; car: MarketCar; price: number; vin: string | null; last_seen: string };
export type SimilarCar = { url: string; where: string; title: string; year: number; miles: number; cost: number; saves: number; state: string | null };

export function cheaperFound(
  rows: FoundSimilar[],
  me: { year: number; miles: number; cost: number; hybrid: boolean; url: string | null; vin: string | null },
  now = new Date(),
  max = 3,
): SimilarCar[] {
  const fresh = now.getTime() - 7 * 86_400_000;
  const seen = new Set<string>();
  return rows
    .filter((r) => {
      const c = r.car;
      if (c.year == null || c.miles == null || Date.parse(r.last_seen) < fresh) return false;
      if ((c.hybrid === true) !== me.hybrid) return false;
      if (Math.abs(c.year - me.year) > 1 || c.miles > me.miles + 25_000) return false;
      if ((me.url && r.url === me.url) || (me.vin && r.vin === me.vin)) return false;
      return costOf({ price: r.price, fee: c.fee }) <= me.cost - 300;
    })
    .map((r) => {
      const cost = costOf({ price: r.price, fee: r.car.fee });
      return {
        url: r.url,
        where: placeOf(sourceName(r)),
        title: [r.car.year, r.car.model, r.car.hybrid ? "Hybrid" : null, r.car.trim?.replace(/\bhybrid\b/i, "").trim() || null].filter(Boolean).join(" "),
        year: r.car.year!,
        miles: r.car.miles!,
        cost,
        saves: me.cost - cost,
        state: r.car.state,
      };
    })
    .sort((a, b) => a.cost - b.cost)
    // The same car on two sites is one row (same year, miles and price).
    .filter((x) => {
      const k = `${x.year}|${x.miles}|${x.cost}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
}
