import type { Reviewed } from "@/lib/searches/review";
import { isFresh, type Freshness } from "./research-freshness";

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
export function toResearch(reviewed: Reviewed[], known: Map<string, Freshness>, now = new Date()): Reviewed[] {
  const vinOf = (r: Reviewed) => r.vin ?? r.car.vin;
  // Every car shown with a VIN, whatever its label: a car is never shown as a deal without its VIN searched (Amogh,
  // 2026-12-07: a "Good deal" Camry had a Copart side-damage record that one search finds; it sat "just outside" his
  // search, which the first version skipped). The best deals in the search first; cars just outside it, and ones that
  // may have sold, after them.
  const base = (r: Reviewed) => (r.tier === "great" ? 0 : r.titleRisk ? 1 : r.tier === "good" ? 2 : r.tier === "fair" ? 3 : 4);
  const rank = (r: Reviewed) => base(r) + (r.car.miss ? 5 : 0) + (r.maybeSold ? 10 : 0);
  const minor = (r: Reviewed) => !r.titleRisk && (r.tier !== "great" && r.tier !== "good" || !!r.car.miss || r.maybeSold);
  return reviewed
    .filter((r) => !r.stop && !!vinOf(r))
    // Not searched yet, or due again (research-freshness `freshDays`): "nothing found" after 3 days (7 for a minor
    // car, 6 hours when no page even showed the VIN), a record after 30.
    .filter((r) => {
      const k = known.get(vinOf(r)!);
      return !k || !isFresh(k, now, minor(r));
    })
    .sort((a, b) => rank(a) - rank(b) || (b.below ?? 0) - (a.below ?? 0));
}

/**
 * One car picked at random (the same pick all day) from those that fit and have a VIN, whatever their price: so the
 * title-risk model and the scorecard see ordinary cars too, not only suspicious ones (cars researched because they
 * looked risky would teach it that everything is risky).
 */
export function randomPick(reviewed: Reviewed[], known: Map<string, { searchedAt: string }>, now = new Date(), exclude: Reviewed[] = []): Reviewed | null {
  const day = now.toISOString().slice(0, 10);
  const hash = (s: string) => [...s].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7);
  const pool = reviewed.filter((r) => !r.stop && !r.maybeSold && !r.car.miss && !!(r.vin ?? r.car.vin) && !known.has((r.vin ?? r.car.vin)!) && !exclude.includes(r));
  return pool.length ? [...pool].sort((a, b) => hash(day + (a.vin ?? a.car.vin)) - hash(day + (b.vin ?? b.car.vin)))[0] : null;
}

export type Scorecard = { rows: { group: string; researched: number; records: number }[]; total: number; records: number };

/**
 * How often research found a record, by why the car was researched: the self-audit (are the rules catching the right
 * cars?). "Flagged" = VinVerdict had already raised a title question; "random" = the daily random pick (the base rate).
 */
export function scorecard(rows: { verdict: "problem" | "damage" | "none"; listing: Record<string, unknown> | null }[]): Scorecard {
  const groups: Record<string, { researched: number; records: number }> = {};
  const add = (g: string, hit: boolean) => {
    groups[g] ??= { researched: 0, records: 0 };
    groups[g].researched++;
    if (hit) groups[g].records++;
  };
  for (const r of rows) {
    const hit = r.verdict !== "none";
    const l = r.listing ?? {};
    add(r.listing == null ? "Researched by hand (testing page)" : l.sample === "random" ? "Random pick (the base rate)" : l.titleRisk === true ? "Flagged \"Check title first\" before research" : l.tier === "great" || l.tier === "good" ? "Great or Good deal, not flagged" : "Other", hit);
  }
  const list = Object.entries(groups).map(([group, v]) => ({ group, ...v }));
  return { rows: list, total: rows.length, records: rows.filter((r) => r.verdict !== "none").length };
}
