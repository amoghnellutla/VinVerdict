/**
 * What the collector asks the listing sites for the nationwide profile (tools/auto_collect.py builds each site's
 * address from these and turns through them): one query per seed car, and body and price-band queries that need no model
 * name, so a sedan nobody thought of is found too. The bands only cut a long result list into parts that can be read to
 * their end: nothing is ever ruled out for its price. The first two lists overlap on purpose. `budget` is what the
 * collector's budget lane asks for on top, in every run (tools/profile_jobs.py). Pure.
 */
import { NATIONWIDE_SEDAN } from "./policy";
import { CL_AREAS, FB_AREAS, STATES_AND_DC } from "./regions";
import { seedId, SEEDS, seedYears, type Seed } from "./seeds";

export type ProfileQuery = {
  id: string;
  kind: "model" | "body" | "words";
  /** For kind "model" (the site's make and model). */
  make?: string;
  model?: string;
  hybrid: boolean | null;
  minYear: number;
  maxYear: number;
  minPrice: number | null;
  maxPrice: number | null;
  sites?: Seed["sites"];
  /** For kind "words": a listing's title must name one of these (Craigslist's own "a|b|c" search). */
  words?: string[];
};
export type ProfileRegion = { states: string[]; kind: "cl" | "fb"; hub: string };
/**
 * The budget lane: cheap cars besides the two he searches by name. Discovery only: these cars, and dearer ones, are still
 * found by every other query, and a car with no price by the model and name queries, which ask for no price at all.
 */
export type ProfileBudget = {
  /** The dearest car its searches ask for. Never a limit on what he may be shown. */
  maxPrice: number;
  /** Models (as `askKey` spells them) whose listings it opens last: his own searches read those. */
  except: string[];
  /** Ids of the model queries it asks with that price, one at a time. */
  models: string[];
  /** Model names for a Craigslist search of private sellers, a set at a time. */
  words: string[][];
};
export type ProfilePlan = { rev: number; queries: ProfileQuery[]; regions: ProfileRegion[]; budget: ProfileBudget };

export const BUDGET_MAX = 4_000;
/** The budget lane's highest price: BUDGET_DISCOVERY_MAX when it's a whole number of dollars from 1,000 to 12,000, else $4,000. */
export function budgetMax(raw: string | undefined = process.env.BUDGET_DISCOVERY_MAX): number {
  const n = /^\d{4,5}$/.test(raw?.trim() ?? "") ? Number(raw) : NaN;
  return n >= 1_000 && n <= 12_000 ? n : BUDGET_MAX;
}
/** Where the body queries are cut. Discovery only. */
export const bands = (low = BUDGET_MAX): [number | null, number | null][] => [[null, low], [low, 15_000], [15_000, null]];
const FAVORITES = ["accord", "camry"];
/** A model first sold fewer years ago than this isn't asked for at the budget price (its other queries have no price). */
const BUDGET_AGE = 8;
/** Model names in one Craigslist search: few enough that an area's list ends before Craigslist's own limit. */
export const WORDS_EACH = 12;

// A name of one or two letters finds everything, so the body queries cover it.
const namesOf = (seeds: readonly Seed[]) => [...new Set(seeds.flatMap((x) => [x.model, ...(x.also ?? [])]).map((x) => x.toLowerCase()))].filter((x) => x.replace(/[^a-z0-9]/g, "").length >= 3);
const sets = (names: string[]) => Array.from({ length: Math.ceil(names.length / WORDS_EACH) }, (_, k) => names.slice(k * WORDS_EACH, (k + 1) * WORDS_EACH));

export function profileQueries(now = new Date(), low = budgetMax()): ProfileQuery[] {
  const newest = now.getUTCFullYear() + 1;
  const years = { minYear: NATIONWIDE_SEDAN.modelYearMin, maxYear: newest };
  const models = SEEDS.map((x): ProfileQuery => {
    const [minYear, maxYear] = seedYears(x, now);
    return { id: seedId(x), kind: "model", make: x.make, model: x.model, hybrid: x.hybrid, minYear, maxYear, minPrice: null, maxPrice: null, ...(x.sites ? { sites: x.sites } : {}) };
  });
  const bodies = [null, true].flatMap((hybrid) => bands(low).map(([minPrice, maxPrice]): ProfileQuery => ({
    id: `sedan${hybrid ? "-hybrid" : ""}-${minPrice == null ? "low" : maxPrice == null ? "high" : "mid"}`, kind: "body", hybrid, ...years, minPrice, maxPrice,
  })));
  // Each name once, in the seeds' order.
  const words = sets(namesOf(SEEDS)).map((names, k): ProfileQuery => ({ id: `names-${k + 1}`, kind: "words", hybrid: null, ...years, minPrice: null, maxPrice: null, words: names }));
  return [...models, ...bodies, ...words];
}

export function profileBudget(now = new Date(), maxPrice = budgetMax()): ProfileBudget {
  const old = SEEDS.filter((x) => !FAVORITES.includes(x.model.toLowerCase()) && x.from <= now.getUTCFullYear() + 1 - BUDGET_AGE);
  return { maxPrice, except: FAVORITES, models: old.map(seedId), words: sets(namesOf(old)) };
}

/** What op "searches" gives a collector that understands the profile, with its marker search. */
export function profilePlan(now = new Date()): ProfilePlan {
  return {
    rev: 1,
    queries: profileQueries(now),
    budget: profileBudget(now),
    regions: [
      ...STATES_AND_DC.flatMap((st) => CL_AREAS[st].map((hub): ProfileRegion => ({ states: [st], kind: "cl", hub }))),
      ...FB_AREAS.map((x): ProfileRegion => ({ states: x.states, kind: "fb", hub: x.hub })),
    ],
  };
}
