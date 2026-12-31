import "server-only";
import { cacheLife } from "next/cache";
import { dealerSite } from "./fees";
import { readFee } from "./page-fee";
import { feedModels, parseAutoDev, parseMarketCheck, withVinPowertrain, type MarketCar } from "./market";
import { powertrainBatch } from "@/lib/nhtsa/client";
import { withinBudget } from "@/lib/budget";
import { metered, type Claim } from "@/lib/meter";
import { checkVin } from "@/lib/vin";
import { milesCap } from "./insights";
import { parseStats, type PriceStats } from "./national";

/**
 * Similar cars for sale anywhere in the US, for the Deal finder, with the national picture: MarketCheck's count and
 * price percentiles over EVERY matching car in the country, the cheapest of them car by car, similar cars that sold
 * in the last 90 days nationwide, private sellers nationwide, and newer or lower-mileage cars for about the same
 * money. Plus each dealer's doc fee read from its own website. Server-only; keys never leave the server and never
 * appear in an error. Each distinct search is cached for a day, so checking the same car again is free.
 * MarketCheck calls: 1–3 for cars for sale (widened until 20 similar cars), 1 sold, 1 private sellers, 1 newer or
 * lower-mileage cars. Auto.dev: 1.
 */

export type MarketQuery = { make: string; model: string; year: number; miles: number; hybrid: boolean | null; zip?: string | null };

const DAY = 86_400;
/** Enough similar cars for a top-1% call (rank.ts needs 20). */
export const ENOUGH_CARS = 20;
/** Every state and DC: MarketCheck's sold search needs a place, and a list of all of them is the whole country. */
const ALL_STATES = "AL,AK,AZ,AR,CA,CO,CT,DE,DC,FL,GA,HI,ID,IL,IN,IA,KS,KY,LA,ME,MD,MA,MI,MN,MS,MO,MT,NE,NV,NH,NJ,NM,NY,NC,ND,OH,OK,OR,PA,RI,SC,SD,TN,TX,UT,VT,VA,WA,WV,WI,WY";

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "VinVerdict/0.1", ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`); // never the URL: it holds the key
  return res.json();
}

type McSearch = {
  endpoint: "active" | "recents" | "fsbo/active";
  years: number[];
  miles: [number, number];
  /** Cheapest first (so the fetched cars are the cheapest in the country). */
  cheapest?: boolean;
  /** Ask for the price percentiles over every match. */
  stats?: boolean;
  sold?: boolean;
  /** Filter by powertrain (private-seller rows rarely carry it, so that search leaves it off). */
  powertrain?: boolean;
  /** Highest asking price (a saved search's limit). */
  maxPrice?: number | null;
  /** Which row to start at (MarketCheck pages are 50 rows). */
  start?: number;
};

/** One MarketCheck search, nationwide. */
async function mcSearch(q: MarketQuery, s: McSearch): Promise<{ cars: MarketCar[]; found: number; stats: PriceStats | null }> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.MARKETCHECK_API_KEY;
  if (!key) return { cars: [], found: 0, stats: null };
  const p = new URLSearchParams({
    api_key: key, make: q.make.toLowerCase(), model: q.model.toLowerCase(), year: s.years.join(","), car_type: "used",
    miles_range: `${Math.max(0, s.miles[0])}-${s.miles[1]}`, rows: "50",
    // Only listings with a price (many dealer rows have none, and an unpriced car can't be compared).
    price_range: `1000-${s.maxPrice ?? 250_000}`,
  });
  if (s.powertrain !== false && q.hybrid === true) p.set("powertrain_type", "HEV");
  if (s.powertrain !== false && q.hybrid === false) p.set("powertrain_type", "Combustion");
  if (s.cheapest) {
    p.set("sort_by", "price");
    p.set("sort_order", "asc");
  }
  if (s.stats) p.set("stats", "price");
  if (s.start) p.set("start", String(s.start));
  if (s.sold) {
    p.set("sold", "true");
    p.set("state", ALL_STATES);
  }
  const body = await getJson(`https://api.marketcheck.com/v2/search/car/${s.endpoint}?${p}`);
  const found = Number((body as { num_found?: unknown })?.num_found);
  return { cars: parseMarketCheck(body), found: Number.isFinite(found) ? found : 0, stats: s.stats ? parseStats(body) : null };
}

