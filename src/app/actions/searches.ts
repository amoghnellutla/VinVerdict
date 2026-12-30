"use server";

import { revalidatePath } from "next/cache";
import { ownerAccount } from "@/lib/plan/entitlements";
import { rateLimit } from "@/lib/rate-limit";
import { dealerCalls, dealerRun } from "@/lib/searches/dealer-run";
import { isProfileSearch } from "@/lib/profile/policy";
import { readSearchForm, readTrack, type Track } from "@/lib/searches/match";
import { baseModel, judgeOneCar, type ModelVerdict } from "@/lib/searches/price-model";
import { policyFor } from "@/lib/profile/policy";
import { addReport, createSearch, deleteSearch, dropReport, editSearch, foundVin, getSearch, keepListed, listingsOf, listSearches, listRecent, listTraining, newCollectorKey, setTrack, setWatch, updateSearch, upsertFound } from "@/lib/searches/store";
import { knownCar, linkForms, type KnownCar } from "@/lib/searches/known";
import { searchesFromRules } from "@/lib/searches/from-rules";
import { myRulesAction } from "./rules";
import { cheaperFound, type SimilarCar } from "@/lib/searches/similar";
import { isVinFormat, normalizeVin } from "@/lib/vin";
import { readPaste } from "@/lib/evidence/paste";
import { claimUsage, dealerBlock } from "@/lib/usage";

export type SearchFormState = { status: "idle" } | { status: "error"; message: string } | { status: "done"; id: number };

const NATIONWIDE = "Nationwide sedans is turned on and off in Settings, under My rules. Its rules aren't edited here.";
const notSetUp = "Saved searches need their tables: run supabase/migrations/20261206_saved_searches.sql in Supabase once (steps in Settings).";

/** New saved search (owner only). */
export async function createSearchAction(_prev: SearchFormState, form: FormData): Promise<SearchFormState> {
  if (!(await ownerAccount())) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  const read = readSearchForm((k) => {
    const v = form.get(k);
    return typeof v === "string" ? v : null;
  });
  if (!read.ok) return { status: "error", message: read.error };
  if (isProfileSearch(read.value)) return { status: "error", message: NATIONWIDE };
  const r = await createSearch(read.value);
  if (!r.ok) return { status: "error", message: r.reason === "not-set-up" ? notSetUp : "Couldn't save the search just now. Try again." };
  revalidatePath("/searches");
  return { status: "done", id: r.value };
}

/** Change a saved search's filters (owner only); it searches again with them on the next visit. */
export async function editSearchAction(_prev: SearchFormState, form: FormData): Promise<SearchFormState> {
  if (!(await ownerAccount())) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  const id = Number(form.get("id"));
  if (!Number.isInteger(id)) return { status: "error", message: "That search wasn't found." };
  const read = readSearchForm((k) => {
    const v = form.get(k);
    return typeof v === "string" ? v : null;
  });
  if (!read.ok) return { status: "error", message: read.error };
  // Neither into the nationwide search nor out of it: an edit would turn its whole policy on or off by a side door.
  const was = isProfileSearch(read.value) ? null : await getSearch(id);
  if (!was || (was.ok && isProfileSearch(was.value))) return { status: "error", message: NATIONWIDE };
  const r = await editSearch(id, read.value);
  if (!r.ok) return { status: "error", message: r.reason === "not-set-up" ? notSetUp : "Couldn't save the changes just now. Try again." };
  revalidatePath(`/searches/${id}`);
  revalidatePath("/searches");
  return { status: "done", id };
}

export async function deleteSearchAction(id: number): Promise<{ ok: boolean }> {
  if (!(await ownerAccount()) || !Number.isInteger(id)) return { ok: false };
  const r = await deleteSearch(id);
  revalidatePath("/searches");
  return { ok: r.ok };
}

export async function setSearchActiveAction(id: number, active: boolean): Promise<{ ok: boolean }> {
  if (!(await ownerAccount()) || !Number.isInteger(id)) return { ok: false };
  const r = await updateSearch(id, { active: active === true });
  revalidatePath("/searches");
  return { ok: r.ok };
}

export type RunState =
  | { status: "error"; message: string }
  | { status: "skipped"; next: string }
  | { status: "done"; added: number; seen: number; checked: number; found: number; privateFound: number; notes: string[]; left: string | null };

/** Hours between automatic refreshes of a saved search's dealer and private-seller listings. */
const EVERY_HOURS = 20;

