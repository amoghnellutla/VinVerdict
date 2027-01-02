/**
 * "Lower miles + good price": the order of the cars in "Have a look" (2027-01-01). Every list of them goes by this one:
 * the board first drawn and read again, "Ask about your cars", the alert preview and the PDF (./look, lib/assistant).
 * It orders cars that are in the same group already and never decides which group one is in. An order, not a forecast of
 * how long a car lasts.
 *
 *  1. Under 200,000 miles before the rest, a fair price before a dear one, seen in the last day before not.
 *  2. A car that is no older, has no more miles and costs no more than another like it is never below it.
 *  3. Otherwise a score of 0 to 100 with fixed ends (`SCALE`): a car's own score doesn't change with what else was found.
 *  4. A car with nothing to compare its price with gets no score: after the scored ones, by 25,000-mile steps, then cost.
 *  5. Ties go by the car's key, so the order is the same every time.
 * What isn't known is never in a car's favour: a fee nobody stated counts as the most it may be. Pure.
 */
import { mi, usd } from "@/lib/format";
import { capFor, feeIsExact } from "@/lib/deal/fees";
import { kindOf } from "@/lib/patient/policy";
import { lasting } from "@/lib/profile/reliability";
import { asksTooMuch, cleanRecord, HIGH_MILES, lastSeen, LEAD_MILES, mpgOf } from "./place";
import type { Decision } from "./eligibility";
import type { DeepShown } from "./deep-result";
import type { Reviewed } from "./review";

/** Changes whenever a weight or an end of a scale does: a saved order is only as good as the rule that made it. */
export const RANK_VERSION = "2027-01-01";
export const WEIGHT = { miles: 40, yearly: 15, price: 30, cost: 15 } as const;
/**
 * What earns 100 and what earns 0. Set once from the 885 cars his searches held on Jan 1, 2027 (the ends are near their
 * 5th and 95th percentiles), so a day with few cars doesn't stretch them. A saving past 15% earns nothing more: that far
 * under is a reason to check the title (./review `TITLE_RISK_SHARE`), not a better deal.
 */
export const SCALE = { miles: [60_000, HIGH_MILES], yearly: [6_000, 24_000], price: [0.15, -0.1], cost: [7_500, 20_000], /** The same, with the trip, tax and registration in it. */ home: [9_000, 23_000] } as const;
/** Assumed for the order only, where neither the dealer nor a state's law says the most it can be. Never shown as a fee. */
const UNKNOWN_FEE = 1_000;
const BAND = 25_000;
/** Scores this close are as good as equal: in "Check these first" a car whose report is one tap away then comes first (./look). */
export const NEAR_EQUAL = 3;
const STEP = 50;

export type RankIn = { r: Reviewed; decision: Decision; deep?: DeepShown };
export type Ranked = {
  key: string;
  name: string;
  miles: number | null;
  yearly: number | null;
  /** What it costs before taxes, at the most its unknown fee can be. `exact`: every charge is stated. */
  cost: number;
  exact: boolean;
  /** What it costs at home, at the high end, when that's known for every car being ordered: then it stands in for `cost` in the order. */
  home: number | null;
  /** The share under a typical price at that cost; null when there's nothing to compare it with. */
  share: number | null;
  typical: number | null;
  year: number | null;
  kind: string;
  mpg: number | null;
  lasts: number | null;
  /** Its history and title, strongest first: a car isn't put above a better documented one for being a little cheaper. */
  proof: number;
  /** 0 for the cars that come first: high miles, a dear price and an offer not seen today each go later, in that order. */
  tier: number;
  high: boolean;
  /** Each part 0 to 100, or null without a typical price. */
  parts: Record<keyof typeof WEIGHT, number> | null;
  score: number | null;
};

const between = (v: number, [best, worst]: readonly [number, number]) => Math.max(0, Math.min(100, ((worst - v) / (worst - best)) * 100));
/** The four parts at a price this much higher than its own (0: as it is). */
function partsAt(c: Pick<Ranked, "miles" | "yearly" | "cost" | "home" | "share" | "typical">, more = 0): Ranked["parts"] {
  if (c.miles == null || c.share == null || !c.typical) return null;
  return {
    miles: between(c.miles, SCALE.miles), yearly: c.yearly == null ? 0 : between(c.yearly, SCALE.yearly),
    price: between(c.share - more / c.typical, SCALE.price), cost: c.home != null ? between(c.home + more, SCALE.home) : between(c.cost + more, SCALE.cost),
  };
}
const total = (p: NonNullable<Ranked["parts"]>) => (Object.keys(WEIGHT) as (keyof typeof WEIGHT)[]).reduce((s, k) => s + (WEIGHT[k] / 100) * p[k], 0);

