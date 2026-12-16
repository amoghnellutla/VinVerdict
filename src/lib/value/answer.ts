/**
 * One price answer for the whole page (Amogh, 2026-12-10: the price check said "about $8,400, open at $7,700", the
 * Deal finder said "offer $4,601" and his price model said "$12,319", for the same car). Every place that states a
 * price for the car being checked (the price check, the Deal finder's offer and dealer message, the assistant, the
 * saved car and the report) reads this one answer, so they agree. Pure.
 *
 * Which source it rests on, in order:
 *   1. The VIN price check (this VIN, its miles, cars that sold nearby) when its confidence is medium or high.
 *   2. The similar cars for sale (the Deal finder) when there are at least 20 of them.
 *   3. A low-confidence price check, then 8–19 similar cars, said as rough.
 *   4. Otherwise no answer: "not enough to price it" beats a made-up number.
 *
 * The opening offer has a floor: never below 89% of the asking price unless the asking price is above the fair range
 * (used cars sell about 4–11% under their first asking price, PLAN.md §5). The cheapest similar car is leverage to
 * mention, never the offer itself. When the two sources disagree beyond the answer's own range, both are named.
 */

import { dealLabel, DEAL_TEXT, PRIVATE, TOO_CHEAP_PCT, type DealLabel, type Valuation } from "./estimate";

/**
 * The similar cars the Deal finder compared, on this car's price basis: each one's price and dealer fee, less this
 * car's fee (so a car whose fee is $300 more counts $300 dearer), comparable with the asking price.
 */
export type Cohort = {
  n: number;
  /** Nationwide (the owner's search) or the cars collected on this device. */
  national: boolean;
  /** Adjusted to this car's miles and year (collected cars), or only matched by a miles band (national). */
  milesAdjusted: boolean;
  /** Search rule, e.g. "2014–2016, 160,865 to 190,865 miles". */
  rule: string | null;
  cheapest: number;
  p25: number;
  middle: number;
  p75: number;
};

export type PriceAnswer = {
  basis: "price-check" | "similar-cars";
  /** What it rests on, in a sentence fragment: "the VIN price check (…)". */
  basisText: string;
  /** The source's name for labels: "VIN price check", "Price check (no VIN)", "The KBB value you quoted", "Similar cars for sale". */
  sourceName: string;
  confidence: "high" | "medium" | "low";
  /** The car's price before the dealer fee, like the asking price. */
  low: number;
  likely: number;
  high: number;
  /** (likely − asking) ÷ likely; null without an asking price. */
  pctUnder: number | null;
  label: DealLabel | null;
  /** "Fair price", or "Too cheap to trust". */
  labelText: string | null;
  /** What to offer first and the most to pay, as the car's price before the dealer fee. */
  open: number | null;
  walkAway: number | null;
  /** Why the opening offer is where it is (the floor, the cheapest similar car). */
  openWhy: string | null;
  /** The cheapest similar car, as a price before this car's fee, when it's under the opening offer: mention it, don't offer it. */
  leverage: number | null;
  /** The other source, when it doesn't agree with this answer. */
  disagree: { name: string; likely: number; pct: number; why: string } | null;
};

/** Opening offers never start below this share of the asking price when it's inside the fair range. */
export const OPEN_FLOOR = 0.89;
const MIN_COHORT = 20;
const MIN_ROUGH_COHORT = 8;

const down100 = (n: number) => Math.floor(n / 100) * 100;
const round100 = (n: number) => Math.round(n / 100) * 100;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

type Input = {
  /** Asking price, before the dealer fee. */
  price: number | null;
  privateSeller: boolean;
  valuation: Valuation | null;
  cohort: Cohort | null;
  /** How the price check was priced ("similar cars"); left out for a guide value the buyer quoted. */
  checkBasis?: string;
  /** What the check is, in a sentence: "the VIN price check" (default), "the price check by year, model and miles", "the KBB value you quoted". Never "VIN" when no VIN was used (Dec 16 review, S14). */
  checkName?: string;
};

/**
 * The similar cars as a fair range on the car's price: a private seller held lower (no dealer markup), and this car's
 * own history (a reported accident, a branded title, fleet use) taken off as the price check does, since the similar
 * cars are mostly clean ones.
 */
function fromCohort(c: Cohort, privateSeller: boolean, history: number) {
  const f = (privateSeller ? 1 + PRIVATE : 1) * history;
  const at = (p: number) => Math.max(0, p * f);
  return { low: round100(at(c.p25)), likely: round100(at(c.middle)), high: round100(at(c.p75)), cheapest: Math.max(0, c.cheapest) };
}

function cohortText(c: Cohort): string {
  const where = c.national ? "for sale in the US" : "you collected";
  return `the middle asking price of ${c.n.toLocaleString("en-US")} similar cars ${where}${c.rule ? ` (${c.rule})` : ""}${c.milesAdjusted ? ", adjusted to this car's miles" : ""}`;
}

