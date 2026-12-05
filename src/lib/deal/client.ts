import "server-only";
import { cacheLife } from "next/cache";
import { MAX_LISTING_CHARS, parseListing } from "@/lib/listing/parse";
import { dealerSite, dealerSiteFee, dealerSiteIncludesFee } from "./fees";
import { parseAutoDev, parseMarketCheck, type MarketCar } from "./market";
import { feesIncluded } from "./offer";

/**
 * Similar cars for sale anywhere in the US (no ZIP: nationwide), for the Deal finder, plus similar cars that recently
 * sold, plus each dealer's doc fee read from its own website. Server-only; keys never leave the server and never
 * appear in an error. Each distinct search is cached for a day, so checking the same car again is free.
 * MarketCheck calls: 1–3 for cars for sale (widened until 20 similar cars), 1 for recently sold. Auto.dev: 1.
 */

export type MarketQuery = { make: string; model: string; year: number; miles: number; hybrid: boolean | null; zip?: string | null };

const DAY = 86_400;
/** Enough similar cars for a top-1% call (rank.ts needs 20). */
export const ENOUGH_CARS = 20;

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "VinVerdict/0.1", ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`); // never the URL: it holds the key
  return res.json();
}

function mcParams(key: string, q: MarketQuery, band: number, yearsAround: number): URLSearchParams {
  const p = new URLSearchParams({
    api_key: key, make: q.make.toLowerCase(), model: q.model.toLowerCase(),
    year: Array.from({ length: 2 * yearsAround + 1 }, (_, i) => q.year - yearsAround + i).join(","), car_type: "used",
    miles_range: `${Math.max(0, q.miles - band)}-${q.miles + band}`, rows: "50",
    // Only listings with a price (many dealer rows have none, and an unpriced car can't be compared).
    price_range: "1000-250000",
  });
  if (q.hybrid === true) p.set("powertrain_type", "HEV");
  if (q.hybrid === false) p.set("powertrain_type", "Combustion");
  return p;
}

/** One page of MarketCheck's used cars for sale: within `band` miles of this car, `yearsAround` model years either side. */
async function marketCheckPage(q: MarketQuery, band: number, start: number, yearsAround = 0): Promise<{ cars: MarketCar[]; found: number }> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.MARKETCHECK_API_KEY;
  if (!key) return { cars: [], found: 0 };
  const p = mcParams(key, q, band, yearsAround);
  p.set("start", String(start));
  const body = await getJson(`https://api.marketcheck.com/v2/search/car/active?${p}`);
  const found = Number((body as { num_found?: unknown })?.num_found);
  return { cars: parseMarketCheck(body), found: Number.isFinite(found) ? found : 0 };
}

/**
 * Similar cars that left the market recently (MarketCheck "recents", sold): the last asking price before each went,
 * and how long it was listed. Within 100 miles of the buyer's ZIP (this search needs a place; it can't be
 * nationwide), a model year either side, within 25,000 miles.
 */
async function marketCheckSold(q: MarketQuery, zip: string): Promise<MarketCar[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
  const key = process.env.MARKETCHECK_API_KEY;
  if (!key) return [];
  const p = mcParams(key, q, 25_000, 1);
  p.set("sold", "true");
  p.set("zip", zip);
  p.set("radius", "100");
  return parseMarketCheck(await getJson(`https://api.marketcheck.com/v2/search/car/recents?${p}`)).map((c) => ({ ...c, id: `sold:${c.id}` }));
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

export type MarketFetch = { lists: MarketCar[][]; sold: MarketCar[]; found: number; calls: { marketcheck: number; autodev: number }; notes: string[] };

/**
 * The similar cars from MarketCheck and Auto.dev, and the ones that recently sold. Widens until there are enough to
 * rank (this year within 25,000 miles, then a year either side within 40,000, then two years within 50,000). A failed
 * source is skipped and said, never guessed.
 */
export async function fetchMarket(q: MarketQuery): Promise<MarketFetch> {
  const notes: string[] = [];
  const calls = { marketcheck: 0, autodev: 0 };
  const lists: MarketCar[][] = [];
  let found = 0;
  const steps: [number, number][] = [[25_000, 0], [40_000, 1], [50_000, 2]];
  const zip = q.zip && /^\d{5}$/.test(q.zip) ? q.zip : null;
  if (!zip) notes.push("Save your ZIP in the price check to also see what similar cars sold for near you.");
  const [sold, ad] = await Promise.all([
    zip
      ? marketCheckSold(q, zip).then((r) => { calls.marketcheck++; return r; }, () => { calls.marketcheck++; notes.push("MarketCheck's recently sold cars didn't load just now."); return [] as MarketCar[]; })
      : Promise.resolve([] as MarketCar[]),
    autoDevPage(q).then((r) => { calls.autodev++; return r; }, () => { calls.autodev++; notes.push("Auto.dev didn't answer just now: compared without its listings."); return [] as MarketCar[]; }),
  ]);
  lists.push(ad);
  try {
    for (const [i, [band, years]] of steps.entries()) {
      calls.marketcheck++;
      const page = await marketCheckPage(q, band, 0, years);
      lists.push(page.cars);
      found = Math.max(found, page.found);
      if (i === 0 && page.found > 50) {
        calls.marketcheck++;
        lists.push((await marketCheckPage(q, band, 50, years)).cars);
      }
      if (page.found >= ENOUGH_CARS) break;
    }
    if (found > 100) notes.push(`MarketCheck has ${found.toLocaleString("en-US")} similar cars; up to 100 of them are compared.`);
  } catch {
    notes.push("MarketCheck didn't answer just now: compared without its listings.");
  }
  return { lists, sold, found, calls, notes };
}

/** Most MarketCheck calls one search can make (quota is checked for this many first). */
export const MAX_MARKET_CALLS = { marketcheck: 4, autodev: 1 };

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

export type DealerFeeRead = { fee: number | null; included: boolean };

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
    const read = parseListing(text.slice(0, MAX_LISTING_CHARS)).docFee ?? dealerSiteFee(text);
    return { fee: read != null && read > 0 && read <= 3_000 ? read : null, included: feesIncluded(text) || dealerSiteIncludesFee(text) };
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
  return Object.fromEntries(read.filter((x): x is [string, DealerFeeRead] => x[1] !== null && (x[1].fee != null || x[1].included)));
}