/**
 * Refreshes a saved search's nationwide dealer and private-seller listings (MarketCheck: up to 3 calls, cached a
 * day). Runs by itself when the search page is opened and the last run was 20+ hours ago; `now` runs it anyway (the
 * owner's "Search now"), at most a few times a minute.
 */
export async function runSearchAction(id: number, now = false): Promise<RunState> {
  const user = await ownerAccount();
  if (!user) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  if (!Number.isInteger(id)) return { status: "error", message: "That search wasn't found." };
  if (!rateLimit(`saved-search:${user.id}`, 4, 60_000)) return { status: "error", message: "Too many searches in a minute. Wait a moment." };
  const got = await getSearch(id);
  if (!got.ok) return { status: "error", message: got.reason === "not-set-up" ? notSetUp : "That search wasn't found." };
  const s = got.value;
  // It isn't one make and model to ask a paid feed for: the PC's nationwide runs find its cars.
  if (isProfileSearch(s)) return { status: "error", message: NATIONWIDE };
  const last = s.lastDealerRun ? Date.parse(s.lastDealerRun) : 0;
  if (!now && Date.now() - last < EVERY_HOURS * 3_600_000) return { status: "skipped", next: new Date(last + EVERY_HOURS * 3_600_000).toISOString() };

  // Deep checks first: a dealer search runs only with what their share of the month leaves (lib/usage `dealerBlock`).
  const blocked = await dealerBlock(dealerCalls(s));
  if (blocked) return { status: "error", message: blocked };
  const r = await dealerRun(s, claimUsage);
  const up = await upsertFound(id, r.rows);
  if (!up.ok) return { status: "error", message: up.reason === "not-set-up" ? notSetUp : "Couldn't save what was found just now." };
  await updateSearch(id, { lastDealerRun: new Date().toISOString(), market: r.market });
  revalidatePath(`/searches/${id}`);
  return { status: "done", added: up.value, seen: r.fit, checked: r.checked, found: r.found, privateFound: r.privateFound, notes: r.notes, left: r.left };
}

export type RulesPlanState =
  | { ok: false; message: string }
  | { ok: true; done: boolean; create: string[]; pause: string[]; keep: string[] };

/**
 * "Set up my searches from My rules": one whole-range search per car in his saved rules, and the searches it covers
 * paused (never deleted). `apply` false only says what would change; true does it.
 */
export async function searchesFromRulesAction(apply: boolean): Promise<RulesPlanState> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`rules-searches:${user.id}`, 6, 60_000)) return { ok: false, message: "Too many tries in a minute. Wait a moment." };
  const mine = await myRulesAction();
  if (!mine) return { ok: false, message: "Your rules couldn't load just now. Try again." };
  if (!mine.rules.models.length) return { ok: false, message: "Add the cars you'd buy to My rules first." };
  const all = await listSearches();
  if (!all.ok) return { ok: false, message: all.reason === "not-set-up" ? notSetUp : "Couldn't read your searches just now. Try again." };
  const plan = searchesFromRules(mine.rules, all.value);
  const said = { create: plan.create.map((s) => s.name), pause: plan.pause.map((s) => s.name), keep: plan.keep.map((s) => s.name) };
  if (!apply || (!plan.create.length && !plan.pause.length)) return { ok: true, done: false, ...said };
  for (const s of plan.create) {
    const r = await createSearch(s);
    if (!r.ok) return { ok: false, message: "Couldn't save the new searches just now. Try again." };
  }
  for (const s of plan.pause) await updateSearch(s.id, { active: false });
  revalidatePath("/searches");
  return { ok: true, done: true, ...said };
}

/** A new private key for the PC collector (shown once; a new one replaces the old). */
export async function newCollectorKeyAction(): Promise<{ ok: true; key: string } | { ok: false; message: string }> {
  if (!(await ownerAccount())) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  const r = await newCollectorKey();
  return r.ok ? { ok: true, key: r.value } : { ok: false, message: r.reason === "not-set-up" ? notSetUp : "Couldn't make a key just now." };
}

