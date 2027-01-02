/**
 * What the collector asks the listing sites for the nationwide profile (tools/auto_collect.py builds each site's
 * address from these and turns through them): one query for each model of the owner's own list (./seeds), and their names
 * for Craigslist's title search. Nothing else: until 2027-01-02 it also asked for 45 models he never named and for "any
 * sedan", and his own models were still waiting behind them. No query has a price. `budget` is what the collector's budget
 * lane asks for on top, in every run (tools/profile_jobs.py). Pure.
 */
import { NATIONWIDE_SEDAN } from "./policy";
import { CL_AREAS, FB_AREAS, STATES_AND_DC } from "./regions";
import { SEARCHED, seedId, seedYears, type Seed } from "./seeds";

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
const FAVORITES = ["accord", "camry"];
/** A model first sold fewer years ago than this isn't asked for at the budget price (its other queries have no price). */
const BUDGET_AGE = 8;
/** Model names in one Craigslist search: few enough that an area's list ends before Craigslist's own limit. */
export const WORDS_EACH = 12;

// A model he wants only as a hybrid is asked for with that word (its own query finds the titles that say it elsewhere). A
// name of one or two letters finds everything: those models have a longer one (`also`).
const namesOf = (seeds: readonly Seed[]) => {
  const plain = new Set(seeds.filter((x) => !x.hybrid).map((x) => x.model));
  const names = seeds.flatMap((x) => [...(x.model.length < 3 || (x.hybrid && plain.has(x.model)) ? [] : [x.hybrid ? `${x.model} hybrid` : x.model]), ...(x.also ?? [])]);
  return [...new Set(names.map((x) => x.toLowerCase()))];
};
const sets = (names: string[]) => Array.from({ length: Math.ceil(names.length / WORDS_EACH) }, (_, k) => names.slice(k * WORDS_EACH, (k + 1) * WORDS_EACH));

export function profileQueries(now = new Date()): ProfileQuery[] {
  const models = SEARCHED.map((x): ProfileQuery => {
    const [minYear, maxYear] = seedYears(x, now);
    return { id: seedId(x), kind: "model", make: x.make, model: x.model, hybrid: x.hybrid, minYear, maxYear, minPrice: null, maxPrice: null, ...(x.sites ? { sites: x.sites } : {}) };
  });
  const years = { minYear: NATIONWIDE_SEDAN.modelYearMin, maxYear: now.getUTCFullYear() + 1 };
  // "cars-", not the "names-" of the longer list before: the collector remembers each search by its id, and these are new ones.
  const words = sets(namesOf(SEARCHED)).map((names, k): ProfileQuery => ({ id: `cars-${k + 1}`, kind: "words", hybrid: null, ...years, minPrice: null, maxPrice: null, words: names }));
  return [...models, ...words];
}

export function profileBudget(now = new Date(), maxPrice = budgetMax()): ProfileBudget {
  const old = SEARCHED.filter((x) => !FAVORITES.includes(x.model.toLowerCase()) && x.from <= now.getUTCFullYear() + 1 - BUDGET_AGE);
  return { maxPrice, except: FAVORITES, models: old.map(seedId), words: sets(namesOf(old)) };
}

/** What op "searches" gives a collector that understands the profile, with its marker search. */
export function profilePlan(now = new Date()): ProfilePlan {
  return {
    // A new number empties the collector's line of listings to open, which was filled by another list of cars.
    rev: 2,
    queries: profileQueries(now),
    budget: profileBudget(now),
    regions: [
      ...STATES_AND_DC.flatMap((st) => CL_AREAS[st].map((hub): ProfileRegion => ({ states: [st], kind: "cl", hub }))),
      ...FB_AREAS.map((x): ProfileRegion => ({ states: x.states, kind: "fb", hub: x.hub })),
    ],
  };
}