/** The most it can cost before taxes. Its price not settled between two sites: the higher one, until the seller says which. */
export function mostCost(r: Reviewed, price: Pick<Decision["price"], "charges" | "unsettled">): { cost: number; exact: boolean } {
  const ask = price.unsettled ? Math.max(r.price, ...r.alsoOn.map((a) => a.price)) : r.price;
  const fee = r.car.fee;
  const known = r.car.seller === "private" || r.car.feesIncluded === true || fee?.source === "included" ? 0 : fee?.amount != null && feeIsExact(fee) ? fee.amount : null;
  return { cost: ask + price.charges + (known ?? capFor(r.car.state ?? null, ask)?.amount ?? UNKNOWN_FEE), exact: known != null && !price.unsettled };
}

function rankOf({ x, key, name, home, brief }: Entry, now: Date, allHome: boolean): Ranked {
  const { r } = x;
  const d = x.decision.behind ? { ...x.decision, ...x.decision.behind } : x.decision;
  const miles = r.car.miles || null;
  const { cost, exact } = mostCost(r, d.price);
  // Under his nationwide policy: what it costs at home against what cars like it cost at home, when there are enough of them.
  const m = r.buyer?.money;
  const typical = m ? (m.comps.strong && m.delivered.high != null ? m.comps.median : null) : r.tier && r.typical ? r.typical : null;
  const high = miles == null || miles >= HIGH_MILES;
  const c = { miles, yearly: r.perYear, cost, home: allHome ? home : null, typical, share: !typical ? null : m ? (typical - m.delivered.high!) / typical : ((r.below ?? 0) - (cost - r.cost)) / typical };
  const parts = partsAt(c);
  return {
    ...c, key, name, exact, high, parts, score: parts && total(parts), year: r.car.year, kind: kindOf(r), mpg: brief ? null : mpgOf(r)?.low ?? null, lasts: lasting(r.car),
    proof: (cleanRecord(d) ? 2 : 0) + (d.title.state === "record" || d.title.state === "summary" ? 1 : 0),
    tier: (high ? 4 : 0) + (asksTooMuch(r, d) ? 2 : 0) + (lastSeen(x, now).there ? 0 : 1),
  };
}

/** `brief`: only placed and counted, so what just the order needs isn't looked up. */
type Entry = { brief?: boolean; x: RankIn; key: string; name: string; /** Dollars at home, high end; null when something in it isn't known. */ home: number | null };
/** Every car on one basis: what it costs at home when that's known for all of them, what it costs before taxes when it isn't. */
export const rankAll = (xs: Entry[], now: Date): Ranked[] => xs.map((x) => rankOf(x, now, xs.every((y) => y.brief || y.home != null)));

/** The same model and generation, or another that's known to last as long and burn no more. */
const comparable = (a: Ranked, b: Ranked) => a.kind === b.kind || (a.lasts != null && b.lasts != null && a.lasts >= b.lasts && a.mpg != null && b.mpg != null && a.mpg >= b.mpg);
/** `a` is no worse in any way that counts and better in one. Unknown miles or years never win. */
export const clearlyBetter = (a: Ranked, b: Ranked): boolean =>
  comparable(a, b) && a.miles != null && b.miles != null && a.year != null && b.year != null && a.proof >= b.proof && a.year >= b.year && a.miles <= b.miles && a.cost <= b.cost && (a.home ?? 0) <= (b.home ?? 0)
  && (a.miles < b.miles || a.cost < b.cost || a.year > b.year || a.proof > b.proof);

const band = (c: Ranked) => (c.miles == null ? Infinity : Math.floor(c.miles / BAND));
const byScore = (a: Ranked, b: Ranked) =>
  (b.score != null ? 1 : 0) - (a.score != null ? 1 : 0)
  || (a.score != null && b.score != null ? b.score - a.score : (band(a) === band(b) ? 0 : band(a) - band(b)) || a.cost - b.cost)
  || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** The cars in order. The same cars give the same order whatever order they came in. */
export function inLookOrder<T extends { rank: Ranked }>(rows: T[]): T[] {
  const out: T[] = [];
  const tiers = [...new Set(rows.map((x) => x.rank.tier))].sort((a, b) => a - b);
  for (const t of tiers) {
    const left = rows.filter((x) => x.rank.tier === t).sort((a, b) => byScore(a.rank, b.rank));
    // "Clearly better" can't go in a circle: each step has no more miles and costs no more. So one of them is always free.
    while (left.length) {
      const k = left.findIndex((x) => !left.some((y) => y !== x && clearlyBetter(y.rank, x.rank)));
      out.push(...left.splice(Math.max(0, k), 1));
    }
  }
  return out;
}