/** Saves where things stand with one car's seller (owner only; the fields are checked, the note is plain text). */
export async function trackAction(id: number, raw: { status?: unknown; quote?: unknown; note?: unknown; history?: unknown; nicb?: unknown }):Promise<{ ok: true; track: Track } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`track:${user.id}`, 30, 60_000)) return { ok: false, message: "Too many saves in a minute. Wait a moment." };
  if (!Number.isInteger(id)) return { ok: false, message: "That car wasn't found." };
  const track = readTrack(raw ?? {});
  const r = await setTrack(id, track);
  if (!r.ok && r.reason === "not-found") return { ok: false, message: "That car wasn't found (it may have been removed by a new search). Reload the page." };
  if (!r.ok) {
    const missing = r.reason === "not-set-up";
    return { ok: false, message: missing ? "The tracker isn't set up yet: run supabase/migrations/20261206d_listing_tracker.sql once in Supabase's SQL editor." : "Couldn't save just now. Try again." };
  }
  return { ok: true, track };
}

/** "Watch price" on a car in Have a look (owner only): pins it with today's price. It turns no check or alert on. */
export async function watchAction(id: unknown, on: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`watch:${user.id}`, 30, 60_000)) return { ok: false, message: "Too many in a minute. Wait a moment." };
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || typeof on !== "boolean") return { ok: false, message: "That car wasn't found." };
  const r = await setWatch(id, on);
  if (!r.ok) return { ok: false, message: r.reason === "not-found" ? "That car wasn't found (reload the page)." : "Couldn't save just now. Try again." };
  revalidatePath("/searches");
  return { ok: true };
}

/**
 * "Paste the history report" on a car's report (owner only): the text is read for facts (lib/evidence/history-facts),
 * which are all that's kept, never the text. Bound to the car's VIN: a report naming another VIN is refused; one naming
 * no VIN needs his confirmation that it's this car's.
 */
export async function attachReportAction(id: number, raw: unknown, noVinOk: unknown, from?: unknown): Promise<{ ok: true; summary: string } | { ok: false; message: string; confirm?: true }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`attach:${user.id}`, 10, 60_000)) return { ok: false, message: "Too many in a minute. Wait a moment." };
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "That car wasn't found." };
  if (typeof raw !== "string" || raw.trim().length < 20) return { ok: false, message: "Paste the report's text (its summary and accident sections)." };
  if (raw.length > 30_000) return { ok: false, message: "That's longer than a history report (30,000 characters at most)." };
  const own = await foundVin(id);
  if (!own.ok) return { ok: false, message: own.reason === "not-found" ? "That car wasn't found (reload the page)." : "Couldn't save just now. Try again." };
  // Under the buyer policy the report's own rows are kept too: owners, uses, auctions, service, a battery test.
  const mine = await listSearches();
  const read = readPaste(raw, { ownVin: own.value, from, noVinOk: noVinOk === true, ...(mine.ok && policyFor(mine.value) ? { detail: true } : {}) });
  if (!read.ok) return read;
  const r = await addReport(id, read.report);
  if (!r.ok) return { ok: false, message: r.reason === "not-found" ? "That car wasn't found (reload the page)." : "Couldn't save just now. Try again." };
  revalidatePath("/searches");
  return { ok: true, summary: read.summary };
}

/** Takes one pasted report off a found car (owner only), by when it was saved: its facts stop counting at once. */
export async function dropReportAction(id: number, at: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`attach:${user.id}`, 10, 60_000)) return { ok: false, message: "Too many in a minute. Wait a moment." };
  if (!Number.isInteger(id) || id <= 0 || typeof at !== "string" || at.length > 40 || Number.isNaN(Date.parse(at))) return { ok: false, message: "That report wasn't found." };
  const r = await dropReport(id, at);
  if (!r.ok) return { ok: false, message: r.reason === "not-found" ? "That report wasn't found (reload the page)." : "Couldn't take it off just now. Try again." };
  revalidatePath("/searches");
  return { ok: true };
}

/**
 * "Put it back" on a car Best so far took off as no longer listed (owner only): its listings' links, checked (http(s),
 * at most 10). The car shows again until a later check of its page finds it gone again.
 */
export async function putBackAction(raw: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`putback:${user.id}`, 20, 60_000)) return { ok: false, message: "Too many in a minute. Wait a moment." };
  const urls = (Array.isArray(raw) ? raw.slice(0, 10) : []).filter((u): u is string => {
    if (typeof u !== "string" || u.length > 2_000) return false;
    try {
      return /^https?:$/.test(new URL(u).protocol);
    } catch {
      return false;
    }
  });
  if (!urls.length) return { ok: false, message: "That car wasn't found." };
  const r = await keepListed(urls);
  if (!r.ok) return { ok: false, message: r.reason === "not-set-up" ? "The tracker isn't set up yet: run supabase/migrations/20261206d_listing_tracker.sql once in Supabase's SQL editor." : "Couldn't save just now. Try again." };
  if (r.value === 0) return { ok: false, message: "That car wasn't found (reload the page)." };
  revalidatePath("/searches");
  return { ok: true };
}

