/**
 * "Best for you right now": the strongest cars across all of the owner's searches together (Amogh shops a Camry Hybrid
 * and an Accord Hybrid at once: he shouldn't have to compare two lists). Pure.
 *
 * Only cars that could be recommended: nothing serious, no title question, no fraud doubt, inside the search, still
 * listed, priced Fair or better. Cars with a clean title on record (and no accident seen) come first, marked as such;
 * then the ones closest to verified (the most free checks done, see `freeChecks`), never called picks. Within each,
 * the workbook's order: not heavy use (fewer miles a year among heavy ones), a checked VIN, the bigger saving.
 * A car the deep check answered for: a Skip is off the board (`ruledOut` lists it), Strong and Closer look rise.
 */
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { cleanTitleFrom, freeChecks, fraudDoubt, noAccidentSeen, type Reviewed } from "./review";
import type { DeepShown } from "./deep-result";
import { listingKey } from "./run-view";

export type BestCar = { search: { id: number; name: string }; r: Reviewed; verified: boolean; done: string[]; left: string[]; deep?: DeepShown };
/** The deep check's answer for a car, when it has one (lib/searches/deep-result, his rules applied again). */
export type DeepOf = (r: Reviewed) => DeepShown | undefined;

const heavy = (r: Reviewed) => r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR;

/** Candidates the deep check said to skip (an accident on record, priced high...): never on the board, listed apart. */
export function ruledOut(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], deepOf: DeepOf): { search: { id: number; name: string }; r: Reviewed; deep: DeepShown }[] {
  const seen = new Set<string>();
  return items.flatMap(({ search, reviewed }) =>
    reviewed.flatMap((r) => {
      const d = deepOf(r);
      if (!d || d.decision !== "skip" || seen.has(d.key) || r.track?.status === "passed") return [];
      seen.add(d.key);
      return [{ search, r, deep: d }];
    }),
  );
}

export function bestAcross(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], max = 5, deepOf?: DeepOf): BestCar[] {
  const all: BestCar[] = items.flatMap(({ search, reviewed }) =>
    reviewed
      .filter((r) => !!(r.vin ?? r.car.vin) && r.track?.status !== "passed" && !r.stop && !r.titleRisk && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && r.check?.level !== "stop" && (r.tier === "great" || r.tier === "good" || r.tier === "fair"))
      .map((r) => {
        const c = freeChecks(r);
        const deep = deepOf?.(r);
        return { search, r, verified: cleanTitleFrom(r) != null && noAccidentSeen(r), done: c.done, left: c.left, ...(deep ? { deep } : {}) };
      })
      // The deep check (the paid price check, the VIN's listing history and the analyst) said skip: not a best car.
      .filter((x) => x.deep?.decision !== "skip")
      // A car with no check done at all isn't a candidate yet.
      .filter((x) => x.verified || x.done.length > 0),
  );
  const tier = (r: Reviewed) => (r.tier === "great" ? 0 : r.tier === "good" ? 1 : 2);
  // At most 3 from one search when there are several, so the models can be compared side by side.
  const perSearch = items.length > 1 ? Math.max(3, Math.ceil(max / 2)) : max;
  const deepRank = (x: BestCar) => (x.deep?.decision === "strong" ? 0 : x.deep?.decision === "closer-look" ? 1 : 2);
  const taken = new Map<number, number>();
  // One car once, whichever searches found it (two searches can overlap, and one car is listed on several sites).
  const shown = new Set<string>();
  const carKey = (r: Reviewed) => (r.vin ?? r.car.vin ?? listingKey(r.url)).toUpperCase();
  return all
    .sort(
      (a, b) =>
        Number(b.verified) - Number(a.verified) ||
        deepRank(a) - deepRank(b) ||
        b.done.length - a.done.length ||
        Number(heavy(a.r)) - Number(heavy(b.r)) ||
        (heavy(a.r) && heavy(b.r) ? (a.r.perYear ?? Infinity) - (b.r.perYear ?? Infinity) : 0) ||
        tier(a.r) - tier(b.r) ||
        (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity),
    )
    .filter((x) => {
      const k = carKey(x.r);
      if (shown.has(k) || (x.r.alsoOn ?? []).some((o) => shown.has(listingKey(o.url).toUpperCase()))) return false;
      const n = taken.get(x.search.id) ?? 0;
      if (n >= perSearch) return false;
      taken.set(x.search.id, n + 1);
      shown.add(k);
      shown.add(listingKey(x.r.url).toUpperCase());
      return true;
    })
    .slice(0, max);
}
