/**
 * What a car's own generation asks (Amogh 2026-12-10: "check each generation to their according estimated pricing").
 * From the market table: the collector's Camry Hybrid and Accord Hybrid listings of the last 90 days, only those
 * labelled clean (a clean title on record or in the listing's words, no accident or brand found: lib/market/labels),
 * one row per car (VIN), bait cut off. Asking prices, never sale prices; and, from the listings whose dealer fee is
 * known, price plus that fee (`withFee`), so a car with a known fee is compared like for like (`genCompare`). Pure.
 *
 * Accuracy rules: fewer than 5 listings gives no number at all; under 20 the range is shown as an assumption. A car's
 * price plus fee is never compared with asking prices, nor its bare price with prices that include fees.
 */

import type { MarketCar } from "@/lib/deal/market";
import { generationOf, type Generation } from "@/lib/cars/generations";
import { cleanLabel, TRAINS_VALUE } from "@/lib/market/labels";
import { plugIn } from "./match";

export type GenRow = { url: string; vin: string | null; make: string; model: string; year: number; price: number; miles: number | null; car: Pick<MarketCar, "cleanTitle" | "accident" | "adText" | "fee"> };

export type GenPrice = {
  gen: Generation;
  /** The middle half of the asking prices. */
  low: number;
  mid: number;
  high: number;
  n: number;
  /** The miles the listings were picked from (null: every mileage). */
  miles: [number, number] | null;
  /** The model years they were picked from, when narrower than the generation (null: the whole generation). */
  years?: [number, number] | null;
  /** Under 20 listings: a rough guide, not a measurement. */
  assumption: boolean;
  /** The same listings' price plus dealer fee, from those whose fee is known (null: under 5 of them). */
  withFee?: { low: number; mid: number; high: number; n: number } | null;
};

export const MIN_GEN_N = 5;
export const SURE_GEN_N = 20;

const q = (s: number[], p: number) => {
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};
const round100 = (n: number) => Math.round(n / 100) * 100;

