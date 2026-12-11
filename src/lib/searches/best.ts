/**
 * "Best for you right now": the strongest cars across all of the owner's searches together (Amogh shops a Camry Hybrid
 * and an Accord Hybrid at once: he shouldn't have to compare two lists). Pure.
 *
 * Only cars that could be recommended: nothing serious, no title question, no fraud doubt, inside the search, still
 * listed, priced Fair or better. Cars with a clean title on record (and no accident seen) come first, marked as such;
 * then the ones closest to verified (the most free checks done, see `freeChecks`), never called picks. Within each,
 * the workbook's order: not heavy use (fewer miles a year among heavy ones), a checked VIN, the bigger saving.
 */
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { cleanTitleFrom, freeChecks, fraudDoubt, noAccidentSeen, type Reviewed } from "./review";

export type BestCar = { search: { id: number; name: string }; r: Reviewed; verified: boolean; done: string[]; left: string[] };

const heavy = (r: Reviewed) => r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR;

export function bestAcross(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], max = 5): BestCar[] {
  const all: BestCar[] = items.flatMap(({ search, reviewed }) =>
    reviewed
      .filter((r) => !!(r.vin ?? r.car.vin) && r.track?.status !== "passed" && !r.stop && !r.titleRisk && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && r.check?.level !== "stop" && (r.tier === "great" || r.tier === "good" || r.tier === "fair"))
      .map((r) => {
        const c = freeChecks(r);
        return { search, r, verified: cleanTitleFrom(r) != null && noAccidentSeen(r), done: c.done, left: c.left };
      })
      // A car with no check done at all isn't a candidate yet.
      .filter((x) => x.verified || x.done.length > 0),
  );
  const tier = (r: Reviewed) => (r.tier === "great" ? 0 : r.tier === "good" ? 1 : 2);
  // At most 3 from one search when there are several, so the models can be compared side by side.
  const perSearch = items.length > 1 ? 3 : max;
  const taken = new Map<number, number>();
  return all
    .sort(
      (a, b) =>
        Number(b.verified) - Number(a.verified) ||
        b.done.length - a.done.length ||
        Number(heavy(a.r)) - Number(heavy(b.r)) ||
        (heavy(a.r) && heavy(b.r) ? (a.r.perYear ?? Infinity) - (b.r.perYear ?? Infinity) : 0) ||
        tier(a.r) - tier(b.r) ||
        (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity),
    )
    .filter((x) => {
      const n = taken.get(x.search.id) ?? 0;
      if (n >= perSearch) return false;
      taken.set(x.search.id, n + 1);
      return true;
    })
    .slice(0, max);
}
