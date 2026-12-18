import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { fewMilesFixed, pageWordsFixed } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { createSupabase } from "@/lib/supabase/server";
import type { SavedSearch, SearchInput, SearchMarket, Track } from "./match";
import type { CollectorRun } from "./collector-run";
import type { Sighting } from "./review";
import type { KnownRow } from "./known";
import type { FoundSimilar } from "./similar";

/**
 * Saved searches and what they found, in Supabase, with the logged-in owner's session (row-level security limits
 * every query to their own rows; supabase/migrations/20261206_saved_searches.sql). The PC collector writes through
 * the collector_add function with its key instead (app/api/collector). Before the migration is run, every function
 * says "not-set-up" instead of throwing.
 */

export type Result<T> = { ok: true; value: T } | { ok: false; reason: "not-set-up" | "error" | "not-found" };

export type FoundListing = {
  id: number;
  searchId: number;
  url: string;
  source: string;
  car: MarketCar;
  price: number;
  vin: string | null;
  prices: { p: number; at: string }[];
  firstSeen: string;
  lastSeen: string;
  /** The negotiation tracker (null: nothing tracked yet). */
  track: Track | null;
};

type SearchRow = {
  id: number; name: string; make: string; model: string; hybrid: boolean | null; min_year: number; max_year: number;
  max_price: number | null; max_miles: number | null; max_per_year: number | null; seller: "all" | "dealer" | "private";
  clean_title: boolean; zip: string | null; active: boolean; last_dealer_run: string | null; last_collector_run: string | null;
  market?: SearchMarket | null;
};

export const fromRow = (r: SearchRow): SavedSearch => ({
  id: r.id, name: r.name, make: r.make, model: r.model, hybrid: r.hybrid, minYear: r.min_year, maxYear: r.max_year,
  maxPrice: r.max_price, maxMiles: r.max_miles, maxPerYear: r.max_per_year, seller: r.seller, cleanTitle: r.clean_title,
  zip: r.zip, active: r.active, lastDealerRun: r.last_dealer_run, lastCollectorRun: r.last_collector_run, market: r.market ?? null,
});

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));
const fail = <T,>(e: { code?: string; message?: string } | null): Result<T> => {
  if (!missing(e)) console.error("saved searches", e?.code ?? "", (e?.message ?? "").slice(0, 120));
  return { ok: false, reason: missing(e) ? "not-set-up" : "error" };
};

export async function listSearches(): Promise<Result<SavedSearch[]>> {
  const db = await createSupabase();
  const { data, error } = await db.from("saved_searches").select("*").order("created_at", { ascending: false });
  return error ? fail(error) : { ok: true, value: (data as SearchRow[]).map(fromRow) };
}

export async function getSearch(id: number): Promise<Result<SavedSearch>> {
  const db = await createSupabase();
  const { data, error } = await db.from("saved_searches").select("*").eq("id", id).maybeSingle();
  if (error) return fail(error);
  return data ? { ok: true, value: fromRow(data as SearchRow) } : { ok: false, reason: "not-found" };
}

export async function createSearch(s: SearchInput): Promise<Result<number>> {
  const db = await createSupabase();
  const { data, error } = await db
    .from("saved_searches")
    .insert({
      name: s.name, make: s.make, model: s.model, hybrid: s.hybrid, min_year: s.minYear, max_year: s.maxYear, max_price: s.maxPrice,
      max_miles: s.maxMiles, max_per_year: s.maxPerYear, seller: s.seller, clean_title: s.cleanTitle, zip: s.zip,
    })
    .select("id")
    .single();
  return error ? fail(error) : { ok: true, value: (data as { id: number }).id };
}

