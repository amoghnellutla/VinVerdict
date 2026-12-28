/**
 * Whether a car that passed every check is worth acting on now, or worth waiting past (Patient Buyer, 2026-12-27). It
 * only sorts cars the board already recommends (lib/searches/eligibility): it can't make a pick, and it never tells
 * anyone to buy or to pay a deposit. Three answers:
 *  - keep waiting: it meets the rules and has no clear advantage, or a cost that decides it isn't known;
 *  - request written terms: its advantage survives the high end of its own costs and the low end of the other car's;
 *  - arrange an inspection: the quote he saved for this very VIN is recent and the advantage is still there.
 * Pure.
 */
import { generationOf } from "@/lib/cars/generations";
import { trimKey } from "@/lib/searches/price-model";
import type { Reviewed } from "@/lib/searches/review";
import type { Benchmark } from "./benchmark";
import { beforeTrip, cents, dollars, totalOf, tripCost, tripLimit, type Amount, type Total } from "./money";
import { LOCAL_MILES, type PatientPrefs } from "./prefs";
import type { StateCode } from "@/lib/geo/zip";

/** A saved quote older than this isn't the seller's price today. */
const QUOTE_DAYS = 7;
/** With no local car to beat, the least a price must be under the matched median. A starting point, not a market fact. */
export const ADVANTAGE = { dollars: 1_000, share: 0.07 };
/** The silent pilot: the best 5% of at least this many matched cars. */
export const PILOT = { cars: 100, share: 0.05 };

/** Near enough alike that a dollar on one is a dollar on the other. */
const ALIKE = { miles: 20_000, years: 1 };

export type Action = "wait" | "terms" | "inspect";
export const ACTION_TEXT: Record<Action, string> = { wait: "Keep waiting", terms: "Request written terms", inspect: "Arrange an independent inspection" };

/** A pick with its costs worked out, ready to be set against the others. */
export type Costed = {
  r: Reviewed;
  /** "toyota camry hybrid 2018": one generation of one car. Others are a trade-off, never ranked by price alone. */
  kind: string;
  name: string;
  away: number | null;
  local: boolean;
  lines: Amount[];
  trip: Amount;
  before: Total;
  home: Total;
  /** What a dollar of dealer fee adds once it's taxed as well: 1.066 in New Jersey. */
  feeDollar?: number;
};

export const kindOf = (r: Pick<Reviewed, "car">) => {
  const g = generationOf(r.car.make, r.car.model, r.car.year);
  return `${r.car.make ?? ""} ${r.car.model ?? ""}${r.car.hybrid ? " hybrid" : ""} ${g?.from ?? r.car.year ?? ""}`.toLowerCase().replace(/[^a-z0-9 .-]/g, "").trim();
};

/** `charges`: dollars its ad requires on top (lib/searches/eligibility `PriceStory`). `extra`: other documented costs, such as a repair it needs now. */
export function costed(i: { r: Reviewed; name: string; charges: number; away: number | null; state: StateCode | null; prefs: PatientPrefs; now: Date; extra?: Amount[] }): Costed {
  const lines = [...beforeTrip({ price: i.r.price, car: i.r.car, charges: i.charges, readAt: i.r.lastSeen, state: i.state, prefs: i.prefs, now: i.now }), ...(i.extra ?? [])];
  const trip = tripCost(i.away, i.prefs);
  const taxAt = (charges: number) => beforeTrip({ price: i.r.price, car: { ...i.r.car, fee: undefined, feesIncluded: true }, charges, readAt: i.r.lastSeen, state: i.state, prefs: i.prefs, now: i.now }).filter((l) => /tax/i.test(l.label)).reduce((s, l) => s + l.high, 0);
  return { feeDollar: 1 + (taxAt(1_000) - taxAt(0)) / cents(1_000), r: i.r, kind: kindOf(i.r), name: i.name, away: i.away, local: i.away != null && i.away <= (i.prefs.localMiles ?? LOCAL_MILES), lines, trip, before: totalOf(lines), home: totalOf([...lines, trip]) };
}

export type Advice = {
  action: Action;
  /** "The nearby car is $350 cheaper once delivered." */
  headline: string;
  /** "$14,750 delivered · nearby equivalent $14,400" */
  facts: string;
  /** What would change the answer. */
  change: string;
  /** Each cost in a line, for the open row. */
  costs: { label: string; amount: string; from: string }[];
  total: string;
  /** The strongest thing to say against it. */
  against: string;
  /** Another way to meet the same need: a cheaper trim, another model. */
  other: string | null;
  /** Its miles when he'd be done with it, from his own years and miles; no resale value is guessed. */
  later: string | null;
};

