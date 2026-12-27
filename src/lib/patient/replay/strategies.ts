/**
 * A day-by-day replay of four ways to choose, each seeing only what was known that day (Patient Buyer §7). Used by the
 * tests and by the owner's private replays; the app never runs it. Dollars. Pure.
 */
export type ReplayOffer = {
  id: string;
  ask: number;
  /** The price model's discount that day. */
  under: number;
  /** Its cost at home that day; `high` null while a material cost is unknown. */
  low: number;
  high: number | null;
  /** Passed every check with the evidence of that day. */
  eligible: boolean;
  /** What the patient policy said that day. */
  act: boolean;
  /** What came out later, only for scoring: never read by a strategy. */
  truth: "good" | "bad" | "unknown";
};
export type ReplayDay = { day: number; /** False: the sites couldn't be read. */ read: boolean; offers: ReplayOffer[] };

const least = (xs: ReplayOffer[], f: (x: ReplayOffer) => number) => [...xs].sort((a, b) => f(a) - f(b) || (a.id < b.id ? -1 : 1))[0] ?? null;
export const STRATEGIES: Record<"lowest ask" | "largest discount" | "lowest cost at home" | "patient", (xs: ReplayOffer[]) => ReplayOffer | null> = {
  "lowest ask": (xs) => least(xs.filter((x) => x.eligible), (x) => x.ask),
  "largest discount": (xs) => least(xs, (x) => -x.under),
  "lowest cost at home": (xs) => least(xs.filter((x) => x.eligible && x.high != null), (x) => x.high!),
  patient: (xs) => least(xs.filter((x) => x.eligible && x.act), (x) => x.high ?? Infinity),
};

export type Score = {
  /** Different cars it would have named, and per 30 days read. */
  alerts: number;
  perMonth: number;
  /** Named with a check or a cost still open; turned out good; turned out bad. */
  unresolved: number;
  good: number;
  bad: number;
  /** Days it named nothing. */
  quiet: number;
  /** No longer offered the day after it was named. */
  gone: number;
  /** For its first choice: the biggest drop in cost at home that another eligible car brought within 30 days, or null without 30 days to look at. */
  regret: number | null;
};

export function replay(days: ReplayDay[], choose: (xs: ReplayOffer[]) => ReplayOffer | null): Score {
  const read = days.filter((d) => d.read);
  const named = new Map<string, { x: ReplayOffer; at: number }>();
  let quiet = 0;
  for (const d of read) {
    const x = choose(d.offers);
    if (!x) quiet++;
    else if (!named.has(x.id)) named.set(x.id, { x, at: d.day });
  }
  const all = [...named.values()];
  const first = all[0];
  const last = read.at(-1)?.day ?? 0;
  const later = first ? read.filter((d) => d.day > first.at && d.day <= first.at + 30).flatMap((d) => d.offers.filter((o) => o.id !== first.x.id && o.eligible && o.high != null)) : [];
  const next = (at: number) => read.find((d) => d.day > at);
  return {
    alerts: all.length, perMonth: read.length ? Math.round((all.length / read.length) * 300) / 10 : 0,
    unresolved: all.filter(({ x }) => !x.eligible || x.high == null).length, good: all.filter(({ x }) => x.truth === "good").length, bad: all.filter(({ x }) => x.truth === "bad").length, quiet,
    gone: all.filter(({ x, at }) => { const d = next(at); return !!d && !d.offers.some((o) => o.id === x.id); }).length,
    regret: first && first.x.high != null && last >= first.at + 30 ? Math.max(0, first.x.high - Math.min(first.x.high, ...later.map((o) => o.high!))) : null,
  };
}
