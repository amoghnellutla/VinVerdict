/**
 * What the collector asks the listing sites for the nationwide profile (tools/auto_collect.py builds each site's
 * address from these and turns through them): one query per seed car, and body and price-band queries that need no model
 * name, so a sedan nobody thought of is found too. The bands only cut a long result list into parts that can be read to
 * their end: nothing is ever ruled out for its price. The first two lists overlap on purpose. Pure.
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
export type ProfilePlan = { rev: number; queries: ProfileQuery[]; regions: ProfileRegion[] };

/** Where the body queries are cut. Discovery only. */
export const BANDS: [number | null, number | null][] = [[null, 4_000], [4_000, 15_000], [15_000, null]];
/** Model names in one Craigslist search: few enough that an area's list ends before Craigslist's own limit. */
export const WORDS_EACH = 12;

export function profileQueries(now = new Date()): ProfileQuery[] {
  const newest = now.getUTCFullYear() + 1;
  const years = { minYear: NATIONWIDE_SEDAN.modelYearMin, maxYear: newest };
  const models = SEEDS.map((x): ProfileQuery => {
    const [minYear, maxYear] = seedYears(x, now);
    return { id: seedId(x), kind: "model", make: x.make, model: x.model, hybrid: x.hybrid, minYear, maxYear, minPrice: null, maxPrice: null, ...(x.sites ? { sites: x.sites } : {}) };
  });
  const bodies = [null, true].flatMap((hybrid) => BANDS.map(([minPrice, maxPrice]): ProfileQuery => ({
    id: `sedan${hybrid ? "-hybrid" : ""}-${minPrice == null ? "low" : maxPrice == null ? "high" : "mid"}`, kind: "body", hybrid, ...years, minPrice, maxPrice,
  })));
  // Each name once, in the seeds' order. A name of one or two letters finds everything, so the body queries cover it.
  const names = [...new Set(SEEDS.flatMap((x) => [x.model, ...(x.also ?? [])]).map((x) => x.toLowerCase()))].filter((x) => x.replace(/[^a-z0-9]/g, "").length >= 3);
  const words = Array.from({ length: Math.ceil(names.length / WORDS_EACH) }, (_, k): ProfileQuery => ({ id: `names-${k + 1}`, kind: "words", hybrid: null, ...years, minPrice: null, maxPrice: null, words: names.slice(k * WORDS_EACH, (k + 1) * WORDS_EACH) }));
  return [...models, ...bodies, ...words];
}

/** What op "searches" gives a collector that understands the profile, with its marker search. */
export function profilePlan(now = new Date()): ProfilePlan {
  return {
    rev: 1,
    queries: profileQueries(now),
    regions: [
      ...STATES_AND_DC.flatMap((st) => CL_AREAS[st].map((hub): ProfileRegion => ({ states: [st], kind: "cl", hub }))),
      ...FB_AREAS.map((x): ProfileRegion => ({ states: x.states, kind: "fb", hub: x.hub })),
    ],
  };
}
