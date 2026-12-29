/**
 * What Best so far shows (the owner, 2026-12-26: "verify before showing any recommendation"). One place turns the
 * shared decisions (lib/searches/eligibility `decide`) into the board: the picks in their one order with every word
 * their rows need, each other car counted once, and what couldn't be read. Pure: opening a row asks for nothing more.
 *
 * - Only a car whose decision is "best" gets a row. No other car is named here: those are on the held page.
 * - The order is `bestAcross`'s, then what's worth acting on now goes first and no car stands above one that plainly beats
 *   it at home (lib/patient/policy `inOrder`). Each "why it ranks here" is worked out from that order, never the other way round.
 * - A source that failed is said as that. Cars that couldn't be checked are never called turned down.
 */
import { listingFill } from "./car-options";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { carName } from "@/lib/deal/market";
import { mi, usd } from "@/lib/format";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { zipToState } from "@/lib/geo/zip";
import { benchmark, type Benchmark } from "@/lib/patient/benchmark";
import { bestSeen, patienceWords, type ChoiceDay } from "@/lib/patient/history";
import { ACTION_TEXT, advise, beats, costed, inOrder, termsQuestion, type Advice, type Costed } from "@/lib/patient/policy";
import type { PatientPrefs } from "@/lib/patient/prefs";
import { held, withPolicy } from "@/lib/profile/decide";
import type { BuyerPolicy } from "@/lib/profile/policy";
import { DECISION_TEXT } from "@/lib/verdict/analyst";
import { bestAcross, boardGroups, decideAll, type BestCar, type BoardContext, type Grouped } from "./best";
import { carReport } from "./car-report";
import type { DeepOf } from "./deep-lookup";
import { confirmedWords, POLICY, type Outcome } from "./eligibility";
import type { SavedSearch } from "./match";
import type { Reviewed } from "./review";
import { listingKey, reportHref } from "./run-view";
import { holdsUntil } from "./until";

export type BoardItem = { search: { id: number; name: string }; reviewed: Reviewed[]; zip: string | null };

/** One pick: its closed row, and the three lines and links its "Deep Check" opens. */
export type PickRow = {
  key: string;
  name: string;
  money: string;
  /** "est. NJ total", else what the price is. */
  moneyNote: string;
  /** "84,200 mi · about 30 miles away" (the distance only when it's known). */
  facts: string;
  /** When its offer was last read, and the last moment it's still a pick if nothing new is read (`holdsUntil`). */
  checkedAt: string;
  until: string;
  reason: string;
  lines: { label: string; text: string }[];
  /** The question for the seller, to copy (VinVerdict never sends it), and its button's words. */
  message: string;
  asks: string;
  report: string;
  pdf: string;
  url: string;
  /** What "Paste in VinVerdict" puts in the checker's box. */
  fill: string;
  /** Whether it's worth acting on now, and what it costs at home (lib/patient/policy). */
  patient?: Advice & { question: string | null; market: string; history: string | null };
};

export type BoardView = {
  picks: PickRow[];
  /** When any search last read a listing (null when none has), and when this was worked out. */
  updatedAt: string | null;
  builtAt: string;
  /** Every car once, by its outcome. */
  counts: Record<Outcome, number>;
  total: number;
  /** The first time any of these cars was found ("Dec 6"). */
  since: string | null;
  /** What couldn't be read, in whole sentences. Empty when everything was. */
  coverage: string[];
  /** The best offer that passed every check since the log began, when it isn't a pick now: a yardstick only. */
  seen: string | null;
  groups: ReturnType<typeof boardGroups>;
  /** The picks in the ranking's own order, before what to do now moves any (lib/profile/view reads it). */
  ranked: BestCar[];
};

const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** A car's place, distance and out-the-door cost for the buyer's ZIP. */
export function placeAndCost(r: Reviewed, zip: string | null) {
  const state = zip ? zipToState(zip) : null;
  const home = zip ? zipPoint(zip) : null;
  const otdAt = (price: number) =>
    state && r.car.year ? { state, ...outTheDoor({ state, price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }) } : null;
  return {
    place: [r.car.city, r.car.state].filter(Boolean).join(", "),
    away: home && r.car.lat != null && r.car.lng != null ? milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) : null,
    otdAt,
  };
}

/** The other found listings of a car's VIN, in any search. */
export function twinsOf(items: { reviewed: Reviewed[] }[], r: Reviewed): Reviewed[] {
  const id = (r.vin ?? r.car.vin ?? "").toUpperCase();
  return id ? items.flatMap((i) => i.reviewed).filter((t) => t !== r && t.url !== r.url && (t.vin ?? t.car.vin ?? "").toUpperCase() === id) : [];
}

