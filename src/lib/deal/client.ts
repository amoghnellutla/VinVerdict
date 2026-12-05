import "server-only";
import { cacheLife } from "next/cache";
import { parseAutoDev, parseMarketCheck, type MarketCar } from "./market";

/**
 * Similar cars for sale anywhere in the US (no ZIP: nationwide), for the Deal finder. Server-only; keys never leave
 * the server and never appear in an error. Each distinct search is cached for a day, so checking the same car again
 * is free. Calls: 1 MarketCheck (2 when more than 50 match, or when fewer than 8 do and it widens), and 1 Auto.dev.
 */

export type MarketQuery = { make: string; model: string; year: number; miles: number; hybrid: boolean | null };

const DAY = 86_400;

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "VinVerdict/0.1", ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`); // never the URL: it holds the key
  return res.json();
}

/** One page of MarketCheck's used cars: this model year, this powertrain, within `band` miles of this car. */
async function marketCheckPage(q: MarketQuery, band: number, start: number, yearsAround = 0): Promise<{ cars: MarketCar[]; found: number }> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.MARKETCHECK_API_KEY;
  if (!key) return { cars: [], found: 0 };
  const p = new URLSearchParams({
    api_key: key, make: q.make.toLowerCase(), model: q.model.toLowerCase(),
    year: Array.from({ length: 2 * yearsAround + 1 }, (_, i) => q.year - yearsAround + i).join(","), car_type: "used",
    miles_range: `${Math.max(0, q.miles - band)}-${q.miles + band}`, rows: "50", start: String(start),
    // Only listings with a price (many dealer rows have none, and an unpriced car can't be compared).
    price_range: "1000-250000",
  });
  if (q.hybrid === true) p.set("powertrain_type", "HEV");
  if (q.hybrid === false) p.set("powertrain_type", "Combustion");
  const body = await getJson(`https://api.marketcheck.com/v2/search/car/active?${p}`);
  const found = Number((body as { num_found?: unknown })?.num_found);
  return { cars: parseMarketCheck(body), found: Number.isFinite(found) ? found : 0 };
}

/** One page of Auto.dev's listings for this model year (it can't filter by miles or powertrain; rank.ts does). */
async function autoDevPage(q: MarketQuery): Promise<MarketCar[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.AUTODEV_API_KEY;
  if (!key) return [];
  const p = new URLSearchParams({ "vehicle.make": q.make, "vehicle.model": q.model, "vehicle.year": String(q.year) });
  if (q.hybrid === true) p.set("vehicle.fuel", "Hybrid");
  return parseAutoDev(await getJson(`https://api.auto.dev/listings?${p}`, { Authorization: `Bearer ${key}` }));
}

export type MarketFetch = { lists: MarketCar[][]; found: number; calls: { marketcheck: number; autodev: number }; notes: string[] };

/** The similar cars from MarketCheck and Auto.dev. A failed source is skipped and said, never guessed. */
export async function fetchMarket(q: MarketQuery): Promise<MarketFetch> {
  const notes: string[] = [];
  const calls = { marketcheck: 0, autodev: 0 };
  const lists: MarketCar[][] = [];
  let found = 0;
  try {
    // The same model year within 15,000 miles first (what the ranking compares); only when fewer than 8 match, one
    // wider search (25,000 miles, a year either side) instead of a second page.
    calls.marketcheck++;
    const first = await marketCheckPage(q, 15_000, 0);
    lists.push(first.cars);
    found = first.found;
    if (first.found < 8) {
      calls.marketcheck++;
      const wide = await marketCheckPage(q, 25_000, 0, 1);
      lists.push(wide.cars);
      found = Math.max(found, wide.found);
    } else if (first.found > 50) {
      calls.marketcheck++;
      lists.push((await marketCheckPage(q, 15_000, 50)).cars);
    }
    if (first.found > 100) notes.push(`MarketCheck has ${first.found.toLocaleString("en-US")} similar cars; 100 of them are compared.`);
  } catch {
    notes.push("MarketCheck didn't answer just now: compared without its listings.");
  }
  try {
    calls.autodev++;
    lists.push(await autoDevPage(q));
  } catch {
    notes.push("Auto.dev didn't answer just now: compared without its listings.");
  }
  return { lists, found, calls, notes };
}
