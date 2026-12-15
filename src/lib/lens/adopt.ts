/**
 * Cards Lens sees in his own Chrome that Auto search hasn't: the ones that fit one of his active searches, to be
 * saved there as the collector's page reads would (Amogh 2026-12-15: TrueCar's "Press & Hold" refused the collector's
 * browser, even when he pressed it himself, so the run skipped TrueCar; his everyday Chrome passes it). Pure.
 *
 * Only new listings (one he's passed or already has is left as it is), each into the first active search it fits
 * (the same as Lens's "Save to Auto search"), at most `max` a page.
 */

import type { MarketCar } from "@/lib/deal/market";
import { matches, sourceOf, toRow, type SearchInput } from "@/lib/searches/match";

export type AdoptSearch = SearchInput & { id: number; active: boolean };
export type AdoptRow = NonNullable<ReturnType<typeof toRow>>;

export function cardsToAdd(cars: { u: string; car: MarketCar }[], searches: AdoptSearch[], known: Set<string>, max = 40, now = new Date()): Map<number, AdoptRow[]> {
  const out = new Map<number, AdoptRow[]>();
  const live = searches.filter((s) => s.active);
  const seen = new Set<string>();
  let n = 0;
  for (const { u, car } of cars) {
    if (n >= max) break;
    if (known.has(u) || seen.has(u)) continue;
    const s = live.find((x) => matches(car, x, now));
    if (!s) continue;
    const row = toRow({ ...car, url: u }, sourceOf(u));
    if (!row) continue;
    seen.add(u);
    out.set(s.id, [...(out.get(s.id) ?? []), row]);
    n++;
  }
  return out;
}