/** One page of Auto.dev's listings for this model year (it can't filter by miles or powertrain; rank.ts does). */
async function autoDevPage(q: MarketQuery): Promise<MarketCar[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.AUTODEV_API_KEY;
  if (!key) return [];
  const p = new URLSearchParams({ "vehicle.make": q.make, "vehicle.model": feedModels(q.model, q.hybrid), "vehicle.year": String(q.year) });
  if (q.hybrid === true) p.set("vehicle.fuel", "Hybrid");
  return parseAutoDev(await getJson(`https://api.auto.dev/listings?${p}`, { Authorization: `Bearer ${key}` }));
}

/** A national summary and the rule it was searched with ("2023, 89,552 to 119,552 miles"). */
export type NationalSearch = { stats: PriceStats; years: [number, number]; miles: [number, number] };

export type MarketFetch = {
  lists: MarketCar[][];
  /** The cheapest similar cars for sale nationwide, from the same search as `national` (for the exact count). */
  cheapest: MarketCar[];
  national: NationalSearch | null;
  sold: MarketCar[];
  soldNational: NationalSearch | null;
  /** Private sellers found nationwide. */
  privateFound: number;
  found: number;
  notes: string[];
};

/** Most MarketCheck calls one search can make (quota is checked for this many first). */
export const MAX_MARKET_CALLS = { marketcheck: 6, autodev: 1 };

/**
 * Everything the Deal finder compares, nationwide. The ranking search widens until 20 similar cars match (the same
 * year within 15,000 miles, then a year either side within 25,000, then two years within 40,000). A failed source is
 * skipped and said, never guessed.
 */
export async function fetchMarket(q: MarketQuery, claim: Claim): Promise<MarketFetch> {
  const notes: string[] = [];
  const lists: MarketCar[][] = [];
  const around = (n: number) => Array.from({ length: 2 * n + 1 }, (_, i) => q.year - n + i);
  const band = (b: number): [number, number] => [Math.max(0, q.miles - b), q.miles + b];
  const counted = <T,>(source: "marketcheck" | "autodev", fail: string, empty: T) => (job: () => Promise<T>) =>
    metered(claim, source, job).catch(() => { notes.push(fail); return empty; });

  const [sold, privateSellers, better, ad] = await Promise.all([
    counted("marketcheck", "MarketCheck's recently sold cars didn't load just now.", { cars: [] as MarketCar[], found: 0, stats: null as PriceStats | null })(
      () => mcSearch(q, { endpoint: "recents", years: around(1), miles: band(25_000), sold: true, stats: true }),
    ),
    counted("marketcheck", "MarketCheck's private sellers didn't load just now.", { cars: [] as MarketCar[], found: 0, stats: null as PriceStats | null })(
      () => mcSearch(q, { endpoint: "fsbo/active", years: around(1), miles: band(25_000), powertrain: false }),
    ),
    // Newer (up to two model years) or lower-mileage cars, cheapest first: "a better car for the same money".
    counted("marketcheck", "", { cars: [] as MarketCar[], found: 0, stats: null as PriceStats | null })(
      () => mcSearch(q, { endpoint: "active", years: [q.year, q.year + 1, q.year + 2], miles: [0, q.miles + 10_000], cheapest: true }),
    ),
    counted("autodev", "Auto.dev didn't answer just now: compared without its listings.", [] as MarketCar[])(() => autoDevPage(q)),
  ]);
  lists.push(ad, privateSellers.cars.map((c) => ({ ...c, seller: "private" as const })), better.cars);

  let national: NationalSearch | null = null;
  let cheapest: MarketCar[] = [];
  let found = 0;
  try {
    const steps: [number, number][] = [[15_000, 0], [25_000, 1], [40_000, 2]];
    for (const [b, n] of steps) {
      const page = await metered(claim, "marketcheck", () => mcSearch(q, { endpoint: "active", years: around(n), miles: band(b), cheapest: true, stats: true }));
      lists.push(page.cars);
      cheapest = page.cars;
      found = page.found;
      if (page.stats) national = { stats: page.stats, years: [q.year - n, q.year + n], miles: band(b) };
      if (page.found >= ENOUGH_CARS) break;
    }
  } catch {
    notes.push("MarketCheck didn't answer just now: compared without its listings.");
  }
  // Every similar car's powertrain from its VIN (NHTSA, free), so a hybrid is compared only with hybrids.
  const confirmed = await confirmPowertrains([...lists, cheapest, sold.cars], notes, q.hybrid);
  const [cheapestOut, soldOut] = confirmed.splice(lists.length, 2);
  lists.splice(0, lists.length, ...confirmed);
  return {
    lists,
    cheapest: cheapestOut,
    national,
    sold: soldOut.map((c) => ({ ...c, id: `sold:${c.id}` })),
    soldNational: sold.stats ? { stats: sold.stats, years: [q.year - 1, q.year + 1], miles: band(25_000) } : null,
    privateFound: privateSellers.found,
    found,
    notes: notes.filter(Boolean),
  };
}

