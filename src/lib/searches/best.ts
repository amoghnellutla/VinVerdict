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
import { byCarKey, cleanTitleFrom, freeChecks, fraudDoubt, isPassed, noAccidentSeen, onlyVinMissing, type Reviewed } from "./review";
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

/**
 * Worth asking the seller about (Amogh 2026-12-11, "one stop for the best listings so far"): the best-priced cars from
 * every run that only lack a VIN, which Facebook and Craigslist sellers rarely post, so the board can't hold them and
 * they used to show only on the run that found them. Never picks: a VIN and a clean title on record come first. Only
 * cars that fit, nothing serious (bait included), no fraud doubt, still listed, not passed on; priced Good or Great for
 * their generation, or far enough under a typical price that the title has to be checked first. Biggest saving first,
 * each car once.
 */
/** The cars he said Not interested to in any search (by VIN, else by listing): not interested means the car, wherever it's listed. */
export function passedCars(items: { reviewed: Reviewed[] }[]): Set<string> {
  return new Set(items.flatMap((i) => i.reviewed).filter((r) => r.track?.status === "passed").flatMap((r) => [carKey(r), ...r.alsoOn.map((o) => listingKey(o.url).toUpperCase())]));
}
const carKey = (r: Reviewed) => (r.vin ?? r.car.vin ?? listingKey(r.url)).toUpperCase();

export function askFirst(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], max = 4): { search: { id: number; name: string }; r: Reviewed }[] {
  const shown = new Set<string>();
  const passed = passedCars(items);
  return items
    .flatMap(({ search, reviewed }) =>
      reviewed
        .filter((r) => !(r.vin ?? r.car.vin) && !isPassed(r) && !passed.has(carKey(r)) && !r.stop && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && r.check?.level !== "stop" && (r.below ?? 0) > 0)
        .filter((r) => (r.tier === "great" || r.tier === "good" || r.titleRisk) && onlyVinMissing(r, true))
        .map((r) => ({ search, r })),
    )
    .sort((a, b) => (b.r.below ?? 0) - (a.r.below ?? 0) || byCarKey(a.r, b.r))
    .filter(({ r }) => {
      const keys = [r.url, ...(r.alsoOn ?? []).map((o) => o.url)].map(listingKey);
      if (keys.some((k) => shown.has(k))) return false;
      keys.forEach((k) => shown.add(k));
      return true;
    })
    .slice(0, max);
}

export function bestAcross(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], max = 5, deepOf?: DeepOf): BestCar[] {
  // Passed in one search is passed in the overlapping one too (overnight brief AS-02: no resurrection through another
  // search's copy of the car).
  const passed = passedCars(items);
  const all: BestCar[] = items.flatMap(({ search, reviewed }) =>
    reviewed
      .filter((r) => !passed.has(carKey(r)))
      // An accident seen (a record, the ad, a feed) is never on the board, not even as "closest to verified": no check
      // can make it a car he'd buy (overnight brief L1; the run card already leaves it out).
      .filter((r) => !!(r.vin ?? r.car.vin) && !isPassed(r) && !r.stop && !r.titleRisk && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && noAccidentSeen(r) && r.check?.level !== "stop" && (r.tier === "great" || r.tier === "good" || r.tier === "fair"))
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
  return all
    .sort(
      (a, b) =>
        Number(b.verified) - Number(a.verified) ||
        deepRank(a) - deepRank(b) ||
        // How close to verified: only for cars without a clean title on record. Among those with one, the free checks
        // done say which ran first (the web search and NHTSA's decode finish for some cars before others), not which
        // car is better: a car $165 over typical led one $1,486 under with fewer miles (Dec 11).
        (a.verified ? 0 : b.done.length - a.done.length) ||
        Number(heavy(a.r)) - Number(heavy(b.r)) ||
        (heavy(a.r) && heavy(b.r) ? (a.r.perYear ?? Infinity) - (b.r.perYear ?? Infinity) : 0) ||
        tier(a.r) - tier(b.r) ||
        (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity) ||
        byCarKey(a.r, b.r),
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