type Age = { miles: number | null; year: number | null };
const age = (x: Costed): Age => ({ miles: x.r.car.miles, year: x.r.car.year });
const alike = (a: Age, b: Age) => a.miles != null && b.miles != null && a.year != null && b.year != null && Math.abs(a.miles - b.miles) <= ALIKE.miles && Math.abs(a.year - b.year) <= ALIKE.years;
/** `b` is no older and has no more miles. */
const noWorse = (a: Age, b: Age) => a.miles != null && b.miles != null && a.year != null && b.year != null && b.miles <= a.miles && b.year >= a.year;
/** The same car, no older, no more miles, and cheaper to get home however both estimates turn out. Its trim earns the other one nothing. */
export const beats = (b: Costed, a: Costed) => a.kind === b.kind && noWorse(age(a), age(b)) && b.home.high != null && b.home.high < a.home.low;

/** The picks in the order to look at them: what to act on first, then as the board ranks them, with a car never above one that plainly beats it. */
export function inOrder<T extends { costed: Costed; advice: Advice }>(xs: T[]): T[] {
  const rank: Record<Action, number> = { inspect: 0, terms: 1, wait: 2 };
  const left = [...xs].sort((a, b) => rank[a.advice.action] - rank[b.advice.action]);
  const out: T[] = [];
  while (left.length) {
    const k = left.findIndex((x) => !left.some((y) => y !== x && beats(y.costed, x.costed)));
    out.push(...left.splice(Math.max(0, k), 1));
  }
  return out;
}

const span = (t: Total) => (t.high == null ? `at least ${dollars(t.low)}` : t.high === t.low ? dollars(t.low) : `${dollars(t.low)} to ${dollars(t.high)}`);
const amountText = (l: Amount) => (l.status === "unknown" ? "Not known" : l.status === "included" ? "In the price" : span(l));
/** What the inspection and the registration may add is the same for both cars: that doubt isn't held against one of them. */
const SHARED = ["Independent inspection", "Tax, title and registration"];
const sharedDoubt = (one: Amount[], two: Amount[]) =>
  SHARED.reduce((s, label) => {
    const [a, b] = [one, two].map((ls) => ls.find((l) => l.label === label && l.status === "added"));
    return s + (a && b ? Math.min(a.high - a.low, b.high - b.low) : 0);
  }, 0);
const lowAgainst = (y: Costed, lines: Amount[]) => y.home.low + sharedDoubt(y.lines, lines);
/** Cheapest by its conservative end; unknown totals last. */
const cheapest = (xs: Costed[]) => [...xs].sort((a, b) => (a.home.high ?? Infinity) - (b.home.high ?? Infinity) || a.home.low - b.home.low)[0] ?? null;

/** The out-the-door price he saved for this car, in cents, while it's recent. */
export function quoteOf(r: Reviewed, now: Date): number | null {
  const t = r.track;
  const age = t ? now.getTime() - Date.parse(t.at) : NaN;
  return t?.quote && (r.vin ?? r.car.vin) && t.status !== "passed" && age >= 0 && age <= QUOTE_DAYS * 86_400_000 ? cents(t.quote) : null;
}

