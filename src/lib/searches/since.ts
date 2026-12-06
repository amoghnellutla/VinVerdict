import type { Reviewed } from "./review";

/**
 * "Since your last look" for one saved search: the time of the previous visit (kept on this device), and what changed
 * after it: new cars (the good and great ones named), and price drops (biggest first). A visit lasts until 30 minutes
 * away, so reloading the page keeps showing the same summary.
 */
export type Visit = { previous: string | null; current: string };

const SESSION_MS = 30 * 60_000;

export function nextVisit(stored: unknown, now = new Date()): Visit {
  const s = stored as Partial<Visit> | null;
  const valid = (x: unknown): x is string => typeof x === "string" && !Number.isNaN(Date.parse(x));
  if (!s || !valid(s.current)) return { previous: null, current: now.toISOString() };
  if (now.getTime() - Date.parse(s.current) < SESSION_MS) return { previous: valid(s.previous) ? s.previous : null, current: s.current };
  return { previous: s.current, current: now.toISOString() };
}

export type SinceLast = {
  fresh: Reviewed[];
  /** New since the last look and a Good or Great deal, best first. */
  freshDeals: Reviewed[];
  /** Price came down after the last look: by how much (from its price then to now), biggest first. */
  drops: { r: Reviewed; amount: number }[];
};

export function sinceLast(reviewed: Reviewed[], since: string): SinceLast {
  const t = Date.parse(since);
  const usable = reviewed.filter((r) => !r.stop && !r.car.miss);
  const fresh = usable.filter((r) => Date.parse(r.firstSeen) > t);
  const freshDeals = fresh.filter((r) => r.tier === "great" || r.tier === "good").sort((a, b) => (a.tier === b.tier ? (b.below ?? 0) - (a.below ?? 0) : a.tier === "great" ? -1 : 1));
  const drops = usable
    .filter((r) => Date.parse(r.firstSeen) <= t && !r.maybeSold)
    .map((r) => {
      // Its price at the last look: the latest recorded price on or before it.
      const before = [...(r.prices ?? [])].filter((x) => Date.parse(x.at) <= t).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      return { r, amount: before ? before.p - r.price : 0 };
    })
    .filter((d) => d.amount >= 100)
    .sort((a, b) => b.amount - a.amount);
  return { fresh, freshDeals, drops };
}