const heavy = (x: BestCar) => x.r.perYear != null && x.r.perYear > HEAVY_USE_PER_YEAR;
const TIER = { great: "the lowest 1%", good: "the lowest quarter", fair: "the middle half", overpay: "the highest quarter" } as const;
const againstTypical = (x: BestCar) => (x.r.below == null ? "not known" : x.r.below >= 0 ? `${usd(x.r.below)} under` : `${usd(-x.r.below)} over`);
const perYear = (x: BestCar) => x.r.perYear?.toLocaleString("en-US") ?? "not stated";

/** What `bestAcross` ranks picks by, in its order, with each point's value in words. */
const POINTS: { topic: string; rank: (x: BestCar) => number; value: (x: BestCar) => string }[] = [
  { topic: "the deep check's answer", rank: (x) => (x.deep?.decision === "strong" ? 0 : x.deep?.decision === "closer-look" ? 1 : 2), value: (x) => (x.deep ? `"${DECISION_TEXT[x.deep.decision]}"` : "none") },
  { topic: "miles a year", rank: (x) => (heavy(x) ? x.r.perYear! : 0), value: perYear },
  { topic: "price among similar cars", rank: (x) => (x.r.tier === "great" ? 0 : x.r.tier === "good" ? 1 : 2), value: (x) => (x.r.tier ? TIER[x.r.tier] : "not known") },
  { topic: "price against a typical one", rank: (x) => -(x.r.below ?? -Infinity), value: againstTypical },
];

/**
 * Why the car at `i` has its place, from the first point that sets it apart from its neighbour in the list. When that
 * point says the opposite of the order (the ranking changed and this didn't), no reason is claimed.
 */
export function rankWords(best: BestCar[], i: number): string {
  if (best.length === 1) return "The only car that has passed every check so far.";
  const other = i === 0 ? 1 : i - 1;
  const [a, b] = i === 0 ? [best[0], best[1]] : [best[other], best[i]];
  const p = POINTS.find((x) => x.rank(a) !== x.rank(b));
  if (!p) return `Level with number ${other + 1} on every ranking point.`;
  if (p.rank(a) > p.rank(b)) return "Ordered by the deep check's answer, miles a year, then price.";
  return `${i === 0 ? "Ahead of" : "Behind"} number ${other + 1} on ${p.topic}: ${p.value(best[i])} against ${p.value(best[other])}.`;
}

/** The same for picks put in order by lib/patient/policy: what that order went by first, else the board's own reason. */
function planWords(plans: Planned[], i: number): string {
  if (plans.length > 1) {
    const o = i === 0 ? 1 : i - 1;
    const [me, it] = [plans[i], plans[o]];
    const [up, down] = i === 0 ? [me, it] : [it, me];
    const side = `${i === 0 ? "Ahead of" : "Behind"} number ${o + 1}`;
    if (me.advice.action !== it.advice.action) return `${side} on what to do now: "${ACTION_TEXT[me.advice.action]}" against "${ACTION_TEXT[it.advice.action]}".`;
    if (beats(up.costed, down.costed)) return `${side}: number ${i === 0 ? 1 : o + 1} is the same car, no older, with no more miles, and costs less to get home.`;
  }
  const words = rankWords(plans.map((p) => p.best), i);
  return words.startsWith("Ordered by") ? "Ordered by what to do now, the deep check's answer, miles a year, then price." : words;
}

const sentence = (t: string) => `${t.replace(/\.$/, "")}.`;

/** The dated history and title as the decision gives them, whole, then what nobody has said. */
function historyWords(x: BestCar): string {
  const unknown = [x.decision.use.labels.length ? null : "prior use", x.r.car.hybrid === true ? "battery health" : null].filter(Boolean);
  return [sentence(x.decision.accident.text), sentence(x.decision.title.text), unknown.length ? `Not known: ${unknown.join(", ")}.` : null].filter(Boolean).join(" ");
}

/** One plain fact about its price, for the closed row. */
function reasonWords(r: Reviewed): string {
  const below = r.below == null ? 0 : Math.round(r.below);
  if (below > 0) return `About ${usd(below)} under a typical price for its year and miles.`;
  if (below < 0) return `About ${usd(-below)} over a typical price for its year and miles.`;
  return "At a typical price for its year and miles.";
}

