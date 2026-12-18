/**
 * Which listings the PC collector re-opens to see they're still there (Amogh 2026-12-17: Best so far showed cars taken
 * down or sold), and the cars taken off as "No longer listed". Pure.
 *
 * The recheck list is the cars Best so far would show (and the best-priced ones that only lack a VIN), each of their
 * listings once: never checked first, then the one confirmed longest ago. A listing already seen gone isn't re-opened.
 * The collector opens a few each run inside its listing budget, never on a site that refused it (lib/searches/listed
 * reads each page).
 */
import { askFirst, bestAcross } from "./best";
import { listedKey, type Ledger } from "./listed";
import type { Reviewed } from "./review";

type Items = { search: { id: number; name: string }; reviewed: Reviewed[] }[];

/** One listing to re-open, with the car its page should show. */
export type RecheckItem = { url: string; expect: { year: number | null; model: string | null; vin: string | null } };

/** `items`: the searches' cars reviewed WITHOUT the ledger (a car already taken off still has its other listings checked). */
export function recheckPlan(items: Items, ledger: Ledger, max = 6): RecheckItem[] {
  const cars = [...bestAcross(items, 12).map((b) => b.r), ...askFirst(items, 6).map((a) => a.r)];
  const out: (RecheckItem & { last: number; n: number })[] = [];
  const keys = new Set<string>();
  for (const r of cars) {
    const year = r.car.year ?? null;
    const model = r.car.model ?? null;
    // The other sites' listings of the car: joined by VIN or by year, miles and price, so their VIN isn't assumed.
    const own = [{ url: r.url, vin: r.vin ?? r.car.vin ?? null }, ...r.alsoOn.map((a) => ({ url: a.url, vin: null }))];
    for (const l of own) {
      const k = listedKey(l.url);
      if (keys.has(k)) continue;
      keys.add(k);
      const e = ledger.get(k);
      if (e?.state === "gone") continue;
      out.push({ url: l.url, expect: { year, model, vin: l.vin }, last: e ? Date.parse(e.at) : 0, n: out.length });
    }
  }
  return out
    .sort((a, b) => a.last - b.last || a.n - b.n)
    .slice(0, Math.max(0, max))
    .map(({ url, expect }) => ({ url, expect }));
}

/** The cars taken down (newest first, each once, not the ones he passed on): Best so far's "No longer listed". */
export function noLongerListed(items: Items, max = 12): { search: { id: number; name: string }; r: Reviewed }[] {
  const seen = new Set<string>();
  return items
    .flatMap(({ search, reviewed }) => reviewed.filter((r) => r.gone && r.track?.status !== "passed").map((r) => ({ search, r })))
    .sort((a, b) => Date.parse(b.r.gone!.at) - Date.parse(a.r.gone!.at))
    .filter(({ r }) => {
      const k = (r.vin ?? r.car.vin ?? listedKey(r.url)).toUpperCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
}
