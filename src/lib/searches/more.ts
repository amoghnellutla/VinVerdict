/**
 * "What a little more buys you" (Amogh, 2026-12-07: his $15,000 Camry Hybrid search had 6 cars): the cars just outside
 * a search (up to 10% over its price, 25% over its miles a year, 15% over its miles: `nearMiss`) that would be good
 * candidates, by how far out they are, with how many have a clean title on record and the best one. Only cars with a
 * VIN, nothing serious, no title question, still listed, priced Fair or better. Pure.
 */
import { cleanTitleFrom, freeChecks, fraudDoubt, noAccidentSeen, type Reviewed } from "./review";

export type MoreGroup = { miss: "price" | "perYear" | "miles"; cars: Reviewed[]; verified: number; best: Reviewed; reach: number | null };

export function moreFor(reviewed: Reviewed[]): MoreGroup[] {
  const ok = reviewed.filter(
    (r) => !!r.car.miss && !!(r.vin ?? r.car.vin) && !r.stop && !r.titleRisk && !r.maybeSold && !fraudDoubt(r) && r.check?.level !== "stop" && (r.tier === "great" || r.tier === "good" || r.tier === "fair"),
  );
  const verified = (r: Reviewed) => cleanTitleFrom(r) != null && noAccidentSeen(r);
  const score = (r: Reviewed) => (verified(r) ? 10 : 0) + freeChecks(r).done.length;
  const groups: MoreGroup[] = [];
  for (const miss of ["price", "perYear", "miles"] as const) {
    const cars = ok.filter((r) => r.car.miss === miss).sort((a, b) => score(b) - score(a) || (b.below ?? 0) - (a.below ?? 0));
    if (!cars.length) continue;
    // How far the limit would have to move to take them all: the highest price, miles a year or miles among them.
    const reach = miss === "price" ? Math.max(...cars.map((r) => r.price)) : miss === "perYear" ? Math.max(...cars.map((r) => r.perYear ?? 0)) : Math.max(...cars.map((r) => r.car.miles ?? 0));
    groups.push({ miss, cars, verified: cars.filter(verified).length, best: cars[0], reach: reach > 0 ? reach : null });
  }
  return groups;
}
