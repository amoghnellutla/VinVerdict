import "server-only";

import { dealerFindings, withPageFees, type DealerFinding } from "./dealer-pages";
import type { SavedSearch } from "./match";
import { reviewFound, type Reviewed } from "./review";

type Rows = Parameters<typeof reviewFound>[0];
type Base = NonNullable<Parameters<typeof reviewFound>[2]>;

/**
 * A search's cars reviewed with what their dealers' own pages say (lib/searches/dealer-pages): the fee, the price terms, a
 * rebuilt title in the dealer's words and the free report's link. One way for the board, the collector's deep checks and
 * the phone notes: until 2026-12-26 only opening the board read those pages, so the background never knew a fee the board
 * did, and a car could be a pick in one and not in the other.
 */
export const reviewWithPages = async (rows: Rows, s: SavedSearch, base: Base): Promise<Reviewed[]> => (await reviewedFrom(rows, s, base)).reviewed;

/** The same, with the very rows and options the cars were judged on: a price is tried on those again, never on others (./target). */
export async function reviewedFrom<B extends Base>(rows: Rows, s: SavedSearch, base: B): Promise<{ reviewed: Reviewed[]; found: Rows; options: B }> {
  let [judged, options] = [rows, base];
  let reviewed = reviewFound(rows, s, base);
  // Cars that lack only a history: their dealer's own page may link the free report, or say the title is rebuilt.
  const aside = new Map<number, string>();
  const found = await dealerFindings(s, reviewed, aside).catch(() => new Map<number, DealerFinding>());
  // Said on any of the car's listings, it counts for the row the board shows.
  const words = Object.fromEntries(reviewed.flatMap((r) => { const t = found.get(r.id)?.title; return t ? [[r.url, t]] : []; }));
  // The fee that same page states, for a listing that gave none: the car is judged again with it.
  const fees = new Map([...found].flatMap(([id, x]) => (x.fee ? [[id, x.fee] as const] : [])));
  const terms = new Map([...found].flatMap(([id, x]) => (x.terms ? [[id, x.terms] as const] : [])));
  if (Object.keys(words).length || fees.size || terms.size) {
    [judged, options] = [withPageFees(rows, fees, terms), { ...base, pages: words }];
    reviewed = reviewFound(judged, s, options);
  }
  for (const r of reviewed) {
    r.dealerReport ??= found.get(r.id)?.report ?? null;
    r.pageAside = aside.get(r.id) ?? null;
  }
  return { reviewed, found: judged, options };
}