export async function updateSearch(id: number, patch: { active?: boolean; lastDealerRun?: string; market?: SearchMarket }): Promise<Result<true>> {
  const db = await createSupabase();
  const base = { ...(patch.active !== undefined ? { active: patch.active } : {}), ...(patch.lastDealerRun ? { last_dealer_run: patch.lastDealerRun } : {}) };
  const { error } = await db.from("saved_searches").update(patch.market ? { ...base, market: patch.market } : base).eq("id", id);
  // Before the market column exists (20261206b_search_market.sql not run yet), save the rest without it.
  if (error && patch.market && /market/.test(error.message ?? "")) {
    const again = await db.from("saved_searches").update(base).eq("id", id);
    return again.error ? fail(again.error) : { ok: true, value: true };
  }
  return error ? fail(error) : { ok: true, value: true };
}

/** New filters for a search; its last dealer run is cleared so the next visit searches again with them. */
export async function editSearch(id: number, s: SearchInput): Promise<Result<true>> {
  const db = await createSupabase();
  const { error } = await db
    .from("saved_searches")
    .update({
      name: s.name, make: s.make, model: s.model, hybrid: s.hybrid, min_year: s.minYear, max_year: s.maxYear, max_price: s.maxPrice,
      max_miles: s.maxMiles, max_per_year: s.maxPerYear, seller: s.seller, clean_title: s.cleanTitle, zip: s.zip, last_dealer_run: null,
    })
    .eq("id", id);
  return error ? fail(error) : { ok: true, value: true };
}

export async function deleteSearch(id: number): Promise<Result<true>> {
  const db = await createSupabase();
  const { error } = await db.from("saved_searches").delete().eq("id", id);
  return error ? fail(error) : { ok: true, value: true };
}

export type FoundRow = { id: number; search_id: number; url: string; source: string; car: MarketCar; price: number; vin: string | null; prices: { p: number; at: string }[]; first_seen: string; last_seen: string; track?: Track | null };
/**
 * A card saved before 2026-12-11 kept TrueCar's "Dealer - City" as its city (and the site as its dealer): split on
 * reading, so older rows show the place and the dealer the way new ones are saved (lib/deal/collect `cardToCar`).
 */
