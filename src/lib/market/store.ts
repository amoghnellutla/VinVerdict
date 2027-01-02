import "server-only";
import type { MarketCar } from "@/lib/deal/market";
import { FEE_SOURCE_TEXT, type Fee } from "@/lib/deal/fees";
import { fewMilesFixed, tooFewMiles } from "@/lib/deal/collect";
import { createSupabase } from "@/lib/supabase/server";
import type { Result } from "@/lib/searches/store";
import { MARKET_MODELS } from "./rows";
import type { GenRow } from "@/lib/searches/generation-price";
import { priceReader } from "@/lib/searches/real-price";

/**
 * Reading the market table (supabase/migrations/20261209b_market_listings.sql) with the owner's session; RLS keeps
 * each owner to their own rows.
 */

export type MarketListing = {
  url: string;
  source: string;
  vin: string | null;
  make: string;
  model: string;
  year: number;
  price: number;
  miles: number | null;
  car: MarketCar;
  prices: { price: number; at: string }[];
  firstSeen: string;
  lastSeen: string;
};

/** Without the numbers that can't be prices: no middle, range or count is ever worked out from a down payment. */
const realRows = (rows: GenRow[]): GenRow[] => {
  const at = (r: GenRow) => ({ price: r.price, car: { make: r.make, model: r.model, year: r.year, miles: r.miles, hybrid: null } });
  const not = priceReader(rows.map(at));
  return rows.filter((r) => !not(at(r)));
};

const notSetUp = (e: { code?: string; message?: string }) => e.code === "42P01" || e.code === "PGRST205" || /market_listings/.test(e.message ?? "");

/** Every listing seen in the last `days` days (gone ones included: their last price is the closest free thing to a sold price). */
export async function listMarket(days = 90, limit = 20_000): Promise<Result<MarketListing[]>> {
  const db = await createSupabase();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await db
    .from("market_listings")
    .select("url, source, vin, make, model, year, price, miles, car, prices, first_seen, last_seen")
    .gte("last_seen", since)
    .order("last_seen", { ascending: false })
    .limit(limit);
  if (error) return { ok: false, reason: notSetUp(error) ? "not-set-up" : "error" };
  return {
    ok: true,
    value: (data ?? []).map((r) => ({
      url: r.url,
      source: r.source,
      vin: r.vin,
      make: r.make,
      model: r.model,
      year: r.year,
      price: r.price,
      miles: tooFewMiles(r.miles, r.year) ? null : r.miles,
      car: fewMilesFixed(r.car as MarketCar),
      // Stored as { p, at } (collector_add_market).
      prices: Array.isArray(r.prices) ? (r.prices as { p: number; at: string }[]).map((x) => ({ price: x.p, at: x.at })) : [],
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
    })),
  };
}

/**
 * The last 90 days' listings with only what the generation prices need (lib/searches/generation-price): the title and
 * accident facts the clean label reads, not the whole stored car.
 */
export async function listGenRows(days = 90, limit = 20_000): Promise<Result<GenRow[]>> {
  const db = await createSupabase();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  // Supabase answers at most 1,000 rows a request: read in pages (in a fixed order), or the prices would rest on an
  // arbitrary first thousand once the table is bigger. The pages after the first together, by the count the first gave.
  const PAGE = 1_000;
  const page = (from: number) => db
    .from("market_listings")
    .select("url, vin, make, model, year, price, miles, cleanTitle:car->cleanTitle, accident:car->accident, adText:car->>adText, fee:car->fee", from ? undefined : { count: "exact" })
    .gte("last_seen", since)
    .order("url")
    .range(from, Math.min(from + PAGE, limit) - 1);
  const first = await page(0);
  const total = Math.min(first.count ?? 0, limit);
  const got = [first, ...(await Promise.all(Array.from({ length: Math.max(0, Math.ceil(total / PAGE) - 1) }, (_, k) => page((k + 1) * PAGE))))];
  const failed = got.find((r) => r.error)?.error;
  if (failed) return { ok: false, reason: notSetUp(failed) ? "not-set-up" : "error" };
  const data = got.flatMap((r) => (r.data ?? []) as Record<string, unknown>[]);
  return {
    ok: true,
    value: realRows((data as { url: string; vin: string | null; make: string; model: string; year: number; price: number; miles: number | null; cleanTitle: unknown; accident: unknown; adText: unknown; fee: unknown }[]).map((r) => ({
      url: r.url, vin: r.vin, make: r.make, model: r.model, year: r.year, price: r.price, miles: tooFewMiles(r.miles, r.year) ? null : r.miles,
      car: {
        cleanTitle: r.cleanTitle === true ? true : null,
        accident: typeof r.accident === "string" ? (r.accident as MarketCar["accident"]) : null,
        adText: typeof r.adText === "string" ? r.adText : undefined,
        fee: storedFee(r.fee),
      },
    }))),
  };
}

/** The dealer fee stored with a market row's car (lib/deal/fees, set when the collector sent it), or none. */
export function storedFee(x: unknown): MarketCar["fee"] {
  if (!x || typeof x !== "object") return undefined;
  const { amount, source } = x as { amount?: unknown; source?: unknown };
  if (typeof source !== "string" || !Object.hasOwn(FEE_SOURCE_TEXT, source)) return undefined;
  if (amount === null) return { amount: null, source: source as Fee["source"] };
  return typeof amount === "number" && Number.isFinite(amount) && amount >= 0 && amount <= 5_000 ? { amount, source: source as Fee["source"] } : undefined;
}

export type MarketCount = { label: string; total: number; cleanWords: number };

/** How much comparison data there is, per family: all listings, and those whose listing or feed says clean title. */
export async function marketCounts(): Promise<Result<MarketCount[]>> {
  const db = await createSupabase();
  const got = await Promise.all(MARKET_MODELS.map(async (m) => {
    const [all, clean] = await Promise.all([
      db.from("market_listings").select("id", { count: "exact", head: true }).eq("make", m.make).eq("model", m.model),
      db.from("market_listings").select("id", { count: "exact", head: true }).eq("make", m.make).eq("model", m.model).eq("car->>cleanTitle", "true"),
    ]);
    return { error: all.error, count: { label: m.label, total: all.count ?? 0, cleanWords: clean.error ? 0 : (clean.count ?? 0) } };
  }));
  const failed = got.find((x) => x.error)?.error;
  return failed ? { ok: false, reason: notSetUp(failed) ? "not-set-up" : "error" } : { ok: true, value: got.map((x) => x.count) };
}
