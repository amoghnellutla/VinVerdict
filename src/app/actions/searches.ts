"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth/session";
import { dealerFees, fetchSavedSearch } from "@/lib/deal/client";
import { dealerSite, feeFor } from "@/lib/deal/fees";
import { rateLimit } from "@/lib/rate-limit";
import { milesPerYear } from "@/lib/deal/insights";
import { priceAt } from "@/lib/deal/national";
import { MISS_TEXT, nearMiss, readSearchForm, toRow, whyNot, type Miss } from "@/lib/searches/match";
import { createSearch, deleteSearch, editSearch, getSearch, newCollectorKey, updateSearch, upsertFound } from "@/lib/searches/store";
import { quotaBlock, recordUsage } from "@/lib/usage";

export type SearchFormState = { status: "idle" } | { status: "error"; message: string } | { status: "done"; id: number };

const notSetUp = "Saved searches need their tables: run supabase/migrations/20261206_saved_searches.sql in Supabase once (steps in Settings).";

/** New saved search (owner only). */
export async function createSearchAction(_prev: SearchFormState, form: FormData): Promise<SearchFormState> {
  if (!(await currentUser())) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  const read = readSearchForm((k) => {
    const v = form.get(k);
    return typeof v === "string" ? v : null;
  });
  if (!read.ok) return { status: "error", message: read.error };
  const r = await createSearch(read.value);
  if (!r.ok) return { status: "error", message: r.reason === "not-set-up" ? notSetUp : "Couldn't save the search just now. Try again." };
  revalidatePath("/searches");
  return { status: "done", id: r.value };
}

/** Change a saved search's filters (owner only); it searches again with them on the next visit. */
export async function editSearchAction(_prev: SearchFormState, form: FormData): Promise<SearchFormState> {
  if (!(await currentUser())) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  const id = Number(form.get("id"));
  if (!Number.isInteger(id)) return { status: "error", message: "That search wasn't found." };
  const read = readSearchForm((k) => {
    const v = form.get(k);
    return typeof v === "string" ? v : null;
  });
  if (!read.ok) return { status: "error", message: read.error };
  const r = await editSearch(id, read.value);
  if (!r.ok) return { status: "error", message: r.reason === "not-set-up" ? notSetUp : "Couldn't save the changes just now. Try again." };
  revalidatePath(`/searches/${id}`);
  revalidatePath("/searches");
  return { status: "done", id };
}

export async function deleteSearchAction(id: number): Promise<{ ok: boolean }> {
  if (!(await currentUser()) || !Number.isInteger(id)) return { ok: false };
  const r = await deleteSearch(id);
  revalidatePath("/searches");
  return { ok: r.ok };
}

export async function setSearchActiveAction(id: number, active: boolean): Promise<{ ok: boolean }> {
  if (!(await currentUser()) || !Number.isInteger(id)) return { ok: false };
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
  const user = await currentUser();
  if (!user) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  if (!Number.isInteger(id)) return { status: "error", message: "That search wasn't found." };
  if (!rateLimit(`saved-search:${user.id}`, 4, 60_000)) return { status: "error", message: "Too many searches in a minute. Wait a moment." };
  const got = await getSearch(id);
  if (!got.ok) return { status: "error", message: got.reason === "not-set-up" ? notSetUp : "That search wasn't found." };
  const s = got.value;
  const last = s.lastDealerRun ? Date.parse(s.lastDealerRun) : 0;
  if (!now && Date.now() - last < EVERY_HOURS * 3_600_000) return { status: "skipped", next: new Date(last + EVERY_HOURS * 3_600_000).toISOString() };

  const calls = s.seller === "all" ? 3 : s.seller === "dealer" ? 2 : 1;
  const blocked = await quotaBlock({ marketcheck: calls });
  if (blocked) return { status: "error", message: blocked };
  const r = await fetchSavedSearch(s);
  await recordUsage({ marketcheck: r.calls });
  const book = await dealerFees(r.cars.map((c) => c.url), 30);
  const withFees = r.cars.map((c) => {
    const read = book[dealerSite(c.url) ?? ""];
    return { ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded || read?.included || null, state: c.state, dealerFee: read?.fee }) };
  });
  // What the filters left out, said plainly ("all 39 are over your miles a year: the least driven is 21,400 a year").
  const misses = new Map<Miss, number>();
  for (const c of withFees) {
    const m = whyNot(c, s);
    if (m) misses.set(m, (misses.get(m) ?? 0) + 1);
  }
  const overUse = withFees.filter((c) => whyNot(c, s) === "perYear" && c.miles != null && c.year != null).map((c) => milesPerYear(c.miles!, c.year!));
  const left = misses.size
    ? `Left out: ${[...misses].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${n} ${MISS_TEXT[m]}`).join(", ")}.` +
      (overUse.length ? ` The least driven of those over your miles a year averages ${Math.min(...overUse).toLocaleString("en-US")} a year.` : "")
    : null;
  const rows = withFees
    .flatMap((c) => {
      if (whyNot(c, s) === null) return [c];
      const miss = nearMiss(c, s);
      return miss ? [{ ...c, miss }] : [];
    })
    .map((c) => toRow(c, c.seller === "private" ? "private seller" : "dealer"))
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const up = await upsertFound(id, rows);
  if (!up.ok) return { status: "error", message: up.reason === "not-set-up" ? notSetUp : "Couldn't save what was found just now." };
  const market = r.stats ? { n: r.stats.n, p10: Math.round(priceAt(r.stats, 10)), p25: Math.round(priceAt(r.stats, 25)), median: Math.round(r.stats.median), at: new Date().toISOString() } : undefined;
  await updateSearch(id, { lastDealerRun: new Date().toISOString(), market });
  revalidatePath(`/searches/${id}`);
  return {
    status: "done",
    added: up.value,
    seen: rows.filter((c) => !c.car.miss).length,
    checked: withFees.length,
    found: r.found,
    privateFound: r.privateFound,
    notes: r.failed.length ? [`MarketCheck's ${r.failed.join(" and ")} didn't load just now.`] : [],
    left,
  };
}

/** A new private key for the PC collector (shown once; a new one replaces the old). */
export async function newCollectorKeyAction(): Promise<{ ok: true; key: string } | { ok: false; message: string }> {
  if (!(await currentUser())) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  const r = await newCollectorKey();
  return r.ok ? { ok: true, key: r.value } : { ok: false, message: r.reason === "not-set-up" ? notSetUp : "Couldn't make a key just now." };
}