/** The generation's clean listings, one per car, bait (under half the middle price) and oddities (over twice) cut. */
export function cleanOfGeneration(rows: GenRow[], gen: Generation): GenRow[] {
  return unbaited(oneEach(rows, gen));
}
/** Reading every ad's words again for each car compared took most of the time a board with few cars of a generation needed. */
const READ = new WeakMap<GenRow[], Map<Generation, GenRow[]>>();
function oneEach(rows: GenRow[], gen: Generation): GenRow[] {
  const known = READ.get(rows) ?? new Map<Generation, GenRow[]>();
  READ.set(rows, known);
  const had = known.get(gen);
  if (had) return had;
  const seen = new Set<string>();
  const mine = rows.filter((r) => {
    if (generationOf(r.make, r.model, r.year) !== gen || !TRAINS_VALUE(cleanLabel({ car: r.car }))) return false;
    // A plug-in hybrid is its own car with its own prices (the sampler's "Accord hybrid" pages find the Accord Plug-in).
    if (plugIn({ model: null, trim: null, url: r.url, adText: r.car.adText })) return false;
    const k = r.vin ?? r.url;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  known.set(gen, mine);
  return mine;
}
function unbaited(mine: GenRow[]): GenRow[] {
  if (!mine.length) return [];
  const mid = q(mine.map((r) => r.price).sort((a, b) => a - b), 0.5);
  return mine.filter((r) => r.price >= 0.5 * mid && r.price <= 2 * mid);
}

function priceOf(rows: GenRow[], gen: Generation, miles: [number, number] | null, years: [number, number] | null = null): GenPrice | null {
  if (rows.length < MIN_GEN_N) return null;
  const s = rows.map((r) => r.price).sort((a, b) => a - b);
  const f = rows.filter((r) => r.car.fee?.amount != null).map((r) => r.price + r.car.fee!.amount!).sort((a, b) => a - b);
  const withFee = f.length >= MIN_GEN_N ? { low: round100(q(f, 0.25)), mid: round100(q(f, 0.5)), high: round100(q(f, 0.75)), n: f.length } : null;
  return { gen, low: round100(q(s, 0.25)), mid: round100(q(s, 0.5)), high: round100(q(s, 0.75)), n: rows.length, miles, years, assumption: rows.length < SURE_GEN_N, withFee };
}

/** What one car is compared with, and on which money: both with the dealer fee, or both without. */
export type GenBasis = { value: number; low: number; mid: number; high: number; n: number; assumption: boolean; withFee: boolean };

/**
 * The like-for-like pair for one car: with its dealer fee known and 5+ listings with a known fee, its price plus fee
 * against theirs; otherwise its asking price against asking prices. Never one with the fee against one without (a
 * dealer's $1,500 fee made a car "under the cheapest quarter" on its bare price).
 */
export function genCompare(p: GenPrice, car: { price: number; fee?: { amount: number | null } | null }): GenBasis {
  const fee = car.fee?.amount;
  if (fee != null && p.withFee) return { value: car.price + fee, ...p.withFee, assumption: p.withFee.n < SURE_GEN_N, withFee: true };
  return { value: car.price, low: p.low, mid: p.mid, high: p.high, n: p.n, assumption: p.assumption, withFee: false };
}

/**
 * What cars like this one ask: its generation's clean-title listings of the nearest model years (its own year ±1,
 * then ±2, then the whole generation: a 2016 asks more than a 2012 of the same generation, Dec 13) with similar miles
 * (within 25,000, widened to 40,000 when that's too few; every mileage when the car's miles aren't known). The
 * narrowest group with enough listings is used.
 */
export function generationPrice(rows: GenRow[], car: { make: string | null; model: string | null; year: number | null; miles: number | null; url?: string | null; vin?: string | null }): GenPrice | null {
  const gen = generationOf(car.make, car.model, car.year);
  if (!gen || car.year == null) return null;
  // Never the car itself (its own listing, or the same VIN on another site).
  const clean = unbaited(oneEach(rows, gen).filter((r) => r.url !== car.url && !(car.vin && r.vin === car.vin)));
  const last = gen.to ?? Math.max(car.year, ...clean.map((r) => r.year));
  for (const span of [1, 2, null]) {
    const years: [number, number] | null = span == null ? null : [Math.max(gen.from, car.year - span), Math.min(last, car.year + span)];
    // A window that already covers the whole generation is the whole generation.
    const narrow = years && (years[0] > gen.from || years[1] < last) ? years : null;
    if (span != null && !narrow) continue;
    const mine = narrow ? clean.filter((r) => r.year >= narrow[0] && r.year <= narrow[1]) : clean;
    if (car.miles == null) {
      const p = priceOf(mine, gen, null, narrow);
      if (p) return p;
      continue;
    }
    for (const w of [25_000, 40_000]) {
      const band: [number, number] = [Math.max(0, car.miles - w), car.miles + w];
      const near = mine.filter((r) => r.miles != null && r.miles >= band[0] && r.miles <= band[1]);
      if (near.length >= MIN_GEN_N) return priceOf(near, gen, band, narrow);
    }
  }
  return null;
}

/** Every generation's asking prices (any miles), for the generations strip. */
export function generationPrices(rows: GenRow[], gens: Generation[]): { gen: Generation; price: GenPrice | null; n: number }[] {
  return gens.map((gen) => {
    const clean = cleanOfGeneration(rows, gen);
    return { gen, price: priceOf(clean, gen, null), n: clean.length };
  });
}

const k = (n: number) => `$${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;

/**
 * "$12.4k–$13.6k (middle half of 34 listings saying clean title, 2015–2017 models, 65,000–115,000 miles)"; with the
 * fee basis (`genCompare`), "$12.9k–$14.1k with the dealer fee (middle half of 28 listings saying clean title with a
 * known fee, ...)".
 */
export function genPriceText(p: GenPrice, b?: GenBasis): string {
  const miles = p.miles ? `, ${p.miles[0].toLocaleString("en-US")}–${p.miles[1].toLocaleString("en-US")} miles` : "";
  const years = p.years ? `, ${p.years[0]}–${p.years[1]} models` : "";
  if (b?.withFee) return `${k(b.low)}–${k(b.high)} with the dealer fee (middle half of ${b.n} listings saying clean title with a known fee${years}${miles})`;
  return `${k(p.low)}–${k(p.high)} (middle half of ${p.n} listings saying clean title${years}${miles})`;
}

/** Where a price sits against its generation's range (on the same money: `genCompare`). */
export function genPlace(price: number, p: Pick<GenPrice, "low" | "high">): "below" | "inside" | "above" {
  return price < p.low ? "below" : price > p.high ? "above" : "inside";
}

/** `generationPrice` on one set of rows, the same function each time: what was judged with it can be used again (./model-memory). */
const ASKERS = new WeakMap<GenRow[], (car: Parameters<typeof generationPrice>[1]) => GenPrice | null>();
export function generationAsker(rows: GenRow[]) {
  const had = ASKERS.get(rows);
  if (had) return had;
  const ask = (car: Parameters<typeof generationPrice>[1]) => generationPrice(rows, car);
  ASKERS.set(rows, ask);
  return ask;
}
