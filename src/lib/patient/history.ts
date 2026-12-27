/**
 * What the wait has shown so far (Patient Buyer, 2026-12-27): one short entry a day with the offers he could really have
 * bought, written at the end of a collector run, carried by the PC and stored in the run's report (no SQL). An offer is
 * kept as it stood when it first passed every check, against its own day's typical price, so a falling market doesn't
 * make every new car look special. A day whose pages were mostly refused is unknown, never "no bargains". Until there's
 * enough of it, the answer is that there isn't. Nothing is rebuilt from today's data. Pure.
 */

export type Choice = {
  /** The car: its VIN, or its listing's key. */
  k: string;
  /** What it's compared within: "toyota camry hybrid 2018". */
  c: string;
  /** Dollars, the dealer's fees included, and the typical price that day. */
  p: number;
  t: number;
  /** First passed every check, and first seen (ISO). */
  a: string;
  f: string;
  /** The exceptional-offer pilot would have said something. Recorded only: nothing is sent. */
  q?: true;
};
export type ChoiceDay = { day: string; pages: number; refused: number; offers: Choice[]; /** Promising offers that left before their check finished. */ missed: number };

export const DAYS_KEPT = 120;
const OFFERS_A_DAY = 20;
/** A window counts when this share of its days was really searched. */
const COVERED = 0.8;
const MIN_CHOICES = 10;
const MIN_WINDOWS = 3;
/** "Materially better": this much lower against its own day's typical price. */
const BETTER = 0.05;
const DAY = 86_400_000;

export const dayOf = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const ms = (day: string) => Date.parse(`${day}T12:00:00Z`);
const ratio = (x: Pick<Choice, "p" | "t">) => x.p / x.t;
const searched = (d: ChoiceDay) => d.pages > 0 && d.refused / d.pages < 0.5;

/** The day's entry brought up to date: the same car read again, or on another site, is the same choice, as it first stood. */
export function addDay(log: ChoiceDay[], now: Date, run: { pages: number; refused: number; offers: Choice[]; missed: number }): ChoiceDay[] {
  const day = dayOf(now);
  const first = new Map(log.flatMap((d) => d.offers).map((o) => [o.k, o]));
  const had = log.find((d) => d.day === day);
  const offers = new Map((had?.offers ?? []).map((o) => [o.k, o]));
  for (const o of run.offers) {
    const was = first.get(o.k);
    // A lower price is a better choice than the one kept; the same one again isn't a new opportunity.
    if (!offers.has(o.k)) offers.set(o.k, was ? (ratio(o) < ratio(was) ? { ...o, a: was.a } : was) : o);
  }
  const next: ChoiceDay = { day, pages: (had?.pages ?? 0) + run.pages, refused: (had?.refused ?? 0) + run.refused, offers: [...offers.values()].slice(0, OFFERS_A_DAY), missed: Math.max(had?.missed ?? 0, run.missed) };
  return [...log.filter((d) => d.day !== day), next].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-DAYS_KEPT);
}

const int = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v)) : 0);
const iso = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/** The log as the PC sends it back: well-formed entries only. */
export function cleanDays(raw: unknown): ChoiceDay[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw.slice(-DAYS_KEPT) : []).flatMap((v): ChoiceDay[] => {
    const d = (v ?? {}) as Record<string, unknown>;
    if (typeof d.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.day) || Number.isNaN(ms(d.day)) || seen.has(d.day)) return [];
    seen.add(d.day);
    const offers = (Array.isArray(d.offers) ? d.offers.slice(0, OFFERS_A_DAY) : []).flatMap((y): Choice[] => {
      const o = (y ?? {}) as Record<string, unknown>;
      const [p, t, a, f] = [int(o.p, 500_000), int(o.t, 500_000), iso(o.a), iso(o.f)];
      if (typeof o.k !== "string" || !/^[\w./:-]{1,300}$/.test(o.k) || typeof o.c !== "string" || !/^[a-z0-9 .-]{1,60}$/.test(o.c) || !p || !t || !a || !f) return [];
      return [{ k: o.k, c: o.c, p, t, a, f, ...(o.q === true ? { q: true as const } : {}) }];
    });
    return [{ day: d.day, pages: int(d.pages, 100_000), refused: int(d.refused, 100_000), offers, missed: int(d.missed, 10_000) }];
  });
}

