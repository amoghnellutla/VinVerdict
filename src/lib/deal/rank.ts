/**
 * Where a car's out-the-door cost stands among similar cars for sale, and what to offer. Pure.
 *
 * Compared on price plus the dealer's doc fee (Amogh, 2026-12-06: "make it to be a top deal OTD to classify as a
 * great deal"): tax and the state's fees are the same for every car the buyer could buy, so price + dealer fee orders
 * them exactly as their out-the-door totals do. A fee comes from ./fees.ts; a car whose fee isn't known is compared
 * on its price alone (a floor), and how many are like that is said.
 *
 * Similar (Amogh, 2026-12-05, widened 2026-12-06 "never 3 cars"): same model and powertrain (a hybrid only against
 * hybrids), the same model year within 15,000 miles; widened step by step until 20 cars match (25,000 miles, a year
 * either side, 40,000 miles, two years either side within 50,000). Cars with a reported accident are left out.
 *
 * Each similar car's price is moved to this car's miles and year with the slope measured on the same cars (log
 * price against miles and year), so a cheaper car with 20,000 more miles isn't a "better deal" for its miles.
 *
 * Labels (Amogh's lines): Great = cheaper than 99% of similar cars (top 1%, only claimed with 20 or more of
 * them), Good = cheaper than 75% (top quarter), Fair = the middle half, Overpay = pricier than 75%.
 */

import type { MarketCar } from "./market";
import { PRIVATE as PRIVATE_DISCOUNT } from "@/lib/value/estimate";

export type DealTier = "great" | "good" | "fair" | "overpay" | "suspect";
export const TIER_TEXT: Record<DealTier, string> = { great: "Great deal", good: "Good deal", fair: "Fair deal", overpay: "Overpay: avoid", suspect: "Too cheap to trust" };
export const TIER_MEANS: Record<DealTier, string> = {
  great: "cheaper than 99% of similar cars for sale (top 1%)",
  good: "cheaper than at least 75% of similar cars for sale (top quarter)",
  fair: "priced where most similar cars are (the middle half)",
  overpay: "pricier than 75% of similar cars for sale",
  suspect: "30% or more below the middle price of similar cars for sale, the price scam ads use as bait",
};

/**
 * A price this far below the middle of similar cars is a warning, not a deal (the same 30% as the scam rules' "far below
 * market"): it can be real (damage, a seller in a hurry), but it's the bait fake listings use.
 */
export const TOO_CHEAP = 0.3;
/** Fewest similar cars to call a price too cheap. */
export const TOO_CHEAP_MIN_CARS = 3;
/** Fewest similar cars before one of them can be left out as priced like bait (its middle needs a few cars). */
const TOO_CHEAP_LEFT_OUT_MIN = 5;

export type DealTarget = {
  price: number; miles: number; year: number; hybrid: boolean | null; model: string;
  /** This car's dealer fee (0 for a private seller or when the price includes it); null = not known. */
  fee?: number | null;
  /** Sold by a private seller: held to dealers' prices less the usual private-sale discount for "too cheap". */
  privateSeller?: boolean;
};

/** cost = price + the dealer's fee when known; adjusted = that cost moved to this car's miles and year. */
export type RankedCar = MarketCar & { cost: number; adjusted: number; adjustment: number };

/** Price plus the dealer's fee when it's known (the part of the out-the-door total that differs between cars). */
export const costOf = (c: { price: number; fee?: { amount: number | null } }) => c.price + (c.fee?.amount ?? 0);

export type DealRank = {
  /** Similar cars compared (after leaving out accidents, branded titles and impossible prices). */
  n: number;
  /** How many of them have no known dealer fee (compared on price alone). */
  unknownFees: number;
  /** This car's price + fee, the number every other car is compared with. */
  cost: number;
  /** Similar listings left out for being priced like bait (30%+ below the middle of the others). */
  leftOut: number;
  /** How "similar" ended up (widened when too few matched). */
  rule: { years: [number, number]; miles: [number, number]; widened: string[] };
  /** Share of similar cars cheaper than this one, after adjusting them to its miles and year (0–1). */
  cheaperShare: number;
  /** 1 = the cheapest. */
  rank: number;
  tier: DealTier;
  /** Why the label isn't stronger (too few cars to call a top 1%), or why it's a warning. */
  tierNote: string | null;
  /** How far the asking price is below the middle (adjusted) price of the similar cars: 0.3 = 30% below; negative = above. */
  belowMiddle: number;
  /** Price change per 10,000 miles, as a share (−0.04 = 4% less), and per model year newer; null when not measurable. */
  per10kMiles: number | null;
  perYear: number | null;
  /** Adjusted costs (price + fee) of similar cars: the cheapest, 1st, 10th, 25th, 50th and 75th percentiles. */
  lines: { cheapest: number; p01: number; p10: number; p25: number; p50: number; p75: number };
  /** What to aim for, as price + fee (the caller adds tax and state fees): never above this car's own. */
  offers: { opening: number; target: number; walkAway: number; alreadyCheapest: boolean; targetIsMidpoint: boolean };
  /** The similar cars, cheapest (adjusted) first. */
  cars: RankedCar[];
};

