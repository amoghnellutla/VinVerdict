import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { fewMilesFixed, pageWordsFixed } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { createSupabase } from "@/lib/supabase/server";
import type { AttachedReport, SavedSearch, SearchInput, SearchMarket, Track } from "./match";
import type { CollectorRun } from "./collector-run";
import { cleanHistoryFacts } from "@/lib/evidence/history-facts";
import { keepPageReads } from "./match";
import { PAGE, readAgain, readAll, readFirst, THIN } from "./read-all";
import { badNews, pastOf, type Sighting } from "./review";
import type { KnownRow } from "./known";
import type { FoundSimilar } from "./similar";
import { isListingSite, onSite } from "@/lib/host";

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
 * reading, so older rows show the place and the dealer the way new ones are saved (lib/deal/collect `cardToCar`). One
 * saved before 2026-12-30 with the site's own address as its dealer names no dealer.
 */
function placeFixed(car: FoundListing["car"]): FoundListing["car"] {
  const m = car?.city ? /^(.{2,60}) - ([A-Z][A-Za-z .'-]{1,40})$/.exec(car.city) : null;
  if (m && (!car.dealer || /\./.test(car.dealer))) return { ...car, dealer: m[1].trim(), city: m[2] };
  return isListingSite(car?.dealer) ? { ...car, dealer: null } : car;
}

export const foundFrom = (r: FoundRow): FoundListing => ({ id: r.id, searchId: r.search_id, url: r.url, source: r.source, car: fewMilesFixed(pageWordsFixed(placeFixed(r.car), r.url)), price: r.price, vin: r.vin, prices: Array.isArray(r.prices) ? r.prices : [], firstSeen: r.first_seen, lastSeen: r.last_seen, track: r.track ?? null });

/**
 * A search's cars seen in the last `days`, every one of them, the newest seen first (lib/searches/read-all: 1,000 a
 * request, one more request for each further 1,000). They used to be the 500 cheapest, then the newest 1,000: a bigger
 * search lost cars with no word (Dec 24: two of the three searches were at exactly 500). Not read to the end: an error,
 * never part of them. The collector's `collector_found` still cuts at 500 (lib/searches/read-all `collectorFound`).
 */
export async function listFound(searchId: number, days = 21): Promise<Result<FoundListing[]>> {
  const db = await createSupabase();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = (count: boolean) => db.from("found_listings").select("*", count ? { count: "exact" } : undefined).eq("search_id", searchId).gte("last_seen", since);
  const page = (after: number, cols: string) => db.from("found_listings").select(cols).eq("search_id", searchId).gte("last_seen", since).gt("id", after);
  // A list this server has read is asked only for what changed (./read-all); what's answered is still only what this login may read.
  const all = await readAgain<FoundRow>(`login|${searchId}|${days}`, {
    thin: (after) => page(after, THIN).order("id").limit(PAGE),
    full: (after, ids) => (ids ? page(after, "*").in("id", ids) : page(after, "*")).order("id").limit(PAGE),
  }, () => readAll<FoundRow>((after) => rows(after == null).gt("id", after ?? 0).order("id").limit(PAGE), undefined, (from, to) => rows(false).order("id").range(from, to)));
  if (!all.rows) return fail(all.error);
  return { ok: true, value: all.rows.map(foundFrom).sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || b.id - a.id) };
}

/**
 * Every listing ever seen for this make and model, across all the owner's searches (any age: older listings still
 * teach what such a car was priced at): the price model's training data. At most 5,000, the newest found first (a page of
 * 1,000 at a time: one request gives no more, so it used to train on the last 1,000).
 */
/** What a price is learned from, without the ad's text: that was most of what a page waited for. */
const TRAINS = "id, price, year:car->year, make:car->make, model:car->model, trim:car->trim, miles:car->miles, state:car->state, seller:car->seller, hybrid:car->hybrid, vin:car->vin, fee:car->fee, feesIncluded:car->feesIncluded, titleBranded:car->titleBranded" as const;
export async function listTraining(make: string, model: string): Promise<Result<{ car: MarketCar; price: number }[]>> {
  const db = await createSupabase();
  const s = await db.from("saved_searches").select("id").ilike("make", make).ilike("model", model);
  if (s.error) return fail(s.error);
  const ids = (s.data as { id: number }[]).map((x) => x.id);
  if (!ids.length) return { ok: true, value: [] };
  const got = await readFirst<{ id: number; price: number } & Partial<MarketCar>>((before) => db.from("found_listings").select(TRAINS).in("search_id", ids).lt("id", before ?? Number.MAX_SAFE_INTEGER).order("id", { ascending: false }).limit(PAGE), 5_000);
  return got.rows ? { ok: true, value: got.rows.map(({ price, id: _id, ...car }) => { void _id; return { price, car: car as unknown as MarketCar }; }) } : fail(got.error);
}

/** This make and model's listings the owner's searches saw in the last 7 days (still listed), at most the 2,000 newest found. */
export async function listRecent(make: string, model: string): Promise<Result<FoundSimilar[]>> {
  const db = await createSupabase();
  const s = await db.from("saved_searches").select("id").ilike("make", make).ilike("model", model);
  if (s.error) return fail(s.error);
  const ids = (s.data as { id: number }[]).map((x) => x.id);
  if (!ids.length) return { ok: true, value: [] };
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // Not "the cheapest 1,000", which is what one request ordered by price gave: a middle price would come out low.
  const got = await readFirst<{ id: number } & FoundSimilar>((before) => db.from("found_listings").select("id, url, source, car, price, vin, last_seen").in("search_id", ids).gte("last_seen", since).lt("id", before ?? Number.MAX_SAFE_INTEGER).order("id", { ascending: false }).limit(PAGE), 2_000);
  return got.rows ? { ok: true, value: got.rows.sort((a, b) => a.price - b.price) } : fail(got.error);
}

/**
 * Every listing of these VINs across all his searches, whenever it was seen, with the bad news it carried (its history
 * section, an accident, a branded title): for "listed twice at different prices", and so bad news outlives the listing
 * that said it. Every VIN asked about, or an error.
 */
export async function vinSightings(vins: string[]): Promise<Result<Sighting[]>> {
  if (!vins.length) return { ok: true, value: [] };
  const db = await createSupabase();
  type Row = { id: number; vin: string; url: string; price: number; source: string; miles: unknown; firstSeen: string; lastSeen: string; track: Track | null; history: unknown; accident: unknown; titleBranded: unknown };
  const want = [...new Set(vins)];
  const groups = Array.from({ length: Math.ceil(want.length / 200) }, (_, i) => want.slice(i * 200, i * 200 + 200));
  const got = await Promise.all(groups.map((g) => readAll<Row>((after) =>
    db.from("found_listings").select("id, vin, url, price, source, miles:car->miles, firstSeen:first_seen, lastSeen:last_seen, track, history:car->history, accident:car->accident, titleBranded:car->titleBranded", after == null ? { count: "exact" } : undefined).in("vin", g).gt("id", after ?? 0).order("id").limit(PAGE))));
  const failed = got.find((x) => !x.rows);
  if (failed) return fail(failed.error);
  return {
    ok: true,
    value: got.flatMap((x) => x.rows ?? []).map((s) => {
      // A Facebook listing saved with its seller's reviews could say "rebuilt" or "accident" from them (lib/deal/collect
      // `pageWordsFixed` reads such a row again, from words not asked for here): only its history section counts.
      const words = !onSite(s.url, "facebook.com");
      return {
        vin: s.vin, url: s.url, price: s.price, source: s.source, firstSeen: s.firstSeen, lastSeen: s.lastSeen,
        miles: typeof s.miles === "number" && Number.isFinite(s.miles) ? s.miles : null,
        news: badNews({ history: cleanHistoryFacts(s.history), accident: words && s.accident === "reported" ? "reported" : null, titleBranded: words && s.titleBranded === true }),
        past: pastOf({ history: cleanHistoryFacts(s.history) }),
        track: s.track ? { history: s.track.history ?? null, nicb: s.track.nicb ?? null, status: s.track.status ?? null, ...(s.track.reports?.length ? { reports: s.track.reports } : {}) } : null,
      };
    }),
  };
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

/**
 * Adds new listings and updates known ones, with the owner's session: price history kept, and what a listing's own page
 * said, its bad news above all (lib/searches/match `keepPageReads`, as the collector's saves: the website's daily dealer
 * search used to write the feed's blank copy over an accident the page had reported). Returns how many were new.
 */
export async function upsertFound(searchId: number, rows: { url: string; source: string; car: MarketCar; price: number; vin: string | null }[]): Promise<Result<number>> {
  if (!rows.length) return { ok: true, value: 0 };
  const db = await createSupabase();
  type Had = Pick<FoundRow, "id" | "url" | "price" | "prices" | "vin" | "car">;
  // In parts: the links go in the request's address, and one that's too long is refused.
  const parts = Array.from({ length: Math.ceil(rows.length / 50) }, (_, i) => rows.slice(i * 50, i * 50 + 50).map((r) => r.url));
  const got = await Promise.all(parts.map((urls) => db.from("found_listings").select("id, url, price, prices, vin, car").eq("search_id", searchId).in("url", urls)));
  const error = got.find((x) => x.error)?.error;
  if (error) return fail(error);
  const had = got.flatMap((x) => (x.data ?? []) as Had[]);
  const known = new Map(had.map((r) => [r.url, r]));
  rows = keepPageReads(rows, had);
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
  // "Put it back" (`kept`, below) and his attached reports aren't the tracker's fields: a tracker save without them keeps them.
  if (track.kept === undefined || track.reports === undefined || track.watch === undefined || track.deep === undefined || track.history) {
    const was = await db.from("found_listings").select("track").eq("id", id).maybeSingle();
    if (was.error) return fail(was.error);
    const old = (was.data as { track?: Track | null } | null)?.track;
    if (track.kept === undefined && old?.kept) track = { ...track, kept: old.kept };
    if (track.reports === undefined && old?.reports?.length) track = { ...track, reports: old.reports };
    if (track.watch === undefined && old?.watch) track = { ...track, watch: old.watch };
    if (track.deep === undefined && old?.deep) track = { ...track, deep: old.deep };
    // His history mark keeps the day he made it: editing the note doesn't make it a fresh check.
    if (track.history) track = { ...track, historyAt: old?.history === track.history ? old.historyAt ?? old.at : track.at };
  }
  const { data, error } = await db.from("found_listings").update({ track }).eq("id", id).select("id");
  if (error) return fail(error);
  return (data as unknown[]).length ? { ok: true, value: true } : { ok: false, reason: "not-found" };
}

/** "Watch price" (./look): on keeps the day and the asking price it had then, read from the row; off forgets them. The rest of the tracker stays. */
export async function setWatch(id: number, on: boolean): Promise<Result<Track["watch"]>> {
  const db = await createSupabase();
  const was = await db.from("found_listings").select("price, track").eq("id", id).maybeSingle();
  if (was.error) return fail(was.error);
  const row = was.data as { price: number; track: Track | null } | null;
  if (!row) return { ok: false, reason: "not-found" };
  const at = new Date().toISOString();
  // Asked twice, it keeps the first day: a second tap isn't a new start.
  const watch = on ? row.track?.watch ?? { at, price: row.price } : null;
  const base: Track = row.track ?? { status: null, quote: null, note: "", at, history: null, nicb: null };
  const { data, error } = await db.from("found_listings").update({ track: { ...base, watch } }).eq("id", id).select("id");
  if (error) return fail(error);
  return (data as unknown[]).length ? { ok: true, value: watch } : { ok: false, reason: "not-found" };
}

/** "I found an accident" (or takes it back): his own history mark, which counts for every listing of the VIN. The rest of the tracker stays. */
export async function setAccident(id: number, on: boolean): Promise<Result<true>> {
  const db = await createSupabase();
  const was = await db.from("found_listings").select("track").eq("id", id).maybeSingle();
  if (was.error) return fail(was.error);
  if (!was.data) return { ok: false, reason: "not-found" };
  const at = new Date().toISOString();
  const base: Track = (was.data as { track: Track | null }).track ?? { status: null, quote: null, note: "", at, history: null, nicb: null };
  const { data, error } = await db.from("found_listings").update({ track: { ...base, history: on ? "problem" : null, historyAt: on ? at : null } }).eq("id", id).select("id");
  if (error) return fail(error);
  return (data as unknown[]).length ? { ok: true, value: true } : { ok: false, reason: "not-found" };
}

/** One found car's VIN (the row's, else its listing's), for binding a pasted report to it. */
export async function foundVin(id: number): Promise<Result<string | null>> {
  const db = await createSupabase();
  const { data, error } = await db.from("found_listings").select("vin, car").eq("id", id).maybeSingle();
  if (error) return fail(error);
  if (!data) return { ok: false, reason: "not-found" };
  const row = data as { vin: string | null; car: MarketCar | null };
  return { ok: true, value: (row.vin ?? row.car?.vin ?? null)?.toUpperCase() ?? null };
}

/** Adds one attached report to a found car's tracker: the newest five kept, and any older one with bad news (it never expires); the rest of the tracker untouched. */
export async function addReport(id: number, report: AttachedReport): Promise<Result<true>> {
  const db = await createSupabase();
  const was = await db.from("found_listings").select("track").eq("id", id).maybeSingle();
  if (was.error) return fail(was.error);
  if (!was.data) return { ok: false, reason: "not-found" };
  const old = (was.data as { track?: Track | null }).track ?? { status: null, quote: null, note: "", at: report.at };
  const track: Track = { ...old, reports: [report, ...(old.reports ?? [])].filter((x, k) => k < 5 || badNews({ history: { ...x.facts, lastReading: undefined, milesPerYear: undefined } })) };
  const { data, error } = await db.from("found_listings").update({ track }).eq("id", id).select("id");
  if (error) return fail(error);
  return (data as unknown[]).length ? { ok: true, value: true } : { ok: false, reason: "not-found" };
}

/** Takes one attached report off a found car (by when it was saved); the rest of the tracker stays as it was. */
export async function dropReport(id: number, at: string): Promise<Result<true>> {
  const db = await createSupabase();
  const was = await db.from("found_listings").select("track").eq("id", id).maybeSingle();
  if (was.error) return fail(was.error);
  const old = (was.data as { track?: Track | null } | null)?.track;
  if (!old?.reports?.some((x) => x.at === at)) return { ok: false, reason: "not-found" };
  const { data, error } = await db.from("found_listings").update({ track: { ...old, reports: old.reports.filter((x) => x.at !== at) } }).eq("id", id).select("id");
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
  // The newest searches, and the newest of any kind: deep checks made between runs never push the last search out.
  const rows = () => db.from("collector_runs").select("ran_at, report");
  const [searches, any] = await Promise.all([
    rows().or("report->>kind.is.null,report->>kind.neq.work").order("ran_at", { ascending: false }).limit(limit),
    rows().order("ran_at", { ascending: false }).limit(2),
  ]);
  const error = searches.error ?? any.error;
  const data = [...new Map([...(any.data ?? []), ...(searches.data ?? [])].map((r) => [r.ran_at as string, r])).values()].sort((a, b) => Date.parse(b.ran_at as string) - Date.parse(a.ran_at as string));
  return error ? fail(error) : { ok: true, value: data.map((r) => ({ ranAt: r.ran_at as string, report: r.report as CollectorRun })) };
}