export function priceAnswer(i: Input): PriceAnswer | null {
  const v = i.valuation && !i.valuation.unpriced ? i.valuation : null;
  // Severe damage: no honest number (the price check says so); nothing from the similar cars either, they're clean.
  if (i.valuation?.unpriced) return null;
  const c = i.cohort && i.cohort.n > 0 && i.cohort.middle > 0 ? i.cohort : null;
  const fromCheck = !!v && (v.confidence !== "low" || !c || c.n < MIN_COHORT);
  const fromCars = !fromCheck && !!c && c.n >= MIN_ROUGH_COHORT;
  if (!fromCheck && !fromCars) return null;

  // This car's history, from the price check's adjustments (its private-seller one is applied in fromCohort).
  const own = v ? v.adjustments.filter((a) => !a.label.startsWith("Private")) : [];
  const history = own.reduce((f, a) => f * (1 + a.pct), 1);
  const cars = c ? fromCohort(c, i.privateSeller, history) : null;
  const cohortNote = own.length
    ? `, less ${own.map((a) => `${Math.round(-a.pct * 100)}% for ${a.label.toLowerCase()}`).join(" and ")} (as the price check does)`
    : v ? "" : ", priced as a clean car: this car's own history isn't in it";
  const checkName = i.checkName ?? "the VIN price check";
  const checkText = `${checkName} (${i.checkBasis ? `${i.checkBasis}: ` : ""}${v?.confidence ?? "low"} confidence${v && v.confidence !== "high" ? `, ${v.confidenceWhy}` : ""})`;
  const checkLabel = checkName.replace(/^the /, "").replace(/^./, (s) => s.toUpperCase()).replace(/ by year, model and miles$/, " (no VIN)");
  const base = fromCheck
    ? { basis: "price-check" as const, basisText: checkText, sourceName: checkLabel, confidence: v!.confidence, low: v!.low, likely: v!.fair, high: v!.high }
    : {
        basis: "similar-cars" as const,
        basisText: cohortText(c!) + cohortNote,
        sourceName: "Similar cars for sale",
        confidence: (c!.n >= MIN_COHORT && (c!.national || c!.milesAdjusted) ? "medium" : "low") as PriceAnswer["confidence"],
        low: cars!.low,
        likely: cars!.likely,
        high: cars!.high,
      };

  const price = i.price != null && i.price > 0 ? i.price : null;
  const pctUnder = price != null && base.likely > 0 ? Math.round(((base.likely - price) / base.likely) * 1000) / 1000 : null;
  // The price check already worked its label out (it knows this car's history); the similar cars get the same scale.
  const label = pctUnder == null ? null : fromCheck ? v!.label : dealLabel(pctUnder);
  const labelText = pctUnder != null && pctUnder >= TOO_CHEAP_PCT ? "Too cheap to trust" : label ? DEAL_TEXT[label] : null;

  // Offers. Walk away: the price check's ceiling (the top of the fair range), or the similar cars' middle.
  let open: number | null = null;
  let walkAway: number | null = null;
  let openWhy: string | null = null;
  let leverage: number | null = null;
  if (price != null) {
    walkAway = fromCheck && v!.offer ? v!.offer.max : Math.min(price, down100(base.likely));
    const firstOpen = fromCheck && v!.offer ? v!.offer.open : cars ? down100(cars.cheapest) : down100(base.low);
    // Inside the fair range, an opening far under the asking price ends the talk; above it, the fair range rules.
    const byAsking = price * OPEN_FLOOR <= base.low;
    const floor = down100(byAsking ? price * OPEN_FLOOR : base.low);
    open = Math.min(walkAway, Math.max(firstOpen, floor));
    if (open > firstOpen) {
      openWhy = byAsking
        ? `Not lower than ${usd(floor)} (89% of the asking price): used cars sell about 4–11% under their asking price, so a lower opening usually ends the talk`
        : `Not lower than ${usd(floor)}, where the fair range starts`;
    }
    if (cars && cars.cheapest > 0 && cars.cheapest < open) leverage = down100(cars.cheapest);
  }

  // The other source, when its middle is outside this answer's range or 15%+ away from it.
  let disagree: PriceAnswer["disagree"] = null;
  const other = fromCheck ? (cars && c!.n >= MIN_ROUGH_COHORT ? { name: "Similar cars for sale", likely: cars.likely } : null) : v ? { name: checkLabel, likely: v.fair } : null;
  if (other && other.likely > 0) {
    const pct = Math.round(((other.likely - base.likely) / base.likely) * 1000) / 1000;
    if (other.likely < base.low || other.likely > base.high || Math.abs(pct) >= 0.15) {
      const why = fromCheck
        ? `${cohortText(c!)}. These are asking prices${c!.milesAdjusted ? "" : " not adjusted to this car's miles"}; the price check reads this VIN at its miles against cars that sold, so it's the one used`
        : `the price check has ${v!.confidence} confidence (${v!.confidenceWhy}), so the ${c!.n} similar cars are used`;
      disagree = { name: other.name, likely: other.likely, pct, why };
    }
  }

  return { ...base, pctUnder, label, labelText, open, walkAway, openWhy, leverage, disagree };
}
