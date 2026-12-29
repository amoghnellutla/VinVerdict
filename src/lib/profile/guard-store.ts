import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanGuard, guardOf, okFrom, pausedUnder, pauseFor, type Guard, type OwnerOk } from "./guard";
import type { BuyerPolicy } from "./policy";
import { createSupabase } from "@/lib/supabase/server";

const NO_FUNCTION = new Set(["PGRST202", "42883", "42P01"]);
/**
 * The pause for one of the collector's requests: what the PC sent (`guard`) or what the newest run report says
 * (`collector_guard`, supabase/migrations/20261228c_evidence.sql); either one pauses. `lifted`: the pause the PC's last
 * audit ended, whose report the site gets only with the next run. When neither can say, it's a pause: a request that
 * knows nothing never sends good news.
 */
export async function pauseNow(db: Pick<SupabaseClient, "rpc">, hash: string, sent: unknown, lifted: unknown): Promise<Guard | null> {
  const { data, error } = await db.rpc("collector_guard", { p_key_hash: hash });
  const x = data as { known?: unknown; guard?: unknown } | null;
  if (error || x?.known !== true) {
    if (sent !== undefined || (error && NO_FUNCTION.has(error.code ?? ""))) return pauseFor(sent, null, null);
    return cleanGuard({});
  }
  const stored = cleanGuard(x.guard);
  return pauseFor(sent, stored && stored.id === lifted ? null : stored, null);
}

/** His "go on", from his own account's settings, for the board. Null when it can't be read: then the pause stays. */
export async function myGuardOk(): Promise<OwnerOk> {
  try {
    const { data, error } = await (await createSupabase()).auth.getUser();
    return error || !data.user ? null : okFrom((data.user.user_metadata ?? {}).vv_rules);
  } catch {
    return null;
  }
}

/**
 * The policy a page decides under, with the pause in it when there is one. Reports that can't be read say nothing about
 * a pause, and need not: without them no car has a deep check, so none is recommended. With no profile nothing is read.
 */
export async function underPause(policy: BuyerPolicy | null, runs: { ok: true; value: { report: object }[] } | { ok: false } | null): Promise<{ policy: BuyerPolicy | null; guard: Guard | null }> {
  const reports = policy && runs?.ok ? runs.value.map((r) => r.report) : [];
  if (!policy || !guardOf(reports, null)) return { policy, guard: null };
  const guard = guardOf(reports, await myGuardOk());
  return { policy: pausedUnder(policy, guard), guard };
}
