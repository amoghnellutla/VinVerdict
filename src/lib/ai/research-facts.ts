import type { Reviewed } from "@/lib/searches/review";

/** What the title-risk model learns from later: the listing as VinVerdict saw it when its VIN was researched. Pure. */
export function listingFacts(r: Reviewed): Record<string, unknown> {
  const c = r.car;
  return {
    price: r.price, cost: r.cost, typical: r.typical ?? null, under: r.typical ? Math.round(((r.typical - r.cost) / r.typical) * 1000) / 1000 : null,
    year: c.year ?? null, miles: c.miles ?? null, perYear: r.perYear, source: r.source, seller: c.seller ?? null, dealer: c.dealer?.slice(0, 80) ?? null,
    state: c.state ?? null, daysListed: c.daysListed ?? null, cleanTitle: c.cleanTitle === true, titleRisk: r.titleRisk, tier: r.tier,
  };
}

/** The cars worth a search first: no serious warning, still listed, in the search, with a VIN; deals and title questions first. */
export function toResearch(reviewed: Reviewed[], known: Map<string, { searchedAt: string }>, now = new Date()): Reviewed[] {
  const vinOf = (r: Reviewed) => r.vin ?? r.car.vin;
  const rank = (r: Reviewed) => (r.tier === "great" ? 0 : r.titleRisk ? 1 : r.tier === "good" ? 2 : 3);
  return reviewed
    .filter((r) => !r.stop && !r.maybeSold && !r.car.miss && !!vinOf(r) && (r.tier === "great" || r.tier === "good" || r.titleRisk))
    .filter((r) => !known.has(vinOf(r)!) || now.getTime() - Date.parse(known.get(vinOf(r)!)!.searchedAt) >= 30 * 86_400_000)
    .sort((a, b) => rank(a) - rank(b) || (b.below ?? 0) - (a.below ?? 0));
}
