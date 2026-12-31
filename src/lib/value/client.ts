import "server-only";
import { cacheLife } from "next/cache";
import { withinBudget } from "@/lib/budget";
import { metered, type Claim } from "@/lib/meter";
import { powertrainBatch } from "@/lib/nhtsa/client";
import { estimateFromComps, type Comp, type CompTarget } from "./comps";
import { FEED_ON } from "@/lib/deal/client";
import { feedModels } from "@/lib/deal/market";
import type { PriceSources } from "./estimate";
import { parseAutoDevComps, parseMarketCheckComps } from "./parse";

/**
 * Fetch the three price sources (feature 2, PLAN.md §5). Server-only: keys
 * never leave the server. Quota per check, each cached for a day so the same
 * car or model again is free:
 *   - MarketCheck Price (needs a VIN): 1 MarketCheck call
 *   - Recently sold nearby (MarketCheck recents?sold=true): 1 MarketCheck call
 *   - For sale now nearby (Auto.dev listings): 1 Auto.dev call
 * A failed source is skipped; the others still answer.
 */

const TIMEOUT_MS = 12_000;
const DAY = 86_400;

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "VinVerdict/0.1", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // Never put the URL in errors: MarketCheck's key is a query parameter.
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function marketCheckPrice(vin: string, milesRounded: number, zip: string): Promise<number | null> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.MARKETCHECK_API_KEY;
  if (!key) return null;
  const q = new URLSearchParams({ api_key: key, vin, miles: String(milesRounded), dealer_type: "independent", zip });
  const body = (await getJson(`https://api.marketcheck.com/v2/predict/car/us/marketcheck_price?${q}`)) as { marketcheck_price?: unknown };
  const p = typeof body?.marketcheck_price === "number" ? body.marketcheck_price : null;
  return p && p > 500 && p < 1_000_000 ? Math.round(p) : null;
}

async function soldNearby(year: number, make: string, model: string, zip: string, hybrid: boolean | null = null): Promise<Comp[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.MARKETCHECK_API_KEY;
  if (!key) return [];
  const q = new URLSearchParams({
    api_key: key, year: [year - 1, year, year + 1].join(","), make, model, zip,
    radius: "100", rows: "50", car_type: "used", sold: "true",
  });
  // A hybrid against hybrids only, a gas car against gas cars (the same filter as Auto search's dealer search).
  if (hybrid === true) q.set("powertrain_type", "HEV");
  if (hybrid === false) q.set("powertrain_type", "Combustion");
  return parseMarketCheckComps(await getJson(`https://api.marketcheck.com/v2/search/car/recents?${q}`), true);
}

async function forSaleNearby(year: number, make: string, model: string, zip: string, hybrid: boolean | null = null): Promise<Comp[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.AUTODEV_API_KEY;
  if (!key) return [];
  const q = new URLSearchParams({ "vehicle.make": make, "vehicle.model": FEED_ON ? feedModels(model, hybrid) : model, "vehicle.year": String(year), zip, distance: "100" });
  // Auto.dev can ask for hybrids only; it has no gas-only filter.
  if (hybrid === true) q.set("vehicle.fuel", "Hybrid");
  return parseAutoDevComps(await getJson(`https://api.auto.dev/listings?${q}`, { Authorization: `Bearer ${key}` }));
}

/** MarketCheck's sold-price model alone (owner checks whose miles were only found during the lookup). */
export async function fetchPredicted(claim: Claim, vin: string, miles: number, zip: string): Promise<number | null> {
  try {
    return await metered(claim, "marketcheck", () => marketCheckPrice(vin, Math.round(miles / 1000) * 1000, zip));
  } catch {
    return null;
  }
}

export type PriceCar = { vin: string | null; year: number; make: string; model: string; trim: string | null; miles: number | null; zip: string; /** `hybridForPricing`: the similar cars are hybrids (true), gas (false), or either (null). */ hybrid?: boolean | null };

export type PriceCheck = PriceSources & {
  /** Sources that failed (shown as a note). */
  failed: string[];
  /** Real API calls made, roughly (cached answers cost nothing). */
  calls: number;
  /** What NHTSA's decode of the similar cars' VINs changed ("12 were gas cars by their VIN: left out"), if anything. */
  powertrainNote?: string | null;
};

