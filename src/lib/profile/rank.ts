/**
 * The order of the cars the decision already calls best, exactly as the policy lists its keys: reliability group, combined
 * MPG, cash price, how long it's likely to last, miles, five-year cost, then the offer's id (the owner's profile, section 6).
 * It ranks and never judges: a car that isn't best has no place here, and `promising` only says what to look into first.
 *
 * Two ranges that overlap are equal at that key and the next one decides. "Overlaps" alone would go in circles (A ties B, B
 * ties C, A beats C), so each key splits the cars into steps: first every car that no other car certainly beats, then the
 * same among the rest, and the next key only orders cars within a step. That's one total order whatever order they arrive
 * in, and a car that's certainly better at a key is never below one it beats there with the same earlier steps. Pure.
 */
import { usd } from "@/lib/format";
import type { BuyerPolicy, RankKey } from "./policy";
import { TYPICAL_LIFE, YEARLY_MILES, YEARS } from "./rates";
import { GROUPS, GROUP_TEXT, type Group } from "./reliability";
import type { Range } from "./types";

/** How far five more years take it, against the miles a typical car was driven: never a number of miles left. */
export type LifeBand = "inside" | "passes" | "past";
const BANDS: LifeBand[] = ["inside", "passes", "past"];
export const BAND_TEXT: Record<LifeBand, string> = {
  inside: "five more years stay within the miles a typical car is driven", passes: "five more years take it past the miles a typical car is driven", past: "it's already past the miles a typical car is driven",
};
/** Null without its miles, or with a doubt about them: a band needs support. */
export function lifeBand(miles: number | null, yearly: number | null, doubted = false): LifeBand | null {
  if (miles == null || doubted) return null;
  return miles > TYPICAL_LIFE.miles ? "past" : miles + (yearly ?? YEARLY_MILES.base) * YEARS > TYPICAL_LIFE.miles ? "passes" : "inside";
}

export type RankInput = {
  /** The offer's own stable id: the last word. */
  id: string;
  name: string;
  reliability: Group;
  mpg: number | null;
  cash: Range | null;
  life: LifeBand | null;
  miles: number | null;
  /** The middle case of its five years. */
  fiveYear: Range | null;
};

type Span = { low: number; high: number } | null;
const exact = (n: number | null): Span => (n == null ? null : { low: n, high: n });
const open = (x: Range | null): Span => (x ? { low: x.low, high: x.high ?? Infinity } : null);
/** Each key as a span where less is better; null (not known) comes after everything known. */
const KEYS: Record<RankKey, (c: RankInput) => Span> = {
  reliability: (c) => exact(GROUPS.indexOf(c.reliability)),
  combined_mpg: (c) => exact(c.mpg == null ? null : -c.mpg),
  cash_price: (c) => open(c.cash),
  remaining_life: (c) => exact(c.life ? BANDS.indexOf(c.life) : null),
  odometer: (c) => exact(c.miles),
  five_year_cost: (c) => open(c.fiveYear),
};

/** The steps at one key: each holds every remaining car that no other remaining car certainly beats. */
function steps<T extends RankInput>(cars: T[], key: RankKey): T[][] {
  const known = cars.map((c) => ({ c, s: KEYS[key](c) }));
  let left = known.filter((x): x is { c: T; s: NonNullable<Span> } => x.s != null).sort((a, b) => a.s.low - b.s.low);
  const out: T[][] = [];
  while (left.length) {
    const top = left.reduce((m, x) => Math.min(m, x.s.high), Infinity);
    out.push(left.filter((x) => x.s.low <= top).map((x) => x.c));
    left = left.filter((x) => x.s.low > top);
  }
  const unknown = known.filter((x) => x.s == null).map((x) => x.c);
  return unknown.length ? [...out, unknown] : out;
}

type Placed<T> = { car: T; /** Its step at each key it got to. */ path: number[] };
function place<T extends RankInput>(cars: T[], keys: RankKey[], path: number[] = []): Placed<T>[] {
  if (cars.length < 2 || !keys.length) return [...cars].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((car) => ({ car, path }));
  return steps(cars, keys[0]).flatMap((group, k) => place(group, keys.slice(1), [...path, k]));
}

export type Ranking<T> = {
  order: T[];
  /** The key that put the winner over the runner-up; null when nothing measured separates them. */
  decidedBy: RankKey | null;
  /** The car with the lowest five-year cost its evidence supports, when it isn't the winner. */
  cheapest: { car: T; text: string } | null;
  /** What could change the choice, a sentence each. */
  reverse: string[];
};

const span = (x: Range) => (x.high == null ? `at least ${usd(x.low)}` : x.low === x.high ? usd(x.low) : `${usd(x.low)} to ${usd(x.high)}`);

