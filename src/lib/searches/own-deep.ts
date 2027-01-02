import "server-only";
import { policyFor } from "@/lib/profile/policy";
import { createSupabase } from "@/lib/supabase/server";
import { claimUsage, deepBudget } from "@/lib/usage";
import { deepCheck } from "./deep-check";
import { cleanDeep, type DeepResult } from "./deep-result";
import { kept } from "./own-deep-size";
import type { Track } from "./match";
import { foundFrom, listSearches, type FoundRow } from "./store";

/**
 * "Deep check" on any car shown (Amogh, 2027-01-02): VinVerdict's whole check of one stored listing, run by the website at
 * once, with his PC off or busy. It reads what the searches stored (the card, and the listing's own page when they opened
 * it); the page itself is opened only by his PC, so the answer says so and the car keeps its turn there. The answer is kept
 * with the car (`track.deep`, by his own login) and read with the PC's (app/searches/board-data `deepAnswers`).
 */

export type OwnDeep = { ok: true; saved: boolean; headline: string } | { ok: false; why: "not-found" | "failed" };
export async function deepCheckStored(url: string, untilMs: number): Promise<OwnDeep> {
  const db = await createSupabase();
  const [rows, searches] = await Promise.all([db.from("found_listings").select("*").eq("url", url).order("last_seen", { ascending: false }).limit(5), listSearches()]);
  if (rows.error || !searches.ok) return { ok: false, why: "failed" };
  const mine = (rows.data as FoundRow[]).map(foundFrom);
  const r = mine[0];
  if (!r) return { ok: false, why: "not-found" };
  const s = searches.value.find((x) => x.id === r.searchId);
  const policy = policyFor(searches.value);
  const since = new Date(); since.setUTCHours(0, 0, 0, 0);
  // The paid lookups only inside the deep checks' share of the month's free quota (lib/usage), as for any other deep check.
  const today = (await ownDeeps()).filter((d) => d.priced && Date.parse(d.at) >= since.getTime()).length;
  const budget = await deepBudget(today);
  const zip = s?.zip ?? searches.value.find((x) => x.zip)?.zip ?? null;
  const { result } = await deepCheck(r, {
    search: { maxPrice: policy ? policy.hardPriceCeilingUsd : s?.maxPrice ?? null }, ...(policy ? { buyer: true } : {}), zip, claim: claimUsage, untilMs,
    ...(budget.left < 1 ? { noPrice: `The paid price check wasn't run: ${budget.why ?? "today's share of the free lookups is used."}` } : {}),
  });
  const small = kept(result);
  let saved = false;
  for (const x of small ? mine : []) {
    const base: Track = x.track ?? { status: null, quote: null, note: "", at: result.at, history: null, nicb: null };
    const up = await db.from("found_listings").update({ track: { ...base, deep: small } }).eq("id", x.id).select("id");
    saved = !up.error && (up.data ?? []).length > 0 || saved;
  }
  return { ok: true, saved, headline: result.headline };
}

/** Every answer kept with a car. None when they can't be read: the PC's own still count. */
export async function ownDeeps(): Promise<DeepResult[]> {
  try {
    const db = await createSupabase();
    const r = await db.from("found_listings").select("id, deep:track->deep").not("track->deep", "is", null).order("id", { ascending: false }).limit(300);
    return r.error ? [] : (r.data as { deep: unknown }[]).flatMap((x) => { const d = cleanDeep(x.deep); return d ? [d] : []; });
  } catch {
    return [];
  }
}