/**
 * The similar cars' powertrains from their VINs: one NHTSA batch call per 50 VINs (free, cached for weeks), at most
 * 200 VINs, within 8 seconds. When NHTSA is late the listing sites' labels stay, and the page says so.
 */
async function confirmPowertrains(lists: MarketCar[][], notes: string[], hybrid: boolean | null): Promise<MarketCar[][]> {
  const vins = [...new Set(lists.flat().flatMap((c) => (c.vin && checkVin(c.vin).ok ? [c.vin.toUpperCase()] : [])))].sort().slice(0, 200);
  if (!vins.length) return lists;
  const chunks = Array.from({ length: Math.ceil(vins.length / 50) }, (_, i) => vins.slice(i * 50, i * 50 + 50));
  const got = await withinBudget(Promise.all(chunks.map((c) => powertrainBatch(c))), 8_000);
  if (!got) {
    if (hybrid != null) notes.push("NHTSA didn't confirm the similar cars' powertrains in time: the listing sites' labels were used.");
    return lists;
  }
  const r = withVinPowertrain(lists, Object.assign({}, ...got));
  if (hybrid === true && r.toGas) notes.push(`${r.toGas} car${r.toGas === 1 ? "" : "s"} the listing sites called hybrid ${r.toGas === 1 ? "is a gas car" : "are gas cars"} by ${r.toGas === 1 ? "its" : "their"} VIN (NHTSA): left out.`);
  if (hybrid === false && r.toHybrid) notes.push(`${r.toHybrid} car${r.toHybrid === 1 ? "" : "s"} listed without "hybrid" ${r.toHybrid === 1 ? "is a hybrid" : "are hybrids"} by ${r.toHybrid === 1 ? "its" : "their"} VIN (NHTSA): left out.`);
  return r.lists;
}

/**
 * The cheapest similar cars nationwide that averaged `perYear` miles a year or less (a model year either side, each
 * held to its own year's limit), and how many matched. One MarketCheck call, cached a day.
 */
export async function fetchLowMileage(q: MarketQuery, perYear: number, claim: Claim): Promise<{ cars: MarketCar[]; found: number; failed: boolean }> {
  const years = [q.year - 1, q.year, q.year + 1];
  const cap = (y: number) => milesCap(y, perYear);
  try {
    const page = await metered(claim, "marketcheck", () => mcSearch(q, { endpoint: "active", years, miles: [0, cap(q.year - 1)], cheapest: true }));
    return { cars: page.cars.filter((c) => c.year != null && c.miles != null && c.miles <= cap(c.year)), found: page.found, failed: false };
  } catch {
    return { cars: [], found: 0, failed: true };
  }
}