/**
 * A hybrid's similar cars are hybrids, a gas car's are gas, by each car's VIN (NHTSA's batch decode: free, cached for
 * weeks, 50 VINs a call, at most 150, within 8 seconds). The listing searches' own filters aren't enough: on Dec 16
 * MarketCheck's ended listings for a 2015 Accord Hybrid Touring came back as gas Accords (LX, Sport, EX-L V6, a 2016
 * EX) with the hybrid filter set. A car NHTSA can't place, or with no VIN, stays. Not confirmed in time: all stay, said.
 */
export async function sameKindOnly(lists: Comp[][], hybrid: boolean | null): Promise<{ lists: Comp[][]; note: string | null }> {
  if (hybrid == null) return { lists, note: null };
  const vins = [...new Set(lists.flat().flatMap((c) => (c.vin ? [c.vin] : [])))].sort().slice(0, 150);
  if (!vins.length) return { lists, note: null };
  const chunks = Array.from({ length: Math.ceil(vins.length / 50) }, (_, i) => vins.slice(i * 50, i * 50 + 50));
  const got = await withinBudget(Promise.all(chunks.map((c) => powertrainBatch(c))), 8_000).catch(() => null);
  if (!got) return { lists, note: `NHTSA didn't confirm the similar cars' powertrains in time, so some may be ${hybrid ? "gas cars" : "hybrids"}.` };
  const by: Record<string, boolean | null> = Object.assign({}, ...got);
  const other = (c: Comp) => !!c.vin && by[c.vin] != null && by[c.vin] !== hybrid;
  const left = new Set(lists.flat().filter(other).map((c) => c.vin));
  const kind = hybrid ? "gas cars" : "hybrids";
  return {
    lists: lists.map((l) => l.filter((c) => !other(c))),
    note: left.size ? `${left.size} similar ${left.size === 1 ? `car was ${hybrid ? "a gas car" : "a hybrid"}` : `cars were ${kind}`} by ${left.size === 1 ? "its" : "their"} VIN (NHTSA): left out of the price.` : null,
  };
}

export async function fetchPriceSources(claim: Claim, car: PriceCar, opts: { skipPriceModel?: boolean } = {}): Promise<PriceCheck> {
  const target: CompTarget = { year: car.year, miles: car.miles, trim: car.trim };
  const failed: string[] = [];
  const make = car.make.toLowerCase();
  const model = car.model.toLowerCase();
  const priced = car.vin && car.miles !== null && !opts.skipPriceModel ? { vin: car.vin, miles: car.miles } : null;
  const [p, s, a] = await Promise.allSettled([
    priced ? metered(claim, "marketcheck", () => marketCheckPrice(priced.vin, Math.round(priced.miles / 1000) * 1000, car.zip)) : Promise.resolve(null),
    metered(claim, "marketcheck", () => soldNearby(car.year, make, model, car.zip, car.hybrid ?? null)),
    metered(claim, "autodev", () => forSaleNearby(car.year, make, model, car.zip, car.hybrid ?? null)),
  ]);
  if (p.status === "rejected") failed.push("MarketCheck Price");
  if (s.status === "rejected") failed.push("recently ended listings");
  if (a.status === "rejected") failed.push("listings for sale");
  for (const r of [p, s, a]) if (r.status === "rejected") console.error("price source failed", r.reason instanceof Error ? r.reason.message : "unknown");
  // Only cars of the same kind (hybrid or gas), by their VINs.
  const same = await sameKindOnly([s.status === "fulfilled" ? s.value : [], a.status === "fulfilled" ? a.value : []], car.hybrid ?? null);
  const [soldList, activeList] = same.lists;
  const soldComps = soldList;
  const days = soldComps.map((c) => c.daysOnMarket).filter((d): d is number => typeof d === "number" && d > 0 && d < 400).sort((x, y) => x - y);
  return {
    marketDays: days.length >= 5 ? days[days.length >> 1] : null,
    predicted: p.status === "fulfilled" ? p.value : null,
    sold: s.status === "fulfilled" ? estimateFromComps(soldList, target) : null,
    active: a.status === "fulfilled" ? estimateFromComps(activeList, target) : null,
    zip: car.zip,
    comps: {
      sold: soldList,
      active: activeList,
      target,
    },
    failed,
    powertrainNote: same.note,
    calls: (priced ? 1 : 0) + 2,
  };
}