/** Widen until this many similar cars match (a top-1% call needs 20). */
const MIN_COHORT = 20;

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Least squares for ln(price) = a + b·miles + c·(year − target year). Null slopes when the data can't support them. */
function fit(cars: MarketCar[], t: DealTarget): { b: number; c: number } {
  const pts = cars.filter((c) => c.miles != null && c.year != null).map((c) => ({ y: Math.log(c.price), m: c.miles! / 10_000, yr: c.year! - t.year }));
  if (pts.length < 6) return { b: 0, c: 0 };
  const yearsVary = new Set(pts.map((p) => p.yr)).size > 1;
  // Normal equations, solved directly (2 or 3 unknowns).
  const cols = yearsVary ? 3 : 2;
  const X = pts.map((p) => (yearsVary ? [1, p.m, p.yr] : [1, p.m]));
  const XtX = Array.from({ length: cols }, (_, i) => Array.from({ length: cols }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0)));
  const Xty = Array.from({ length: cols }, (_, i) => X.reduce((s, r, k) => s + r[i] * pts[k].y, 0));
  const beta = solve(XtX, Xty);
  if (!beta) return { b: 0, c: 0 };
  // A backwards slope (more miles = more money, older = more money) is noise in a small group: don't adjust by it.
  const b = beta[1] < 0 ? beta[1] : 0;
  const c = yearsVary && beta[2] > 0 ? beta[2] : 0;
  return { b, c };
}