const NAME = /^[A-Za-z0-9 .&'-]{1,40}$/;

/**
 * Any car the owner checks, against the price model trained on every listing his saved searches have found for that
 * make and model (no API calls: his own stored listings). Null when there's no usable model (too few listings, or
 * too rough), or the car isn't described well enough. Inputs are checked; nothing is saved.
 */
export async function modelPriceAction(raw: {
  make?: unknown; model?: unknown; hybrid?: unknown; year?: unknown; miles?: unknown; trim?: unknown; state?: unknown; seller?: unknown; price?: unknown; fee?: unknown;
}): Promise<ModelVerdict | null> {
  if (!(await ownerAccount())) return null;
  const make = typeof raw.make === "string" ? raw.make.trim() : "";
  const model = typeof raw.model === "string" ? baseModel(raw.model) : "";
  const year = Number(raw.year), miles = Number(raw.miles), price = Number(raw.price);
  // The car's dealer fee, or null when it isn't known (then it's judged on asking prices: `judgeOneCar`).
  const fee = raw.fee == null ? null : Number(raw.fee);
  if (!NAME.test(make) || !NAME.test(model) || !Number.isInteger(year) || year < 1990 || year > 2100 || !(miles >= 0 && miles < 1_000_000) || !(price >= 500 && price <= 500_000)) return null;
  if (fee != null && !(Number.isFinite(fee) && fee >= 0 && fee <= 5_000)) return null;
  const hybrid = raw.hybrid === true;
  const trim = typeof raw.trim === "string" && raw.trim.length <= 60 ? raw.trim : null;
  const state = typeof raw.state === "string" && /^[A-Z]{2}$/.test(raw.state) ? raw.state : null;
  const seller = raw.seller === "private" ? "private" : raw.seller === "dealer" ? "dealer" : null;
  const t = await listTraining(make, model);
  if (!t.ok) return null;
  return judgeOneCar(t.value.filter((x) => (hybrid ? x.car.hybrid === true : x.car.hybrid !== true)), { year, miles, trim, state, seller }, { price, fee });
}

/**
 * What the owner's Auto searches already know about the car being checked (same VIN or same listing link): first
 * seen, price changes, every site it's on. Owner only; the VIN and link are checked; nothing is saved.
 */
export async function knownCarAction(raw: { vin?: unknown; url?: unknown }): Promise<KnownCar | null> {
  if (!(await ownerAccount())) return null;
  const v = typeof raw.vin === "string" ? normalizeVin(raw.vin) : "";
  const vin = isVinFormat(v) ? v : null;
  const urls = typeof raw.url === "string" && raw.url.length <= 600 ? linkForms(raw.url) : [];
  if (!vin && !urls.length) return null;
  const r = await listingsOf(vin, urls);
  return r.ok ? knownCar(r.value, urls) : null;
}

/**
 * Cheaper similar cars the owner's searches already found for the car being checked (a model year either side, at
 * most 25,000 more miles, still listed, $300+ cheaper by price plus fee): free evidence for the offer. Owner only;
 * inputs checked; nothing saved.
 */
export async function similarFoundAction(raw: {
  make?: unknown; model?: unknown; hybrid?: unknown; year?: unknown; miles?: unknown; cost?: unknown; url?: unknown; vin?: unknown;
}): Promise<SimilarCar[]> {
  if (!(await ownerAccount())) return [];
  const make = typeof raw.make === "string" ? raw.make.trim() : "";
  const model = typeof raw.model === "string" ? baseModel(raw.model) : "";
  const year = Number(raw.year), miles = Number(raw.miles), cost = Number(raw.cost);
  if (!NAME.test(make) || !NAME.test(model) || !Number.isInteger(year) || year < 1990 || year > 2100 || !(miles >= 0 && miles < 1_000_000) || !(cost >= 500 && cost <= 500_000)) return [];
  const v = typeof raw.vin === "string" ? normalizeVin(raw.vin) : "";
  const urls = typeof raw.url === "string" && raw.url.length <= 600 ? linkForms(raw.url) : [];
  const r = await listRecent(make, model);
  return r.ok ? cheaperFound(r.value, { year, miles, cost, hybrid: raw.hybrid === true, urls, vin: isVinFormat(v) ? v : null }) : [];
}
