import "server-only";
import { createHash } from "node:crypto";
import { ownerAccount } from "@/lib/plan/entitlements";
import { createSupabase } from "@/lib/supabase/server";

/**
 * What the stored cars, his marks on them and the PC's runs look like right now, in a few small reads: the same words as
 * last time mean nothing changed, so what was worked out from them still holds (lib/kept). Every save moves it: a search's
 * (`last_seen`, the count), his own (the tracker), a run's report. Null when it can't be read: then nothing is used again.
 */
export async function signatures(ids: number[], days = 21): Promise<{ who: string; /** His own marks and reports, and what was researched. */ his: string; cars: string; runs: string } | null> {
  try {
    const who = await ownerAccount();
    if (!who) return null;
    const db = await createSupabase();
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    // The cut-off moves with the clock: to the hour, or the count would change with every page.
    const from = `${since.slice(0, 13)}:00:00.000Z`;
    const [runs, marks, research, ...lists] = await Promise.all([
      db.from("collector_runs").select("ran_at", { count: "exact" }).order("ran_at", { ascending: false }).limit(1),
      db.from("found_listings").select("id, price, track").not("track", "is", null).order("id").limit(1_000),
      db.from("vin_research").select("searched_at", { count: "exact" }).order("searched_at", { ascending: false }).limit(1),
      ...ids.map((id) => db.from("found_listings").select("last_seen", { count: "exact" }).eq("search_id", id).gte("last_seen", from).order("last_seen", { ascending: false }).limit(1)),
    ]);
    if (runs.error || marks.error || lists.some((l) => l.error) || (marks.data ?? []).length >= 1_000) return null;
    const last = (x: { count: number | null; data: unknown }) => [x.count, JSON.stringify(x.data)];
    const short = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
    // The research table may not be set up: then there is none.
    return { who: who.id, runs: last(runs).join("|"), his: short([ids, marks.data, research.error ? null : last(research)]), cars: short(lists.map(last)) };
  } catch {
    return null;
  }
}