function solve(A: number[][], y: number[]): number[] | null {
  const n = y.length;
  const M = A.map((row, i) => [...row, y[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-9) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

const key = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const down100 = (n: number) => Math.floor(n / 100) * 100;

/** Same model (a feed's "Camry Hybrid" is a Camry) and the same powertrain when both are known. */
export function sameKind(c: MarketCar, t: DealTarget): boolean {
  const m = key(c.model).replace(/(plugin)?hybrid$/, "");
  if (m && m !== key(t.model).replace(/(plugin)?hybrid$/, "")) return false;
  if (t.hybrid != null && c.hybrid != null && c.hybrid !== t.hybrid) return false;
  // A hybrid is only compared with cars known to be hybrids (a "Camry" of unknown powertrain is usually gas).
  if (t.hybrid === true && c.hybrid !== true) return false;
  return true;
}

export function rankDeal(t: DealTarget, market: MarketCar[]): DealRank | null {
  const pool = market.filter((c) => sameKind(c, t) && c.accident !== "reported" && c.miles != null && c.year != null);
  const widened: string[] = [];
  let years: [number, number] = [t.year, t.year];
  let miles: [number, number] = [Math.max(0, t.miles - 15_000), t.miles + 15_000];
  const pick = () => pool.filter((c) => c.year! >= years[0] && c.year! <= years[1] && c.miles! >= miles[0] && c.miles! <= miles[1]);
  let cohort = pick();
  const steps: [number, number, string][] = [
    [25_000, 0, "miles within 25,000"],
    [25_000, 1, "a model year either side"],
    [40_000, 1, "miles within 40,000"],
    [50_000, 2, "two model years either side, miles within 50,000"],
  ];
  for (const [band, around, said] of steps) {
    if (cohort.length >= MIN_COHORT) break;
    const was = { miles, years };
    miles = [Math.max(0, t.miles - band), t.miles + band];
    years = [t.year - around, t.year + around];
    const wider = pick();
    // Only kept (and said) when it found more cars: a wider rule with the same cars just reads less similar.
    if (wider.length > cohort.length) {
      widened.push(said);
      cohort = wider;
    } else ({ miles, years } = was);
  }
  if (!cohort.length) return null;
  const tCost = t.price + (t.fee ?? 0);

  const adjust = (group: MarketCar[]): { cars: RankedCar[]; b: number; c: number } => {
    const { b, c } = fit(group, t);
    const out = group
      .map((x) => {
        const adjustment = Math.exp(b * ((t.miles - x.miles!) / 10_000) + c * (t.year - x.year!));
        const cost = costOf(x);
        return { ...x, cost, adjusted: Math.round(cost * adjustment), adjustment };
      })
      .sort((p, q) => p.adjusted - q.adjusted);
    return { cars: out, b, c };
  };
  let { cars, b, c } = adjust(cohort);
  // Another listing priced like bait (30%+ below the middle of the others, adjusted) isn't a price to compare with
  // or to quote to a dealer: it may be a scam, or damage the listing doesn't say. Left out, and said.
  let leftOut = 0;
  if (cars.length >= TOO_CHEAP_LEFT_OUT_MIN) {
    const mid = quantile(cars.map((x) => x.adjusted), 0.5);
    const kept = cars.filter((x) => x.adjusted >= (1 - TOO_CHEAP) * mid);
    leftOut = cars.length - kept.length;
    if (leftOut) ({ cars, b, c } = adjust(kept));
  }
  const adj = cars.map((x) => x.adjusted);
  const cheaper = adj.filter((a) => a < tCost).length + adj.filter((a) => a === tCost).length / 2;
  const n = cars.length;
  const cheaperShare = cheaper / n;
  // "Cheaper than X%" of the others = 1 − cheaperShare.
  let tier: DealTier = cheaperShare <= 0.01 ? "great" : cheaperShare <= 0.25 ? "good" : cheaperShare <= 0.75 ? "fair" : "overpay";
  let tierNote: string | null = null;
  if (tier === "great" && n < 20) {
    tier = "good";
    tierNote = `It's the cheapest of the ${n} similar cars found, but a top-1% call needs at least 20 of them.`;
  }
  const lines = { cheapest: adj[0], p01: Math.round(quantile(adj, 0.01)), p10: Math.round(quantile(adj, 0.1)), p25: Math.round(quantile(adj, 0.25)), p50: Math.round(quantile(adj, 0.5)), p75: Math.round(quantile(adj, 0.75)) };
  const alreadyCheapest = tCost <= lines.cheapest;
  const middle = lines.p50 * (t.privateSeller ? 1 + PRIVATE_DISCOUNT : 1);
  const belowMiddle = middle > 0 ? 1 - tCost / middle : 0;
  if (n >= TOO_CHEAP_MIN_CARS && belowMiddle >= TOO_CHEAP) {
    tier = "suspect";
    tierNote = `${Math.round(belowMiddle * 100)}% below the middle price of the ${n} similar cars. That can be real (damage, a seller in a hurry), but it's the bait fake listings use: see the car, the title and the seller's ID in person before any money changes hands.`;
  }
  // Opening: the cheapest similar car. Walk away above the top-quarter line (or the asking price if it's already
  // below that). Target: the top-10% line, or halfway between opening and walk-away when the car is already there.
  const opening = Math.min(tCost, down100(lines.cheapest));
  const walkAway = Math.min(tCost, down100(lines.p25));
  let target = Math.min(walkAway, Math.max(opening, down100(lines.p10)));
  let targetIsMidpoint = false;
  // Too few cars to separate the cheapest from the top-10% line: aim halfway between opening and walk-away.
  if ((target >= walkAway || target <= opening) && opening < walkAway) {
    target = down100((opening + walkAway) / 2);
    targetIsMidpoint = true;
  }
  const offers = { opening, target, walkAway, alreadyCheapest, targetIsMidpoint };
  return {
    n,
    unknownFees: cars.filter((x) => x.fee == null || x.fee.amount == null).length,
    cost: tCost,
    leftOut,
    rule: { years, miles, widened },
    cheaperShare,
    rank: adj.filter((a) => a < tCost).length + 1,
    tier,
    tierNote,
    belowMiddle,
    per10kMiles: b ? Math.exp(b) - 1 : null,
    perYear: c ? Math.exp(c) - 1 : null,
    lines,
    offers,
    cars,
  };
}

/** The 3–5 cars to show the dealer: cheapest after adjustment, with a working link, closest miles first among ties. */
export function evidence(r: DealRank, max = 5): RankedCar[] {
  return r.cars.filter((c) => c.url).slice(0, max);
}

/**
 * How price moves with miles and model year, measured on a WIDE set of similar cars (for sale, sold, low-mileage:
 * many years and mileages), not the narrow ranked group, whose cars are too alike to show it. Same kind, no reported
 * accidents, within two model years. Null when it can't be measured.
 */
export function slopesFrom(cars: MarketCar[], t: DealTarget): { per10kMiles: number | null; perYear: number | null } {
  const pool = cars.filter((c) => sameKind(c, t) && c.accident !== "reported" && c.miles != null && c.year != null && Math.abs(c.year - t.year) <= 2);
  const { b, c } = fit(pool, t);
  return { per10kMiles: b ? Math.exp(b) - 1 : null, perYear: c ? Math.exp(c) - 1 : null };
}
