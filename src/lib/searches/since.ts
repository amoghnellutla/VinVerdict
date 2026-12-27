import type { Reviewed } from "./review";

/**
 * "Since your last look" for one saved search: the time of the previous visit (kept on this device), and what changed
 * after it: new cars (the good and great ones named), and price drops (biggest first). A visit lasts until 30 minutes
 * away, so reloading the page keeps showing the same summary.
 */
/** `previous`: the last time the page was seen in the visit before this one; `seen`: this visit's latest load. */
export type Visit = { previous: string | null; seen: string };

const SESSION_MS = 30 * 60_000;

export function nextVisit(stored: unknown, now = new Date()): Visit {
  const s = stored as (Partial<Visit> & { current?: unknown }) | null;
  const valid = (x: unknown): x is string => typeof x === "string" && !Number.isNaN(Date.parse(x));
  // (Older stored form: { previous, current }.)
  const seen = s && (valid(s.seen) ? s.seen : valid(s.current) ? s.current : null);
  if (!s || !seen) return { previous: null, seen: now.toISOString() };
  // Still the same visit (the last load was under 30 minutes ago): keep the same "last look", move "seen" on.
  if (now.getTime() - Date.parse(seen) < SESSION_MS) return { previous: valid(s.previous) ? s.previous : null, seen: now.toISOString() };
  return { previous: seen, seen: now.toISOString() };
}

export type SinceLast = {
  fresh: Reviewed[];
  /** New since the last look and cleared by the board (`cleared`), best first; none when nobody asked it. */
  freshDeals: Reviewed[];
  /** Price came down after the last look: by how much (from its price then to now), biggest first. */
  drops: { r: Reviewed; amount: number }[];
};

/** `cleared`: whether the board names the car (lib/searches/eligibility, outcome "best"): a price label alone is never a deal. */
export function sinceLast(reviewed: Reviewed[], since: string, cleared: (r: Reviewed) => boolean = () => false): SinceLast {
  const t = Date.parse(since);
  const usable = reviewed.filter((r) => !r.stop && !r.car.miss);
  const fresh = usable.filter((r) => Date.parse(r.firstSeen) > t);
  const freshDeals = fresh.filter((r) => (r.tier === "great" || r.tier === "good") && cleared(r)).sort((a, b) => (a.tier === b.tier ? (b.below ?? 0) - (a.below ?? 0) : a.tier === "great" ? -1 : 1));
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
