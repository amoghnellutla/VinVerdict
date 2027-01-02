/**
 * The market table's rows (supabase/migrations/20261209b_market_listings.sql): every Camry Hybrid (2013+) and Accord
 * Hybrid (2014+; Honda made no 2013) listing the collector reads, whatever its price, kept as comparison data for the
 * twins and the models (Amogh, 2026-12-09). Pure.
 */
import type { MarketCar } from "@/lib/deal/market";
import { abroad } from "@/lib/geo/abroad";

/** The families the market table keeps: make, model, the first model year that counts. */
export const MARKET_MODELS = [
  { key: "camry-hybrid", make: "Toyota", model: "Camry", minYear: 2013, label: "Camry Hybrid" },
  { key: "accord-hybrid", make: "Honda", model: "Accord", minYear: 2014, label: "Accord Hybrid" },
] as const;
export type MarketModelKey = (typeof MARKET_MODELS)[number]["key"];

const name = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");

/** Which family a car belongs to, or null (another model, not a hybrid, too old, no year). */
export function marketFamily(c: Pick<MarketCar, "make" | "model" | "year" | "hybrid">): (typeof MARKET_MODELS)[number] | null {
  if (c.hybrid !== true || c.year == null) return null;
  return MARKET_MODELS.find((m) => name(c.make) === name(m.make) && name(c.model).startsWith(name(m.model)) && c.year! >= m.minYear && c.year! <= new Date().getUTCFullYear() + 1) ?? null;
}

export type MarketRow = { url: string; source: string; vin: string | null; make: string; model: string; year: number; price: number; miles: number | null; car: MarketCar };

/** A car as a market row (the family's own make and model names), or null when it doesn't belong. */
export function marketRow(c: MarketCar, source: string): MarketRow | null {
  if (abroad(c)) return null; // another country's prices
  const fam = marketFamily(c);
  if (!fam || !c.url || !/^https?:\/\//.test(c.url) || !(c.price >= 500 && c.price <= 500_000)) return null;
  const vin = c.vin && /^[A-HJ-NPR-Z0-9]{17}$/.test(c.vin) ? c.vin : null;
  // The page's own text is long: the facts the labels need are kept (title, accident, clean-title words); the rest isn't.
  const car = { ...c, adText: c.adText ? c.adText.slice(0, 4_000) : c.adText };
  return { url: c.url.slice(0, 1_000), source: source.slice(0, 60), vin, make: fam.make, model: fam.model, year: c.year!, price: Math.round(c.price), miles: c.miles ?? null, car };
}
