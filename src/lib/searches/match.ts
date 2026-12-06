/**
 * Saved searches (Phase B, Amogh 2026-12-06): what the buyer is shopping for, and whether a car found anywhere
 * (MarketCheck, Auto.dev, Facebook Marketplace, Craigslist) matches it. Pure.
 */

import { milesPerYear } from "@/lib/deal/insights";
import type { MarketCar } from "@/lib/deal/market";

export type Seller = "all" | "dealer" | "private";

export type SavedSearch = {
  id: number;
  name: string;
  make: string;
  model: string;
  /** true = hybrids only, false = engine only, null = either. */
  hybrid: boolean | null;
  minYear: number;
  maxYear: number;
  maxPrice: number | null;
  maxMiles: number | null;
  /** Miles a year at most (Amogh: over 15,000 is heavy use). */
  maxPerYear: number | null;
  seller: Seller;
  cleanTitle: boolean;
  zip: string | null;
  active: boolean;
  lastDealerRun: string | null;
  lastCollectorRun: string | null;
};

export type SearchInput = Omit<SavedSearch, "id" | "active" | "lastDealerRun" | "lastCollectorRun">;

const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");

/** The form's fields, checked: a name, a make and model, years, and optional limits. */
export function readSearchForm(get: (k: string) => string | null, now = new Date()): { ok: true; value: SearchInput } | { ok: false; error: string } {
  const text = (k: string, max: number) => (get(k) ?? "").trim().slice(0, max);
  const int = (k: string, min: number, max: number) => {
    const raw = text(k, 12).replace(/[,$\s]/g, "");
    const n = Number(raw);
    return raw && Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  const thisYear = now.getFullYear();
  const make = text("make", 40);
  let model = text("model", 60);
  const hybridWord = /\s+hybrid$/i.test(model);
  model = model.replace(/\s+hybrid$/i, "");
  if (!/^[a-z][a-z -]{1,39}$/i.test(make)) return { ok: false, error: "Enter the make, like Toyota." };
  if (!/^[a-z0-9][a-z0-9 .-]{0,59}$/i.test(model)) return { ok: false, error: "Enter the model, like Camry or Camry Hybrid." };
  const minYear = int("minYear", 1990, thisYear + 1) ?? thisYear - 5;
  const maxYear = int("maxYear", 1990, thisYear + 1) ?? thisYear;
  if (minYear > maxYear || maxYear - minYear > 15) return { ok: false, error: "Pick a year range of up to 15 years, oldest first." };
  const zip = text("zip", 5);
  if (zip && !/^\d{5}$/.test(zip)) return { ok: false, error: "The ZIP code is 5 digits." };
  const hybridField = get("hybrid");
  const seller = get("seller");
  const value: SearchInput = {
    name: text("name", 80) || `${make} ${model}${hybridWord || hybridField === "yes" ? " Hybrid" : ""} ${minYear}–${maxYear}`,
    make,
    model,
    hybrid: hybridWord || hybridField === "yes" ? true : hybridField === "no" ? false : null,
    minYear,
    maxYear,
    maxPrice: int("maxPrice", 1_000, 500_000),
    maxMiles: int("maxMiles", 1_000, 400_000),
    maxPerYear: int("maxPerYear", 5_000, 40_000),
    seller: seller === "dealer" || seller === "private" ? seller : "all",
    cleanTitle: get("cleanTitle") === "on",
    zip: zip || null,
  };
  return { ok: true, value };
}

/**
 * Whether a found car fits the search. A card that doesn't show its miles is kept (its listing page is read later
 * for them) unless the search limits miles; a car of unknown powertrain isn't a match for a hybrids-only search.
 */
export function matches(c: MarketCar, s: SearchInput, now = new Date()): boolean {
  if (key(c.model) && key(c.model) !== key(s.model) && !key(c.model).startsWith(key(s.model))) return false;
  if (c.make && key(c.make) !== key(s.make)) return false;
  if (c.year == null || c.year < s.minYear || c.year > s.maxYear) return false;
  if (s.maxPrice != null && c.price > s.maxPrice) return false;
  if (s.hybrid === true && c.hybrid !== true) return false;
  if (s.hybrid === false && c.hybrid === true) return false;
  if (s.seller !== "all" && c.seller !== s.seller) return false;
  if (s.cleanTitle && c.cleanTitle !== true) return false;
  if (c.accident === "reported") return false;
  if (c.miles != null) {
    if (s.maxMiles != null && c.miles > s.maxMiles) return false;
    if (s.maxPerYear != null && milesPerYear(c.miles, c.year, now) > s.maxPerYear) return false;
  }
  return true;
}

/** What's stored for a found car (its listing's own text only when it was collected from its page). */
export function toRow(c: MarketCar, source: string): { url: string; source: string; car: MarketCar; price: number; vin: string | null } | null {
  if (!c.url || !/^https?:\/\//.test(c.url) || c.url.length > 2_000) return null;
  return { url: c.url, source: source.slice(0, 40), car: c, price: Math.round(c.price), vin: c.vin };
}

/** Where a found car came from, by its link. */
export function sourceOf(url: string): string {
  const h = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  if (/facebook\.com$/.test(h)) return "facebook";
  if (/craigslist\.org$/.test(h)) return "craigslist";
  return h.slice(0, 40) || "web";
}