function placeFixed(car: FoundListing["car"]): FoundListing["car"] {
  const m = car?.city ? /^(.{2,60}) - ([A-Z][A-Za-z .'-]{1,40})$/.exec(car.city) : null;
  return m && (!car.dealer || /\./.test(car.dealer)) ? { ...car, dealer: m[1].trim(), city: m[2] } : car;
}

export const foundFrom = (r: FoundRow): FoundListing => ({ id: r.id, searchId: r.search_id, url: r.url, source: r.source, car: fewMilesFixed(pageWordsFixed(placeFixed(r.car), r.url)), price: r.price, vin: r.vin, prices: Array.isArray(r.prices) ? r.prices : [], firstSeen: r.first_seen, lastSeen: r.last_seen, track: r.track ?? null });

/** What a search has found, seen in the last `days` days (older listings have usually sold). */
export async function listFound(searchId: number, days = 21): Promise<Result<FoundListing[]>> {
  const db = await createSupabase();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await db.from("found_listings").select("*").eq("search_id", searchId).gte("last_seen", since).order("price").limit(500);
  return error ? fail(error) : { ok: true, value: (data as FoundRow[]).map(foundFrom) };
}

/**
 * Every listing ever seen for this make and model, across all the owner's searches (any age: older listings still
 * teach what such a car was priced at): the price model's training data. At most 5,000, newest first.
 */
export async function listTraining(make: string, model: string): Promise<Result<{ car: MarketCar; price: number }[]>> {
  const db = await createSupabase();
  const s = await db.from("saved_searches").select("id").ilike("make", make).ilike("model", model);
  if (s.error) return fail(s.error);
  const ids = (s.data as { id: number }[]).map((x) => x.id);
  if (!ids.length) return { ok: true, value: [] };
  const { data, error } = await db.from("found_listings").select("car, price").in("search_id", ids).order("last_seen", { ascending: false }).limit(5000);
  return error ? fail(error) : { ok: true, value: data as { car: MarketCar; price: number }[] };
}

/** This make and model's listings the owner's searches saw in the last 7 days (still listed), at most 2,000. */
export async function listRecent(make: string, model: string): Promise<Result<FoundSimilar[]>> {
  const db = await createSupabase();
  const s = await db.from("saved_searches").select("id").ilike("make", make).ilike("model", model);
  if (s.error) return fail(s.error);
  const ids = (s.data as { id: number }[]).map((x) => x.id);
  if (!ids.length) return { ok: true, value: [] };
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data, error } = await db.from("found_listings").select("url, source, car, price, vin, last_seen").in("search_id", ids).gte("last_seen", since).order("price").limit(2000);
  return error ? fail(error) : { ok: true, value: data as FoundSimilar[] };
}

/** Every VIN the owner has seen across all searches, with its listings (for "listed twice at different prices"). */
export async function vinSightings(vins: string[]): Promise<Result<Sighting[]>> {
  if (!vins.length) return { ok: true, value: [] };
  const db = await createSupabase();
  const { data, error } = await db.from("found_listings").select("vin, url, price, source, miles:car->miles, firstSeen:first_seen, track").in("vin", vins.slice(0, 300));
  if (error) return fail(error);
  return { ok: true, value: (data as Sighting[]).map((s) => ({ ...s, miles: typeof s.miles === "number" && Number.isFinite(s.miles) ? s.miles : null, track: s.track ? { history: s.track.history ?? null, nicb: s.track.nicb ?? null, status: s.track.status ?? null } : null })) };
}

/** Every stored listing of one exact car: by its VIN, or by its link (the owner's own rows only: row-level security). */
export async function listingsOf(vin: string | null, urls: string[]): Promise<Result<KnownRow[]>> {
  if (!vin && !urls.length) return { ok: true, value: [] };
  const db = await createSupabase();
  const cols = "url, source, price, prices, first_seen, last_seen, car";
  const [a, b] = await Promise.all([
    vin ? db.from("found_listings").select(cols).eq("vin", vin).limit(50) : Promise.resolve({ data: [], error: null }),
    urls.length ? db.from("found_listings").select(cols).in("url", urls.slice(0, 5)).limit(10) : Promise.resolve({ data: [], error: null }),
  ]);
  if (a.error) return fail(a.error);
  if (b.error) return fail(b.error);
  // The same listing can be in several searches: keep one row per link (the longest price history).
  const byUrl = new Map<string, KnownRow>();
  for (const r of [...(a.data as KnownRow[]), ...(b.data as KnownRow[])]) {
    const had = byUrl.get(r.url);
    if (!had || (r.prices?.length ?? 0) > (had.prices?.length ?? 0)) byUrl.set(r.url, r);
  }
  return { ok: true, value: [...byUrl.values()] };
}

/** Adds new listings and updates known ones (price history kept), with the owner's session. Returns how many were new. */
export async function upsertFound(searchId: number, rows: { url: string; source: string; car: MarketCar; price: number; vin: string | null }[]): Promise<Result<number>> {
  if (!rows.length) return { ok: true, value: 0 };
  const db = await createSupabase();
  const { data: had, error } = await db.from("found_listings").select("id, url, price, prices, vin").eq("search_id", searchId).in("url", rows.map((r) => r.url));
  if (error) return fail(error);
  const known = new Map((had as { id: number; url: string; price: number; prices: { p: number; at: string }[]; vin: string | null }[]).map((r) => [r.url, r]));
  const now = new Date().toISOString();
  const fresh = rows.filter((r) => !known.has(r.url));
  if (fresh.length) {
    const ins = await db.from("found_listings").insert(fresh.map((r) => ({ search_id: searchId, url: r.url, source: r.source, car: r.car, price: r.price, vin: r.vin, prices: [{ p: r.price, at: now }] })));
    if (ins.error) return fail(ins.error);
  }
  for (const r of rows.filter((x) => known.has(x.url))) {
    const k = known.get(r.url)!;
    const prices = k.price !== r.price ? [...(Array.isArray(k.prices) ? k.prices : []).slice(-39), { p: r.price, at: now }] : k.prices;
    const up = await db.from("found_listings").update({ car: r.car, price: r.price, prices, vin: r.vin ?? k.vin, last_seen: now }).eq("id", k.id);
    if (up.error) return fail(up.error);
  }
  return { ok: true, value: fresh.length };
}

/**
 * The VIN a seller sent in chat, on found cars that have none (checked first: it passes its check digit and NHTSA
 * decodes it as the listing's car). With a VIN the car can get Auto search's checks and deep check.
 */
export async function setFoundVin(ids: number[], vin: string): Promise<Result<true>> {
  if (!ids.length) return { ok: true, value: true };
  const db = await createSupabase();
  const { error } = await db.from("found_listings").update({ vin }).in("id", ids).is("vin", null);
  return error ? fail(error) : { ok: true, value: true };
}

/** Saves the negotiation tracker for one found car (the owner's own row only: row-level security). */
export async function setTrack(id: number, track: Track): Promise<Result<true>> {
  const db = await createSupabase();
  // "Put it back" (`kept`, below) isn't one of the tracker's fields: a tracker save without it keeps it.
  if (track.kept === undefined) {
    const was = await db.from("found_listings").select("track").eq("id", id).maybeSingle();
    if (was.error) return fail(was.error);
    const kept = (was.data as { track?: Track | null } | null)?.track?.kept;
    if (kept) track = { ...track, kept };
  }
  const { data, error } = await db.from("found_listings").update({ track }).eq("id", id).select("id");
  if (error) return fail(error);
  return (data as unknown[]).length ? { ok: true, value: true } : { ok: false, reason: "not-found" };
}

/**
 * "Put it back": the owner says a car Best so far took off as no longer listed is still there. Saved in the tracker
 * (`kept`, the rest of it kept) of every row with these links (the same listing can be in several searches): a
 * take-down first seen before now is ignored (lib/searches/listed `carGone`). Returns how many rows.
 */
export async function keepListed(urls: string[], now = new Date()): Promise<Result<number>> {
  if (!urls.length) return { ok: true, value: 0 };
  const db = await createSupabase();
  const { data, error } = await db.from("found_listings").select("id, track").in("url", urls.slice(0, 10)).limit(50);
  if (error) return fail(error);
  const at = now.toISOString();
  for (const r of data as { id: number; track: Track | null }[]) {
    const base: Track = r.track ?? { status: null, quote: null, note: "", at, history: null, nicb: null };
    const up = await db.from("found_listings").update({ track: { ...base, kept: { at } } }).eq("id", r.id);
    if (up.error) return fail(up.error);
  }
  return { ok: true, value: (data as unknown[]).length };
}

/** A new private collector key: shown once, only its SHA-256 hash is stored (a new key replaces the old one). */
export async function newCollectorKey(): Promise<Result<string>> {
  const db = await createSupabase();
  const key = `vvc_${randomBytes(24).toString("hex")}`;
  const del = await db.from("collector_keys").delete().not("key_hash", "is", null);
  if (del.error) return fail(del.error);
  const { error } = await db.from("collector_keys").insert({ key_hash: collectorHash(key) });
  return error ? fail(error) : { ok: true, value: key };
}

export async function collectorKeyInfo(): Promise<Result<{ createdAt: string; lastUsed: string | null } | null>> {
  const db = await createSupabase();
  const { data, error } = await db.from("collector_keys").select("created_at, last_used").maybeSingle();
  if (error) return fail(error);
  return { ok: true, value: data ? { createdAt: (data as { created_at: string }).created_at, lastUsed: (data as { last_used: string | null }).last_used } : null };
}

export const collectorHash = (key: string) => createHash("sha256").update(key).digest("hex");

/** The PC collector's recent run reports (supabase/migrations/20261209_collector_runs.sql), newest first. */
export async function listCollectorRuns(limit = 5): Promise<Result<{ ranAt: string; report: CollectorRun }[]>> {
  const db = await createSupabase();
  const { data, error } = await db.from("collector_runs").select("ran_at, report").order("ran_at", { ascending: false }).limit(limit);
  return error ? fail(error) : { ok: true, value: (data ?? []).map((r) => ({ ranAt: r.ran_at as string, report: r.report as CollectorRun })) };
}