/** The run report has room for this much of it: the oldest whole days go first, never part of one. */
const ROOM = 24_000;
export function fitDays(log: ChoiceDay[]): ChoiceDay[] {
  let out = log;
  while (out.length > 1 && JSON.stringify(out).length > ROOM) out = out.slice(1);
  return out;
}

/** The best offer of this kind that passed every check so far, against its own day's prices: a yardstick, never something to go and buy. */
export function bestSeen(log: ChoiceDay[], kind?: string): (Choice & { day: string }) | null {
  const all = log.flatMap((d) => d.offers.map((o) => ({ ...o, day: d.day }))).filter((o) => !kind || o.c === kind);
  return all.sort((a, b) => ratio(a) - ratio(b) || (a.day < b.day ? -1 : 1))[0] ?? null;
}

export type Patience = {
  /** Days really searched, of the days in the window. */
  covered: number;
  days: number;
  /** How many of the comparable offers he could have bought were at least this good. Null: not enough history. */
  asGood: { n: number; of: number } | null;
  /** Of separate 30-day waits that ended, how many brought a clearly better one. Null: not enough of them. */
  better: { n: number; of: number } | null;
  missed: number;
};

export function patience(log: ChoiceDay[], offer: Pick<Choice, "k" | "c" | "p" | "t">, now: Date, days = 90): Patience {
  const today = ms(dayOf(now));
  const inside = log.filter((d) => ms(d.day) > today - days * DAY && ms(d.day) <= today);
  const seen = inside.filter(searched);
  const same = new Map<string, Choice>();
  for (const o of inside.flatMap((d) => d.offers)) if (o.c === offer.c && o.k !== offer.k && Date.parse(o.a) > today - days * DAY) same.set(o.k, same.has(o.k) && ratio(same.get(o.k)!) <= ratio(o) ? same.get(o.k)! : o);
  const all = [...same.values()];
  const enough = seen.length >= COVERED * days && all.length >= MIN_CHOICES;

  // Separate waits, each with its 30 days over and really searched; days are never shared between two of them.
  const good = new Map(log.filter(searched).map((d) => [ms(d.day), d]));
  let n = 0, of = 0;
  const starts = [...good.keys()].sort((a, b) => a - b);
  for (let at = starts[0]; at !== undefined && at + 30 * DAY <= today;) {
    const start = good.get(at);
    const then = start?.offers.filter((o) => o.c === offer.c) ?? [];
    const after = Array.from({ length: 30 }, (_, k) => good.get(at + (k + 1) * DAY)).filter((d): d is ChoiceDay => !!d);
    if (!then.length || after.length < COVERED * 30) {
      at = starts.find((x) => x > at) as number;
      continue;
    }
    const best = Math.min(...then.map(ratio));
    const had = new Set(then.map((o) => o.k));
    of++;
    if (after.some((d) => d.offers.some((o) => o.c === offer.c && !had.has(o.k) && ratio(o) <= best - BETTER))) n++;
    at = starts.find((x) => x > at + 30 * DAY - 1) as number;
  }
  return { covered: seen.length, days, asGood: enough ? { n: all.filter((o) => ratio(o) <= ratio(offer)).length, of: all.length } : null, better: of >= MIN_WINDOWS ? { n, of } : null, missed: inside.reduce((s, d) => s + d.missed, 0) };
}

/** The longest window there's enough history for, else what's missing. */
export function patienceWords(log: ChoiceDay[], offer: Pick<Choice, "k" | "c" | "p" | "t">, now: Date): string {
  const got = [90, 60, 30].map((d) => patience(log, offer, now, d));
  const p = got.find((x) => x.asGood);
  const waits = got[0].better;
  if (!p) return `Not enough history yet to say how often an offer this good comes up (${got[2].covered} of the last 30 days searched).`;
  return `In the last ${p.days} days (${p.covered} searched), ${p.asGood!.n} of ${p.asGood!.of} comparable offers that passed every check were at least this good against that day's prices.${waits ? ` A clearly better one came within 30 days in ${waits.n} of ${waits.of} separate waits.` : ""}`;
}