/**
 * A saved search's nationwide dealer and private-seller listings (the cheapest first, within its years, price and
 * miles), for the once-a-day refresh. 1 MarketCheck call for dealers and 1 for private sellers, cached a day.
 */
export async function fetchSavedSearch(f: { make: string; model: string; hybrid: boolean | null; minYear: number; maxYear: number; maxPrice: number | null; maxMiles: number | null; seller: "all" | "dealer" | "private" }, claim: Claim): Promise<{ cars: MarketCar[]; found: number; privateFound: number; failed: string[]; stats: PriceStats | null }> {
  const q: MarketQuery = { make: f.make, model: f.model, year: f.maxYear, miles: 0, hybrid: f.hybrid };
  const years = Array.from({ length: f.maxYear - f.minYear + 1 }, (_, i) => f.minYear + i);
  const miles: [number, number] = [0, f.maxMiles ?? 400_000];
  const failed: string[] = [];
  const run = (s: McSearch, label: string) =>
    metered(claim, "marketcheck", () => mcSearch(q, s)).catch(
      () => { failed.push(label); return { cars: [] as MarketCar[], found: 0, stats: null }; },
    );
  const [d, pr] = await Promise.all([
    // No price cap here: cheapest first, the cars under the cap come first anyway, and the stats then describe every
    // similar car in the US (the yardstick for "too cheap to trust").
    f.seller !== "private" ? run({ endpoint: "active", years, miles, cheapest: true, stats: true }, "dealer listings") : Promise.resolve({ cars: [] as MarketCar[], found: 0, stats: null }),
    f.seller !== "dealer" ? run({ endpoint: "fsbo/active", years, miles, cheapest: true, maxPrice: f.maxPrice, powertrain: false }, "private sellers") : Promise.resolve({ cars: [] as MarketCar[], found: 0, stats: null }),
  ]);
  // The next 50 cheapest dealer cars when there are more (1 more call).
  const more = f.seller !== "private" && d.found > 50 ? await run({ endpoint: "active", years, miles, cheapest: true, start: 50 }, "more dealer listings") : { cars: [] as MarketCar[], found: 0, stats: null };
  return { cars: [...d.cars, ...more.cars, ...pr.cars.map((c) => ({ ...c, seller: "private" as const }))], found: d.found, privateFound: pr.found, failed, stats: d.stats };
}

/**
 * FEED_SEARCH=on (Vercel): the feed's cars are saved like the other finds, and a price check compares with hybrids filed under both
 * names. Else (the default) a run only counts what the feed would have added, until four runs in a row have shown it (./searches/feed-run).
 */
export const FEED_ON = process.env.FEED_SEARCH === "on";
/** Cars on one page of Auto.dev's list on the free plan. */
export const FEED_PAGE = 20;