function pickRow(best: BestCar[], i: number, items: BoardItem[], now: Date, stillBest: (at: Date) => boolean, plans: Planned[] | null): PickRow {
  const x = best[i];
  const plan = plans?.[i];
  const { r, decision: d } = x;
  const f = placeAndCost(r, items.find((y) => y.search.id === x.search.id)?.zip ?? null);
  const otd = f.otdAt(r.price);
  const report = reportHref(r);
  // The only earlier state kept for a found car is its price history.
  const cut = r.drop != null && r.drop >= 100 ? `The asking price came down ${usd(r.drop)} since it was first seen on ${shortDay(r.prices[0]?.at ?? r.firstSeen)}.` : null;
  const next = r.car.seller === "private" ? "Ask the seller to show the title in their name, then get an independent inspection before paying" : d.action;
  return {
    key: (r.vin ?? r.car.vin ?? listingKey(r.url)).toUpperCase(),
    name: carName(r.car) || "This car",
    money: usd(otd ? otd.total : r.cost),
    moneyNote: otd ? `est. ${otd.state} total` : r.cost !== r.price ? "with the dealer fee" : "asking",
    facts: [r.car.miles != null ? mi(r.car.miles) : null, f.away != null ? `${aboutMiles(f.away)} away` : null].filter(Boolean).join(" · "),
    checkedAt: d.confirmedAt,
    until: holdsUntil(now, stillBest, POLICY.offerHours),
    reason: reasonWords(r),
    lines: [
      cut ? { label: "What changed?", text: cut } : { label: i === 0 && best.length > 1 ? "Why it ranks first" : "Why it ranks here", text: plans ? planWords(plans, i) : rankWords(best, i) },
      { label: "History", text: historyWords(x) },
      { label: "Next step", text: sentence(next) },
    ],
    message: carReport({ r, decision: d, twins: twinsOf(items, r), otd, now }).message,
    asks: r.car.seller === "private" ? "Copy seller question" : "Copy dealer question",
    report,
    pdf: `${report}&print=quick`,
    url: r.url,
    fill: listingFill(r),
    ...(plan ? { patient: { ...plan.advice, question: plan.advice.action === "terms" ? termsQuestion({ name: carName(r.car) || "car", vin: r.vin ?? r.car.vin ?? null, zip: plan.zip, seller: r.car.seller === "private" ? "private" : "dealer" }) : null, market: plan.market, history: plan.history } } : {}),
  };
}

type Planned = { best: BestCar; costed: Costed; advice: Advice; zip: string | null; market: string; history: string | null };

/** "Against 24 cars like it (asking prices, 9 sellers, read since Dec 14): the middle one asks $13,900." */
function marketWords(b: Benchmark | null): string {
  if (!b) return "Fewer than 8 cars like it have been found, so nothing is said about a typical price.";
  return `${b.n} cars like it from ${b.sellers} seller${b.sellers === 1 ? "" : "s"}, read since ${shortDay(b.oldest)}: the middle one asks ${usd(b.median)}${b.withFees ? " with fees" : ""}, half are ${usd(b.low)} to ${usd(b.high)}. Asking prices your searches found, cheapest first, not the whole market. It can't see ${b.blind.join(", ")}.${b.doubts.length ? ` Weak because ${b.doubts.join(" and ")}.` : ""}`;
}

/** Every pick with its cost at home and what to do about it, in the order to look at them. */
function planPicks(i: BoardInput, best: BestCar[], decided: Grouped[], rows: Reviewed[]): Planned[] {
  const { prefs, choices } = i.patient!;
  const cost = (x: Pick<Grouped, "search" | "r" | "decision">) => {
    const zip = i.items.find((y) => y.search.id === x.search.id)?.zip ?? null;
    return { zip, c: costed({ r: x.r, name: carName(x.r.car) || "This car", charges: x.decision.price.charges, away: placeAndCost(x.r, zip).away, state: zip ? zipToState(zip) : null, prefs, now: i.now }) };
  };
  const all = best.map((x) => ({ x, ...cost(x) }));
  // Held for its price alone: still what the pick has to beat once both are home.
  const also = decided.filter((x) => x.decision.code === "overpriced" && x.decision.checks.every((c) => c.id === "price" || c.status === "ok" || c.status === "na")).map((x) => cost(x).c);
  const picks = all.map((a) => a.c);
  return inOrder(all.map(({ x, zip, c }) => {
    const bench = benchmark(x.r, rows);
    const typical = x.r.typical;
    return {
      best: x, costed: c, zip, market: marketWords(bench), advice: advise({ car: c, picks, also, bench, prefs, now: i.now }),
      history: typical && choices.length ? patienceWords(choices, { k: (x.r.vin ?? x.r.car.vin ?? listingKey(x.r.url)).toUpperCase(), c: c.kind, p: x.r.cost, t: typical }, i.now) : null,
    };
  }));
}

/** The strongest offer the log holds that isn't a pick now: what waiting has shown is possible, never a car to go and get. */
function seenWords(choices: ChoiceDay[], picks: Set<string>): string | null {
  const b = bestSeen(choices);
  if (!b || picks.has(b.k)) return null;
  return `Strongest offer that has passed every check since ${shortDay(`${choices[0].day}T12:00:00Z`)}: ${usd(b.p)}, ${Math.round((1 - b.p / b.t) * 100)}% under a typical price, on ${shortDay(`${b.day}T12:00:00Z`)}. It's a yardstick: that one is no longer a pick.`;
}

