/**
 * "Set up my searches from My rules" (Amogh 2026-12-10: every year from 2013, judged by generation). One whole-range
 * search per car in My rules (first model year to the newest, up to his most to pay), so one MarketCheck dealer
 * search a day covers every generation instead of one per narrow search. Searches of the same car whose years fall
 * inside the new range are paused, never deleted: he can resume them. Pure.
 */

import type { BuyerRules } from "@/lib/rules/rules";
import type { SavedSearch, SearchInput } from "./match";

export type RulesPlan = {
  create: SearchInput[];
  /** Active searches the new ones cover. */
  pause: { id: number; name: string }[];
  /** Searches that already cover a car in My rules. */
  keep: { id: number; name: string }[];
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function searchesFromRules(rules: BuyerRules, existing: SavedSearch[], now = new Date()): RulesPlan {
  const newest = now.getFullYear() + 1;
  const plan: RulesPlan = { create: [], pause: [], keep: [] };
  for (const m of rules.models) {
    const hybrid = m.hybrid ? true : null;
    const sameCar = existing.filter((s) => same(s.make, m.make) && same(s.model, m.model) && (hybrid ? s.hybrid === true : s.hybrid !== true));
    // Already there: an active search of this car covering the whole range at his price.
    const covers = sameCar.find((s) => s.active && s.minYear <= m.minYear && s.maxYear >= newest - 1 && s.maxPrice === rules.maxAsking && s.cleanTitle === rules.cleanTitle);
    if (covers) {
      plan.keep.push({ id: covers.id, name: covers.name });
      continue;
    }
    const minYear = Math.max(m.minYear, newest - 15);
    // Paused only when the new search covers it whole: its years inside, and no higher price limit (a search he set
    // above My rules' price finds cars the new one won't).
    const inside = (s: SavedSearch) => s.minYear >= minYear && s.maxYear <= newest && (rules.maxAsking == null || (s.maxPrice != null && s.maxPrice <= rules.maxAsking));
    const replaced = sameCar.filter((s) => s.active && inside(s));
    // The limits he set carry over (miles, seller, ZIP): from a search it replaces, else another of this car; else none.
    const like = replaced[0] ?? sameCar.find((s) => s.active) ?? sameCar[0];
    const zip = like?.zip ?? existing.find((s) => s.zip)?.zip ?? null;
    plan.create.push({
      name: `${m.model}${hybrid ? " Hybrid" : ""}, every year from ${minYear} (My rules)`,
      make: m.make,
      model: m.model,
      hybrid,
      minYear,
      maxYear: newest,
      maxPrice: rules.maxAsking,
      maxMiles: like?.maxMiles ?? null,
      maxPerYear: like?.maxPerYear ?? null,
      seller: like?.seller ?? "all",
      cleanTitle: rules.cleanTitle,
      zip,
    });
    for (const s of replaced) plan.pause.push({ id: s.id, name: s.name });
  }
  return plan;
}
