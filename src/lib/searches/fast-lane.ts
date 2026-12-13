/**
 * The Craigslist fast lane (Amogh 2026-12-13: "VinVerdict everywhere", step 2b). The PC agent (agent/, Go) reads
 * Craigslist's plain search pages every few minutes, opens each new listing, and sends it here (op "fresh"): a new
 * car priced right reaches the phone minutes after it's posted, not at the next 6-hourly run, when the first callers
 * have already taken it. Pure: which pages to read, and how often.
 *
 * Polite by design: the areas near the search's ZIP every round, the rest a few per round in turn (each about every
 * half hour), one page at a time with a pause; Craigslist answering "too many" stops the lane for an hour (agent).
 */

import { milesBetween, zipPoint } from "@/lib/geo/distance";
import type { SavedSearch } from "./match";
import { baitFloor } from "./review";

/** The Craigslist areas the PC collector searches (tools/auto_collect.py CL_SITES, kept the same by a test), with each city's map point. */
export const CL_SITES: readonly { site: string; lat: number; lng: number }[] = [
  { site: "newyork", lat: 40.71, lng: -74.01 },
  { site: "philadelphia", lat: 39.95, lng: -75.17 },
  { site: "boston", lat: 42.36, lng: -71.06 },
  { site: "washingtondc", lat: 38.91, lng: -77.04 },
  { site: "baltimore", lat: 39.29, lng: -76.61 },
  { site: "pittsburgh", lat: 40.44, lng: -80.0 },
  { site: "atlanta", lat: 33.75, lng: -84.39 },
  { site: "charlotte", lat: 35.23, lng: -80.84 },
  { site: "raleigh", lat: 35.78, lng: -78.64 },
  { site: "nashville", lat: 36.16, lng: -86.78 },
  { site: "miami", lat: 25.76, lng: -80.19 },
  { site: "tampa", lat: 27.95, lng: -82.46 },
  { site: "orlando", lat: 28.54, lng: -81.38 },
  { site: "chicago", lat: 41.88, lng: -87.63 },
  { site: "detroit", lat: 42.33, lng: -83.05 },
  { site: "cleveland", lat: 41.5, lng: -81.69 },
  { site: "columbus", lat: 39.96, lng: -83.0 },
  { site: "indianapolis", lat: 39.77, lng: -86.16 },
  { site: "minneapolis", lat: 44.98, lng: -93.27 },
  { site: "stlouis", lat: 38.63, lng: -90.2 },
  { site: "kansascity", lat: 39.1, lng: -94.58 },
  { site: "dallas", lat: 32.78, lng: -96.8 },
  { site: "houston", lat: 29.76, lng: -95.37 },
  { site: "austin", lat: 30.27, lng: -97.74 },
  { site: "sanantonio", lat: 29.42, lng: -98.49 },
  { site: "denver", lat: 39.74, lng: -104.99 },
  { site: "phoenix", lat: 33.45, lng: -112.07 },
  { site: "saltlakecity", lat: 40.76, lng: -111.89 },
  { site: "lasvegas", lat: 36.17, lng: -115.14 },
  { site: "losangeles", lat: 34.05, lng: -118.24 },
  { site: "sandiego", lat: 32.72, lng: -117.16 },
  { site: "sfbay", lat: 37.77, lng: -122.42 },
  { site: "sacramento", lat: 38.58, lng: -121.49 },
  { site: "portland", lat: 45.52, lng: -122.68 },
  { site: "seattle", lat: 47.61, lng: -122.33 },
];

/** An area this close to the search's ZIP is read every round (a car he could see this week). */
export const NEAR_MILES = 300;
/** Minutes between rounds (the agent reads its plan; at night it slows to every 15). */
export const FAST_EVERY = 5;
/** Far areas read per round, in turn: 35 areas, about every half hour each. */
export const FAR_PER_ROUND = 6;

/** `words`: what a card's title must name to be opened (Craigslist's search also returns other cars: an Audi A4 and a
 * Prius Prime for "Camry hybrid", Dec 13). */
export type FastPage = { search: number; site: string; url: string; near: boolean; words: string[] };
export type FastPlan = { every: number; farPerRound: number; pages: FastPage[] };

/**
 * A search's newest-first Craigslist page for one area: the cars-and-trucks category, the model's words (Craigslist
 * needs every word in the title, so not the make), its years, from its believable-price floor up to its most.
 */
export function clSearchUrl(s: Pick<SavedSearch, "model" | "hybrid" | "minYear" | "maxYear" | "maxPrice" | "maxMiles" | "seller" | "market">, site: string): string {
  const q = new URLSearchParams({ cat: "cta", query: `${s.model}${s.hybrid ? " hybrid" : ""}`, min_auto_year: String(s.minYear), max_auto_year: String(s.maxYear), min_price: String(baitFloor(s) ?? 1000), sort: "date" });
  if (s.maxPrice) q.set("max_price", String(s.maxPrice));
  if (s.maxMiles) q.set("max_auto_miles", String(s.maxMiles));
  if (s.seller === "private") q.set("purveyor", "owner");
  else if (s.seller === "dealer") q.set("purveyor", "dealer");
  return `https://www.craigslist.org/search/area/${site}?${q}`;
}

export function fastPlan(searches: SavedSearch[]): FastPlan {
  const pages: FastPage[] = [];
  for (const s of searches) {
    const home = zipPoint(s.zip);
    const words = titleWords(s.model);
    for (const c of CL_SITES) {
      const near = !!home && milesBetween(home, { lat: c.lat, lng: c.lng }) <= NEAR_MILES;
      pages.push({ search: s.id, site: c.site, url: clSearchUrl(s, c.site), near, words });
    }
  }
  // Near areas first, so a short round still covers them.
  pages.sort((a, b) => Number(b.near) - Number(a.near));
  return { every: FAST_EVERY, farPerRound: FAR_PER_ROUND, pages };
}

/** The model's words a card title must have, lower case and without dashes ("CR-V" → "crv": titles write it both ways). */
export function titleWords(model: string): string[] {
  return model.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, "")).filter((w) => w.length >= 2).slice(0, 3);
}

/** A Craigslist listing's own address, the only kind the fast lane sends (www.craigslist.org/view/d/... or an area's /d/...). */
export function isClListing(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && /(^|\.)craigslist\.org$/.test(url.hostname) && /\/(?:view\/)?d\/[^/]+\/[A-Za-z0-9]+(?:\.html)?$/.test(url.pathname);
  } catch {
    return false;
  }
}