/** What couldn't be read: a search, the deep checks, NHTSA, or no search read a listing within a pick's time limit. */
function coverageOf(i: BoardInput, last: string | null): string[] {
  const active = i.searches.filter((s) => s.active);
  const lost = active.filter((s) => !i.items.some((x) => x.search.id === s.id)).length;
  const withVin = i.items.flatMap((x) => x.reviewed).filter((r) => r.vin ?? r.car.vin);
  return [
    lost ? `${lost} of your ${active.length} active search${active.length === 1 ? "" : "es"} couldn't be read, so ${lost === 1 ? "its" : "their"} cars aren't counted here.` : null,
    i.deepRead ? null : "The saved deep checks couldn't be read just now, and every pick needs one.",
    withVin.length && withVin.every((r) => r.vinStatus === "no-answer") ? "NHTSA's VIN lookup isn't answering, so no car can be matched to its VIN right now." : null,
    last && i.now.getTime() - Date.parse(last) >= POLICY.offerHours * 3_600_000 ? `No search has read a listing since ${confirmedWords(last)}, so no offer can be confirmed.` : null,
  ].filter((t): t is string => !!t);
}

export type BoardInput = {
  searches: Pick<SavedSearch, "id" | "active">[];
  items: BoardItem[];
  deepOf: DeepOf;
  /** Whether the stored deep checks could be read at all. */
  deepRead: boolean;
  rules?: BoardContext["rules"];
  now: Date;
  /** His patient-buyer settings and the log of past choices; without them the picks are listed as before. */
  patient?: { prefs: PatientPrefs; choices: ChoiceDay[] };
  /** His nationwide policy, while it's on (lib/profile/policy `policyFor`): every decision here is made under it. */
  policy?: BuyerPolicy | null;
};

/** The same lists with only this car's own rows and its copies: all that its decision reads. */
const sameCar = (items: BoardItem[], r: Reviewed): BoardItem[] => {
  const vin = (r.vin ?? r.car.vin ?? "").toUpperCase();
  return items.map((x) => ({ ...x, reviewed: x.reviewed.filter((y) => y.url === r.url || (!!vin && (y.vin ?? y.car.vin ?? "").toUpperCase() === vin)) }));
};

export function boardView(i: BoardInput): BoardView {
  const ctx = withPolicy(i.policy, { now: i.now, rules: i.rules });
  const decideAt = (items: BoardItem[], at: Date) => decideAll(items, i.deepOf, { ...ctx, now: at }).map((x) => (i.policy ? { ...x, decision: held(i.policy, x.decision) } : x));
  // Every pick: a list cut short would make the header's count and the rows disagree.
  const decided = decideAt(i.items, i.now);
  const ranked = bestAcross(i.items, Infinity, i.deepOf, ctx, decided);
  const groups = boardGroups(i.items, i.deepOf, ctx, decided);
  const rows = i.items.flatMap((x) => x.reviewed);
  // The patient buyer's order is for his old searches: under the buyer policy the policy's own order stands.
  const plan = i.patient && !i.policy ? planPicks(i, ranked, decided, rows) : null;
  const best = plan ? plan.map((p) => p.best) : ranked;
  const last = rows.map((r) => r.lastSeen).sort().at(-1) ?? null;
  const first = rows.map((r) => r.firstSeen).sort()[0];
  return {
    picks: best.map((x, k) => pickRow(best, k, i.items, i.now, (at) => bestAcross(sameCar(i.items, x.r), Infinity, i.deepOf, { ...ctx, now: at }, decideAt(sameCar(i.items, x.r), at)).length > 0, plan)),
    updatedAt: last,
    builtAt: i.now.toISOString(),
    counts: groups.counts,
    total: Object.values(groups.counts).reduce((a, b) => a + b, 0),
    since: first ? shortDay(first) : null,
    coverage: coverageOf(i, last),
    seen: i.patient?.choices.length ? seenWords(i.patient.choices, new Set(ranked.map((x) => (x.r.vin ?? x.r.car.vin ?? listingKey(x.r.url)).toUpperCase()))) : null,
    groups,
    ranked,
  };
}

/** "412 waiting on a check, 30 need review, 460 excluded, 23 taken down or not confirmed lately": the cars that aren't picks. */
export function heldWords(c: BoardView["counts"]): string {
  const n = (k: number) => k.toLocaleString("en-US");
  return `${n(c.checking)} waiting on a check, ${n(c.review)} need${c.review === 1 ? "s" : ""} review, ${n(c.excluded)} excluded, ${n(c.unavailable)} taken down or not confirmed lately`;
}