/** Near enough in miles and age for a sentence to set two cars side by side. */
const PAIR_YEARS = 2;
const near = (x: number, to: number) => Math.round(x / to) * to;
/** The next car down that this one can fairly be set beside: in the same part of the list, the same kind, both with every charge stated, close in age. */
export const nextLike = <T extends { rank: Ranked }>(rows: T[], k: number): T | null => {
  const a = rows[k].rank;
  return a.miles == null || !a.exact || a.year == null ? null
    : rows.slice(k + 1).find(({ rank: b }) => b.tier === a.tier && (b.score == null) === (a.score == null) && b.kind === a.kind && b.exact && b.miles != null && b.year != null && Math.abs(b.year - a.year!) <= PAIR_YEARS) ?? null;
};

/** "32,000 fewer miles for $450 more than the next comparable option.", from two cars on the list. Null when they barely differ, or when the figures alone say the other one is better. */
export function pairWords(a: Ranked, b: Ranked): string | null {
  const miles = near(b.miles! - a.miles!, 1_000);
  const money = near(a.cost - b.cost, 50);
  const than = "than the next comparable option";
  const fewer = `${Math.abs(miles).toLocaleString("en-US")} ${miles > 0 ? "fewer" : "more"} miles`;
  // No fewer miles and no cheaper: only its year is left to say for it.
  if (miles <= 0 && money >= 0) return a.year! > b.year! ? `${a.year! - b.year!} year${a.year! - b.year! === 1 ? "" : "s"} newer ${than}, with ${miles ? fewer : "about the same miles"}${money ? `, for ${usd(money)} more` : ""}.` : null;
  if (!miles) return `${usd(-money)} less ${than}, with about the same miles.`;
  if (!money) return `${fewer} at about the same price as the next comparable option.`;
  return miles < 0 ? `${usd(-money)} less ${than}, for ${fewer}.` : money > 0 ? `${fewer} for ${usd(money)} more ${than}.` : `${fewer} and ${usd(-money)} less ${than}.`;
}

/** How much dearer it could get before the other car takes its place, to the next $50; null when no price would do it. */
export function flipAt(a: Ranked, b: Ranked): number | null {
  if (a.tier !== b.tier || a.score == null || b.score == null) return null;
  for (let more = STEP; more <= 5_000; more += STEP) {
    const dearer = { ...a, cost: a.cost + more, home: a.home == null ? null : a.home + more };
    if (!clearlyBetter(dearer, b) && total(partsAt(a, more)!) < b.score) return more;
  }
  return null;
}

/** Why it's above the car under it, and what would change that: the open row's "Why this order?". `report`: its history report has a link on the row. */
export function orderWords(rows: { rank: Ranked }[], k: number, report = false): string {
  const a = rows[k].rank;
  const next = rows[k + 1]?.rank;
  const basis = a.parts ? `Ordered by miles (40%), price against cars like it (30%), miles a year (15%) and ${a.home != null ? "cost at home" : "total price"} (15%).`
    : "Too few similar cars to score its price, so it goes by miles, then cost.";
  if (!next) return `${basis} It's the last one here.`;
  const who = `the next one, ${next.name}${next.miles != null ? ` at ${mi(next.miles)}` : ""}`;
  if (next.tier !== a.tier) {
    const gap = next.high && !a.high ? `has ${HIGH_MILES.toLocaleString("en-US")} miles or more` : (next.tier & 2) > (a.tier & 2) ? "asks too much" : "hasn't been seen in the last day";
    return `${basis} It's above ${who}, because that one ${gap}.`;
  }
  if (clearlyBetter(a, next)) {
    const flip = flipAt(a, next);
    return `${basis} It's above ${who}: no older, no more miles and no dearer.${flip ? ` A price ${usd(flip)} higher would swap them.` : ""}`;
  }
  if (a.score != null && next.score != null && a.score < next.score) {
    // Only "Check these first" puts a lower score above a higher one: for a report at hand, or because the other has too many miles for that list.
    if (report && next.score - a.score <= NEAR_EQUAL) return `${basis} It and ${who}, score about the same: this one's history report is a tap away.`;
    return a.miles! <= LEAD_MILES && next.miles! > LEAD_MILES ? `${basis} It's above ${who}, because that one has more than ${LEAD_MILES.toLocaleString("en-US")} miles.` : basis;
  }
  const flip = flipAt(a, next);
  return `${basis} ${flip ? `If its price went up ${usd(flip)}, ${who}, would come first.` : `It's above ${who}.`}`;
}
