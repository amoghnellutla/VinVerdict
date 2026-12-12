/**
 * What a car's own generation asks (Amogh 2026-12-10: "check each generation to their according estimated pricing").
 * From the market table: the collector's Camry Hybrid and Accord Hybrid listings of the last 90 days, only those
 * labelled clean (a clean title on record or in the listing's words, no accident or brand found: lib/market/labels),
 * one row per car (VIN), bait cut off. Asking prices, never sale prices. Pure.
 *
 * Accuracy rules: fewer than 5 listings gives no number at all; under 20 the range is shown as an assumption.
 */

import type { MarketCar } from "@/lib/deal/market";
import { generationOf, type Generation } from "@/lib/cars/generations";
import { cleanLabel, TRAINS_VALUE } from "@/lib/market/labels";
import { plugIn } from "./match";

export type GenRow = { url: string; vin: string | null; make: string; model: string; year: number; price: number; miles: number | null; car: Pick<MarketCar, "cleanTitle" | "accident" | "adText"> };

export type GenPrice = {
  gen: Generation;
  /** The middle half of the asking prices. */
  low: number;
  mid: number;
  high: number;
  n: number;
  /** The miles the listings were picked from (null: every mileage). */
  miles: [number, number] | null;
  /** Under 20 listings: a rough guide, not a measurement. */
  assumption: boolean;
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
  if (!mine.length) return [];
  const mid = q(mine.map((r) => r.price).sort((a, b) => a - b), 0.5);
  return mine.filter((r) => r.price >= 0.5 * mid && r.price <= 2 * mid);
}

function priceOf(rows: GenRow[], gen: Generation, miles: [number, number] | null): GenPrice | null {
  if (rows.length < MIN_GEN_N) return null;
  const s = rows.map((r) => r.price).sort((a, b) => a - b);
  return { gen, low: round100(q(s, 0.25)), mid: round100(q(s, 0.5)), high: round100(q(s, 0.75)), n: rows.length, miles, assumption: rows.length < SURE_GEN_N };
}

/**
 * What cars of this one's generation with similar miles ask: within 25,000 miles, widened to 40,000 when that's too
 * few; every mileage when the car's miles aren't known.
 */
export function generationPrice(rows: GenRow[], car: { make: string | null; model: string | null; year: number | null; miles: number | null; url?: string | null; vin?: string | null }): GenPrice | null {
  const gen = generationOf(car.make, car.model, car.year);
  if (!gen) return null;
  // Never the car itself (its own listing, or the same VIN on another site).
  const clean = cleanOfGeneration(rows.filter((r) => r.url !== car.url && !(car.vin && r.vin === car.vin)), gen);
  if (car.miles == null) return priceOf(clean, gen, null);
  for (const w of [25_000, 40_000]) {
    const band: [number, number] = [Math.max(0, car.miles - w), car.miles + w];
    const near = clean.filter((r) => r.miles != null && r.miles >= band[0] && r.miles <= band[1]);
    if (near.length >= MIN_GEN_N) return priceOf(near, gen, band);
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

/** "$12.4k–$13.6k (middle half of 34 clean-title listings, 65,000–115,000 miles)". */
export function genPriceText(p: GenPrice): string {
  const miles = p.miles ? `, ${p.miles[0].toLocaleString("en-US")}–${p.miles[1].toLocaleString("en-US")} miles` : "";
  return `${k(p.low)}–${k(p.high)} (middle half of ${p.n} listings saying clean title${miles})`;
}

/** Where a price sits against its generation's range. */
export function genPlace(price: number, p: GenPrice): "below" | "inside" | "above" {
  return price < p.low ? "below" : price > p.high ? "above" : "inside";
}
