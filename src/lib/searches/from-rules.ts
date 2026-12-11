/**
 * "Set up my searches from My rules" (Amogh 2026-12-10: every year from 2013, judged by generation, each with its own
 * price limit). Each car in My rules becomes one search per price band: its years split where its price limit changes
 * (a 2015-2017 limit equal to the main one adds no search), so a Camry Hybrid with 2021+ up to $20,000 and the rest
 * up to $15,000 is two searches. One search per band, not per generation: each search is up to 3 MarketCheck calls a
 * day, and the free 500 a month don't cover one per generation. Each search ranks its deals within each generation
 * (lib/searches/review.ts). Searches of the same car the new ones cover are paused, never deleted. Pure.
 */

import { maxAskingFor, type BuyerRules, type ModelRule } from "@/lib/rules/rules";
import type { SavedSearch, SearchInput } from "./match";

export type RulesPlan = {
  create: SearchInput[];
  /** Active searches the new ones cover. */
  pause: { id: number; name: string }[];
  /** Searches that already cover a band of a car in My rules. */
  keep: { id: number; name: string }[];
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/** A car's years from its first to the newest, split where its price limit changes. */
export function priceBands(rules: BuyerRules, m: ModelRule, newest: number): { from: number; to: number; max: number | null }[] {
  const first = Math.max(m.minYear, newest - 15);
  const out: { from: number; to: number; max: number | null }[] = [];
  for (let y = first; y <= newest; y++) {
    const max = maxAskingFor(rules, { make: m.make, model: m.model, year: y }).max;
    const last = out[out.length - 1];
    if (last && last.max === max) last.to = y;
    else out.push({ from: y, to: y, max });
  }
  return out;
}

export function searchesFromRules(rules: BuyerRules, existing: SavedSearch[], now = new Date()): RulesPlan {
  const newest = now.getFullYear() + 1;
  const plan: RulesPlan = { create: [], pause: [], keep: [] };
  const paused = new Set<number>();
  for (const m of rules.models) {
    const hybrid = m.hybrid ? true : null;
    const sameCar = existing.filter((s) => same(s.make, m.make) && same(s.model, m.model) && (hybrid ? s.hybrid === true : s.hybrid !== true));
    const bands = priceBands(rules, m, newest);
    const first = bands[0]?.from ?? m.minYear;
    // Covered whole by the new searches: its years inside the car's range, and at no year a higher price limit than
    // My rules give that year (a search he set above them finds cars the new ones won't).
    const maxAt = (y: number) => maxAskingFor(rules, { make: m.make, model: m.model, year: y }).max;
    const inside = (s: SavedSearch) => {
      if (s.minYear < first || s.maxYear > newest) return false;
      for (let y = s.minYear; y <= s.maxYear; y++) {
        const cap = maxAt(y);
        if (cap != null && (s.maxPrice == null || s.maxPrice > cap)) return false;
      }
      return true;
    };
    // Already there: an active search of exactly this band (an open band made last year ends a year earlier).
    const covered = (b: { from: number; to: number; max: number | null }) =>
      sameCar.find((s) => s.active && s.minYear === b.from && s.maxYear <= b.to && s.maxYear >= (b.to >= newest ? newest - 1 : b.to) && s.maxPrice === b.max && s.cleanTitle === rules.cleanTitle);
    const replaced = sameCar.filter((s) => s.active && inside(s) && !bands.some((b) => covered(b)?.id === s.id));
    // The limits he set carry over (miles, seller, ZIP): from a search it replaces, else another of this car; else none.
    const like = replaced[0] ?? sameCar.find((s) => s.active) ?? sameCar[0];
    const zip = like?.zip ?? existing.find((s) => s.zip)?.zip ?? null;
    const name = `${m.model}${hybrid ? " Hybrid" : ""}`;
    for (const b of bands) {
      const has = covered(b);
      if (has) {
        plan.keep.push({ id: has.id, name: has.name });
        continue;
      }
      const years = b.to >= newest ? `${b.from} and newer` : `${b.from}–${b.to}`;
      plan.create.push({
        name: `${name} ${years}${b.max != null ? `, up to ${usd(b.max)}` : ""} (My rules)`,
        make: m.make,
        model: m.model,
        hybrid,
        minYear: b.from,
        maxYear: b.to,
        maxPrice: b.max,
        maxMiles: like?.maxMiles ?? null,
        maxPerYear: like?.maxPerYear ?? null,
        seller: like?.seller ?? "all",
        cleanTitle: rules.cleanTitle,
        zip,
      });
    }
    // Only when something new replaces them.
    if (plan.create.some((c) => same(c.make, m.make) && same(c.model, m.model))) {
      for (const s of replaced) if (!paused.has(s.id)) {
        paused.add(s.id);
        plan.pause.push({ id: s.id, name: s.name });
      }
    }
  }
  return plan;
}
