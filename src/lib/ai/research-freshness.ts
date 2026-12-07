/** When a VIN's web research is due again. Pure (used by the server and the browser). */

/**
 * How long a search's answer is reused before searching again. A record found stays found (30 days); "nothing found"
 * is searched again after 3 days, because auction-record sites keep adding lots (Amogh, 2026-12-07: a Camry searched on
 * Dec 6 showed no page for its VIN; on Dec 7 seven auction sites carried its Copart side-damage sale).
 */
export const RESEARCH_FRESH_DAYS = 30;
export const NONE_FRESH_DAYS = 3;
/** A "nothing found" where no page even showed the VIN means the search didn't see the car: again after 6 hours. */
export const BLIND_FRESH_DAYS = 0.25;
export type Freshness = { searchedAt: string; verdict?: "problem" | "damage" | "none"; result?: { sources?: { vinTied: boolean }[] } };
export function freshDays(k: Freshness, minorPrice = false): number {
  if (k.verdict !== "none") return RESEARCH_FRESH_DAYS;
  if (!(k.result?.sources ?? []).some((s) => s.vinTied)) return BLIND_FRESH_DAYS;
  return minorPrice ? 7 : NONE_FRESH_DAYS;
}
export const isFresh = (k: Freshness, now = new Date(), minorPrice = false) => now.getTime() - Date.parse(k.searchedAt) < freshDays(k, minorPrice) * 86_400_000;