/** One page of a saved search's cars in Auto.dev's national feed, cheapest first or newest first, with how many match in all. Cached half a run's time. */
async function autoDevSearch(f: { make: string; model: string; hybrid: boolean | null; minYear: number; maxYear: number; maxPrice: number | null; maxMiles: number | null }, page: number, newest: boolean): Promise<{ cars: MarketCar[]; total: number | null }> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 3 * 3_600, expire: DAY });
  const key = process.env.AUTODEV_API_KEY;
  if (!key) return { cars: [], total: null };
  const p = new URLSearchParams({
    "vehicle.make": f.make, "vehicle.model": feedModels(f.model, f.hybrid), "vehicle.year": `${f.minYear}-${f.maxYear}`,
    "retailListing.price": `1000-${f.maxPrice ?? 250_000}`, sort: newest ? "createdAt.desc" : "price.asc", page: String(page), includes: "total",
  });
  if (f.hybrid === true) p.set("vehicle.fuel", "Hybrid");
  if (f.maxMiles != null) p.set("retailListing.miles", `1-${f.maxMiles}`);
  const body = await getJson(`https://api.auto.dev/listings?${p}`, { Authorization: `Bearer ${key}` });
  const total = Number((body as { total?: unknown } | null)?.total);
  return { cars: parseAutoDev(body), total: Number.isFinite(total) ? total : null };
}
export const fetchFeedPage = (f: Parameters<typeof autoDevSearch>[0], o: { page: number; newest: boolean }, claim: Claim) =>
  metered(claim, "autodev", () => autoDevSearch({ make: f.make, model: f.model, hybrid: f.hybrid, minYear: f.minYear, maxYear: f.maxYear, maxPrice: f.maxPrice, maxMiles: f.maxMiles }, o.page, o.newest));

// ---------- Dealers' own fees, read from their websites ----------

/** A public https page only: never an IP address, localhost or an internal name (the address comes from a feed). */
export function safePublicUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
    const h = u.hostname.toLowerCase();
    if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[") || /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp)$/.test(h)) return null;
    return u;
  } catch {
    return null;
  }
}

/** A web page's visible text, roughly as it reads: scripts and styles dropped, blocks on their own lines. */
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th|\/section|\/dt|\/dd)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#36;|&dollar;/gi, "$")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(?:lt|gt|quot|apos|#39);/gi, " ")
    .replace(/[ \t\f\r]+/g, " ")
    .replace(/ *\n[\n ]*/g, "\n")
    .trim();
}

/** `byState`: a dealer with a fee for each state it sells in; the car's own state picks it, never the order on the page. */
export type DealerFeeRead = { fee: number | null; included: boolean; byState?: Record<string, number> };

/** One dealer listing page's doc fee (or "the price includes the fees"). Cached a week: dealers' fees rarely change. */
async function dealerPageFee(url: string): Promise<DealerFeeRead | null> {
  "use cache";
  cacheLife({ stale: 3_600, revalidate: 7 * DAY, expire: 30 * DAY });
  const u = safePublicUrl(url);
  if (!u) return null;
  try {
    const res = await fetch(u, {
      headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; VinVerdict/0.1; +https://vinverdict.vercel.app)" },
      redirect: "follow",
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok || !safePublicUrl(res.url || u.toString()) || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
    const text = htmlText((await res.text()).slice(0, 2_000_000));
    if (text.length < 200) return null;
    const f = readFee(text);
    return { fee: f.amount, included: f.kind === "included", ...(f.kind === "by-state" ? { byState: f.byState } : {}) };
  } catch {
    return null;
  }
}

/**
 * Each dealer's doc fee, read from one of its own listing pages (the page the feed links to), for up to `max`
 * dealers at once. Keyed by the dealer's website. A page that can't be read is just left out.
 */
export async function dealerFees(urls: (string | null)[], max = 24): Promise<Record<string, DealerFeeRead>> {
  const bySite = new Map<string, string>();
  for (const url of urls) {
    const site = dealerSite(url);
    if (url && site && !bySite.has(site) && bySite.size < max) bySite.set(site, url);
  }
  const read = await Promise.all([...bySite].map(async ([site, url]) => [site, await dealerPageFee(url)] as const));
  return Object.fromEntries(read.filter((x): x is [string, DealerFeeRead] => x[1] !== null && (x[1].fee != null || x[1].included || !!x[1].byState)));
}

/** That dealer's fee for a car sold in `state`; null when its page lists fees by state and this one isn't among them. */
export const dealerFeeFor = (read: DealerFeeRead | undefined, state: string | null): number | null => read?.fee ?? (state ? read?.byState?.[state.toUpperCase()] : undefined) ?? null;