function reversal(key: RankKey | null, a: RankInput, b: RankInput): string {
  switch (key) {
    case "reliability": return `${b.name} is behind on evidence (${GROUP_TEXT[b.reliability].toLowerCase()}): records that settle it could put it first.`;
    case "combined_mpg": return b.mpg == null ? `${b.name}'s combined MPG isn't confirmed; ${a.mpg != null ? `over ${a.mpg}` : "a confirmed figure"} would put it first.` : `${b.name} gets ${b.mpg} MPG against ${a.mpg}: only a different confirmed version of either car changes that.`;
    case "cash_price": return b.cash ? `${b.name} at under ${usd(a.cash!.low)} cash, fees in and in writing, would be first.` : `A cash price in writing for ${b.name} under ${usd(a.cash!.low)} would put it first.`;
    case "remaining_life": return b.life ? `${b.name} is ranked lower because ${BAND_TEXT[b.life]}; a yearly mileage lower than assumed could change that.` : `${b.name}'s confirmed miles could put it first.`;
    case "odometer": return b.miles == null ? `${b.name}'s confirmed miles could put it first.` : `They're level until miles: ${a.miles!.toLocaleString("en-US")} against ${b.miles.toLocaleString("en-US")}. A dashboard photo that says otherwise would change it.`;
    case "five_year_cost": return `Five-year cost decides it, so an insurance quote or a repair of more than ${usd(Math.max(1, (b.fiveYear?.low ?? 0) - (a.fiveYear?.high ?? 0)))} could change it.`;
    default: return `Nothing measured separates ${a.name} and ${b.name}: either could be first.`;
  }
}

/**
 * The car with the lowest five-year cost its evidence supports, when it isn't `win`, and how sure that is. Said beside the
 * winner, never instead of it. Supported: its top is known. The least it could be at its most, then at its least, then by id.
 */
export function cheapestToOwn<T extends Pick<RankInput, "id" | "name" | "fiveYear">>(win: T, cars: T[]): { car: T; text: string } | null {
  const least = cars.filter((c) => c.fiveYear?.high != null).sort((x, y) => x.fiveYear!.high! - y.fiveYear!.high! || x.fiveYear!.low - y.fiveYear!.low || (x.id < y.id ? -1 : 1))[0];
  if (!least || least === win) return null;
  return {
    car: least,
    text: win.fiveYear?.high == null ? `${least.name} has the lowest five-year cost that's worked out, ${span(least.fiveYear!)} before insurance; ${win.name}'s has no top yet.`
      : least.fiveYear!.high! < win.fiveYear.low ? `${least.name} costs less over five years: ${span(least.fiveYear!)} against ${span(win.fiveYear)}, before insurance.`
        : `${least.name} may cost less over five years, but the two overlap: ${span(least.fiveYear!)} against ${span(win.fiveYear)}, before insurance.`,
  };
}

/** `cars`: only the ones the decision calls best. */
export function rankCars<T extends RankInput>(cars: T[], policy: Pick<BuyerPolicy, "ranking">): Ranking<T> {
  const placed = place(cars, policy.ranking);
  const order = placed.map((p) => p.car);
  if (order.length < 2) return { order, decidedBy: null, cheapest: null, reverse: order.length ? ["No other car has passed every check: the next one that does could be better."] : [] };
  const [a, b] = placed;
  const at = a.path.findIndex((k, n) => k !== b.path[n]);
  const decidedBy = at < 0 ? null : policy.ranking[at];
  const win = order[0];
  const cheapest = cheapestToOwn(win, order);
  return { order, decidedBy, cheapest, reverse: [reversal(decidedBy, win, order[1]), ...(cheapest && cheapest.car !== order[1] ? [`Ranking by five-year cost first would favor ${cheapest.car.name}.`] : [])] };
}

export type HeldInput = RankInput & { /** Checks not settled yet, by name. */ open: string[]; /** A requirement is known not to be met. */ failed: boolean; /** The comparison supports a saving (`Money.comps.strong`). */ saving: boolean };
/**
 * Which held cars to look into first: a supported saving, then the fewest checks left, then the policy's own order. This is
 * the order of the work, not a recommendation, and a car with a known failure isn't in it.
 */
export function promising<T extends HeldInput>(held: T[], policy: Pick<BuyerPolicy, "ranking">): { car: T; why: string }[] {
  const place = new Map(rankCars(held.filter((c) => !c.failed), policy).order.map((c, k) => [c, k]));
  return [...place.keys()].sort((a, b) => Number(b.saving) - Number(a.saving) || a.open.length - b.open.length || place.get(a)! - place.get(b)!)
    .map((car) => ({ car, why: `Still checking${car.open.length ? `: ${car.open.join(", ")}` : ""}.${car.saving ? " Its price holds up against cars like it." : ""}` }));
}
