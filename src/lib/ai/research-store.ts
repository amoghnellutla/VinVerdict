import "server-only";
import { createSupabase } from "@/lib/supabase/server";
import { researchHeadline, type VinResearch } from "./vin-research";

/** A stored research result (supabase/migrations/20261206e_web_research.sql), the owner's own rows only. */
export type StoredResearch = { vin: string; verdict: VinResearch["verdict"]; headline: string; searchedAt: string; result: VinResearch };

/** How long a search's answer is reused before searching again. */
export const RESEARCH_FRESH_DAYS = 30;
export const isFresh = (searchedAt: string, now = new Date()) => now.getTime() - Date.parse(searchedAt) < RESEARCH_FRESH_DAYS * 86_400_000;

/** These VINs' stored research (null when the table isn't set up or can't be read). */
export async function getResearch(vins: string[]): Promise<Map<string, StoredResearch> | null> {
  const want = [...new Set(vins.filter((v) => /^[A-HJ-NPR-Z0-9]{17}$/.test(v)))].slice(0, 500);
  if (!want.length) return new Map();
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("vin_research").select("vin, verdict, headline, searched_at, result").in("vin", want);
    if (error) return null;
    return new Map((data ?? []).map((r) => [r.vin as string, { vin: r.vin as string, verdict: r.verdict as StoredResearch["verdict"], headline: r.headline as string, searchedAt: r.searched_at as string, result: r.result as VinResearch }]));
  } catch {
    return null;
  }
}

/** How many VINs this login researched since the start of today (UTC): the daily cap on automatic research. */
export async function researchedToday(now = new Date()): Promise<number | null> {
  try {
    const db = await createSupabase();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const { count, error } = await db.from("vin_research").select("vin", { count: "exact", head: true }).gte("searched_at", start);
    return error ? null : count ?? 0;
  } catch {
    return null;
  }
}

export async function saveResearch(r: VinResearch, listing: Record<string, unknown> | null): Promise<boolean> {
  try {
    const db = await createSupabase();
    const { error } = await db.from("vin_research").upsert({ vin: r.vin, verdict: r.verdict, headline: researchHeadline(r).slice(0, 600), result: r, listing, searched_at: r.at }, { onConflict: "user_id,vin" });
    return !error;
  } catch {
    return false;
  }
}

/** Every VIN this login has researched, with what its listing looked like: the title-risk model's examples. */
export async function allResearch(): Promise<{ vin: string; verdict: StoredResearch["verdict"]; listing: Record<string, unknown> | null }[] | null> {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("vin_research").select("vin, verdict, listing").order("searched_at", { ascending: false }).limit(3000);
    if (error) return null;
    return (data ?? []).map((r) => ({ vin: r.vin as string, verdict: r.verdict as StoredResearch["verdict"], listing: (r.listing as Record<string, unknown> | null) ?? null }));
  } catch {
    return null;
  }
}