/** `also`: cars held for their price alone, everything else about them checked. One can show a pick is no saving at home; it never makes a pick look good. */
export function advise(i: { car: Costed; picks: Costed[]; also?: Costed[]; bench: Benchmark | null; prefs: PatientPrefs; now: Date }): Advice {
  const { car: x, prefs, bench } = i;
  const cap = prefs.maxHome == null ? null : cents(prefs.maxHome);
  const savings = cents(prefs.minSavings ?? 0);
  const quote = quoteOf(x.r, i.now);
  // A quote is the seller's whole price, tax and fees: only the inspection and the trip come on top.
  const look = x.lines.filter((l) => l.label === "Independent inspection");
  const home: Total = quote == null ? x.home : totalOf([{ label: "Their quote", status: "added", low: quote, high: quote, from: "Saved by you" }, ...look, x.trip]);
  const before: Total = quote == null ? x.before : totalOf([{ label: "Their quote", status: "added", low: quote, high: quote, from: "Saved by you" }, ...look]);
  const same = i.picks.filter((y) => y.r.url !== x.r.url && y.kind === x.kind);
  const held = (i.also ?? []).filter((y) => y.r.url !== x.r.url && y.kind === x.kind && (alike(age(x), age(y)) || noWorse(age(x), age(y))) && y.home.high != null && y.home.high < (home.high ?? Infinity));
  const mine = quote == null ? x.lines : look;
  const others = [...same.filter((y) => alike(age(x), age(y)) || beats(y, x)), ...held];
  const near = cheapest(others.filter((y) => y.local && y.home.high != null));
  const rival = cheapest(others.filter((y) => y.home.high != null));

  const open = (quote == null ? x.lines : []).find((l) => l.status === "unknown") ?? (x.trip.status === "unknown" ? x.trip : null);
  const limit = x.local || before.high == null ? null : tripLimit({ before: before.high, cap, local: near ? lowAgainst(near, mine) : null, savings });
  const over = cap != null && home.low > cap;
  // Measured the hard way: this car's high end against the other's low end.
  const gain = home.high == null || !rival ? null : lowAgainst(rival, mine) - home.high;
  const under = bench ? cents(bench.under) : null;
  const strong = !!bench && bench.solid && under! >= Math.max(cents(ADVANTAGE.dollars), cents(bench.median) * ADVANTAGE.share);

  const enough = home.high != null && !over && (cap == null || home.high <= cap) && (rival ? gain! > 0 && gain! >= savings : strong);
  const action: Action = enough ? (quote != null ? "inspect" : "terms") : "wait";
  // Only the dealer fee is missing: the most it can be with this car still winning, the hard way round.
  const missing = [...mine, x.trip].filter((l) => l.status === "unknown");
  const known = totalOf([...mine, x.trip].filter((l) => l.status !== "unknown")).high!;
  const rooms = [rival ? lowAgainst(rival, mine) - Math.max(cents(1), savings) - known : null, cap == null ? null : cap - known].filter((n): n is number => n != null);
  const room = quote == null && rival && missing.length === 1 && missing[0].label === "Dealer fee" ? Math.floor(Math.min(...rooms) / (x.feeDollar ?? 1) / 100) * 100 : null;
  // Dearer than the other car's high end before the unknown cost is even added.
  const lost = home.high == null && rival ? home.low + sharedDoubt(rival.lines, mine) - rival.home.high! : 0;
  const nearby = (y: Costed) => (y.local ? "nearby" : "other");

  const headline =
    action !== "wait" ? (rival ? `${dollars(gain!)} less than the next car like it, once both are home.` : `${dollars(under!)} under the middle of ${bench!.n} cars like it.`)
      : over ? `It costs ${dollars(home.low - cap!)} more to get home than you want to spend.`
        : limit?.limit != null && limit.limit < 0 ? (limit.by === "local" ? "A nearby car like it wins before the trip is even paid for." : "Your limit is used up before the trip home.")
          : lost > 0 ? `The ${nearby(rival!)} car is at least ${dollars(lost)} cheaper once ${x.local ? "both are home" : "delivered"}.`
          : room != null && room > 0 ? `The dealer fee decides this one: it wins at ${dollars(room)} or less.`
          : room != null ? `Too close to the ${nearby(rival!)} car to call, even with no dealer fee.`
          : home.high == null ? `${open?.label ?? "A cost"} isn't known, and it decides this one.`
            : cap != null && home.high > cap ? `It could cost ${dollars(home.high - cap)} more than you want to spend.`
              : rival && home.low + sharedDoubt(rival.lines, mine) >= rival.home.high! && gain! < 0 ? `The ${nearby(rival)} car is ${dollars(-gain!)} cheaper once ${x.local ? "both are home" : "delivered"}.`
                : rival ? `Too close to the ${nearby(rival)} car to call.`
                  : "It passed every check, but nothing shows its price is unusual.";
  const facts = [`${span(home)}${x.local ? " in all" : " delivered"}`, rival ? `${rival.local ? "nearby equivalent" : "next like it"} ${span(rival.home)}` : "no other car like it has passed the checks"].join(" · ").replace(/^a/, "A");

  const change =
    action === "inspect" ? "Anything the inspection or the papers show. Pay nothing before both."
      : action === "terms" ? "A written quote with charges this estimate doesn't have."
        : limit?.limit != null && limit.limit >= 0 && !(quote == null && x.lines.some((l) => l.status === "unknown"))
          ? limit.by === "local"
            ? `Getting it home for under ${dollars(limit.breakEven!)} would make it the cheaper car${savings > 0 ? `; ${dollars(limit.limit)} or less saves the ${dollars(savings)} you ask for` : ""}.`
            : `Your limit leaves ${dollars(limit.limit)} for getting it home. No nearby car like it has passed the checks, so this is a budget, not a saving.`
          : lost > 0 ? `A price at least ${dollars(lost + savings)} lower.`
          : room != null && room > 0 ? `The dealer fee in writing. At ${dollars(room)} or less, this car ${savings > 0 ? `saves the ${dollars(savings)} you ask for` : "costs less"}.`
          : room != null ? "A lower price, in writing with every fee."
          : open ? `Knowing this: ${open.label.toLowerCase()} (${open.from.toLowerCase()}).`
            : rival ? `A price ${dollars(Math.max(cents(1), savings - gain!))} lower.`
              : bench ? `A price ${dollars(Math.max(cents(ADVANTAGE.dollars), cents(bench.median) * ADVANTAGE.share) - under!)} lower, or more cars to compare it with.` : "More cars like it to compare it with.";

  // The same car in a plainer trim for less: market premiums he didn't ask for earn nothing.
  const trim = trimKey(x.r.car.trim);
  const plainer = same.filter((y) => noWorse(age(x), age(y)) || alike(age(x), age(y))).filter((y) => y.home.high != null && home.high != null && y.home.high < home.low && trimKey(y.r.car.trim) !== trim);
  const model = cheapest(i.picks.filter((y) => y.kind !== x.kind));
  const other = rival && held.includes(rival) ? `The ${nearby(rival)} car is ${rival.name} at ${dollars(cents(rival.r.price))}. It isn't a pick: its asking price is over most similar cars found, though it may cost less once both are home.` : plainer.length
    ? `The ${cheapest(plainer)!.name} costs less in all.${prefs.values.length ? ` You said you'd pay for ${prefs.values.join(", ")}: check which one has it.` : " Its trim is the difference, and you haven't said you'd pay for that."}`
    : model ? `Also passed every check: ${model.name}, ${span(model.home)}. A different car, so that's your call, not a price ranking.` : null;

  const against =
    x.r.car.hybrid && (x.r.car.miles ?? 0) >= 100_000 ? "A clean report says nothing about the hybrid battery at these miles."
      : bench && !bench.solid ? `The price comparison is weak: ${bench.doubts.join("; ")}.`
        : !bench ? "Too few cars like it were found to say what's typical."
          : `Its condition hasn't been seen, and ${bench.n} advertised prices aren't sales.`;

  return {
    action, headline, facts, change, against, other,
    later: prefs.keepYears && prefs.milesPerYear && x.r.car.miles != null ? `After your ${prefs.keepYears} years at ${prefs.milesPerYear.toLocaleString("en-US")} miles it would have about ${(Math.round((x.r.car.miles + prefs.keepYears * prefs.milesPerYear) / 1_000) * 1_000).toLocaleString("en-US")} miles. What it would sell for then isn't known.` : null,
    costs: [...(quote == null ? x.lines : [{ label: "Their out-the-door quote", status: "added" as const, low: quote, high: quote, from: "Saved by you" }, ...look]), x.trip].map((l) => ({ label: l.label, amount: amountText(l), from: l.from })),
    total: `${span(home)}${prefs.reserve ? `, and keep ${dollars(cents(prefs.reserve))} in reserve` : ""}`,
  };
}

/** The one question for the seller, to edit and send himself. */
export function termsQuestion(o: { name: string; vin: string | null; zip: string | null; seller: "dealer" | "private" | null }): string {
  const car = `${o.name}${o.vin ? ` (VIN ${o.vin})` : ""}`;
  return o.seller === "private"
    ? `Hi, is your ${car} still available? If so, what's the lowest cash price, is the title in your name with no loan on it, and is an independent inspection before I pay okay?`
    : `Hi, is the ${car} still available? If so, please send an itemized out-the-door price${o.zip ? ` for ZIP ${o.zip}` : ""}, any conditions on the advertised price, and whether an independent inspection before I pay is okay.`;
}

/** Whether the exceptional-offer pilot would speak up. Recorded for later, never sent (it isn't calibrated). */
export function pilotSays(b: Benchmark | null): boolean {
  return !!b && b.solid && b.n >= PILOT.cars && b.cheaper + 1 <= Math.max(1, Math.floor(b.n * PILOT.share)) && b.under >= Math.max(ADVANTAGE.dollars, b.median * ADVANTAGE.share);
}
