import "server-only";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Monthly API usage meter (PLAN.md §10, Phase 7). Counts requests per
 * provider for the logged-in user in Supabase (row-level security). It
 * counts every request, even ones the "use cache" layer may answer for free,
 * so it errs high: a safe guide for the free quotas. If the table isn't set
 * up yet, recording is skipped silently and the meter shows nothing.
 */

export type Provider = "marketcheck" | "autodev" | "tavily";
/** Free monthly quotas. Tavily: the free Researcher plan, 1,000 credits a month, 1 per basic search (no card). */
export const MONTHLY_LIMIT: Record<Provider, number> = { marketcheck: 500, autodev: 1_000, tavily: 1_000 };
const PROVIDERS = Object.keys(MONTHLY_LIMIT) as Provider[];
const NAME: Record<Provider, string> = { marketcheck: "MarketCheck", autodev: "Auto.dev", tavily: "Tavily web search" };

const month = (d = new Date()) => d.toISOString().slice(0, 7);

export async function recordUsage(counts: Partial<Record<Provider, number>>): Promise<void> {
  const db = await createSupabase();
  try {
    const m = month();
    for (const [provider, n] of Object.entries(counts) as [Provider, number][]) {
      if (!n) continue;
      // Atomic add (supabase/migrations/20261110_security_hardening.sql); the
      // read-then-write below is the fallback until that file has been run.
      const rpc = await db.rpc("add_api_usage", { p_provider: provider, p_calls: n });
      if (!rpc.error) continue;
      const cur = await db.from("api_usage").select("calls").eq("month", m).eq("provider", provider).maybeSingle();
      if (cur.error) return; // table missing or not reachable: the meter is optional
      await db.from("api_usage").upsert({ month: m, provider, calls: (cur.data?.calls ?? 0) + n }, { onConflict: "user_id,month,provider" });
    }
  } catch {
    // Optional feature: never let the meter break a check.
  }
}

export async function getUsage(o: { strict?: boolean } = {}): Promise<Record<Provider, number> | null> {
  const db = await createSupabase();
  try {
    // Every login's calls this month (one API key serves them all): 20261206c_collector_automation.sql.
    const total = await db.rpc("api_usage_total");
    if (!total.error && Array.isArray(total.data)) {
      const out: Record<Provider, number> = { marketcheck: 0, autodev: 0, tavily: 0 };
      for (const r of total.data as { provider: string; calls: number }[]) if ((PROVIDERS as string[]).includes(r.provider)) out[r.provider as Provider] = Number(r.calls) || 0;
      return out;
    }
    // Without a login (the PC collector), "own rows" would read as nothing used: refuse instead.
    if (o.strict) return null;
    // Before that file is run: this login's own rows.
    const { data, error } = await db.from("api_usage").select("provider, calls").eq("month", month());
    if (error) return null;
    const out: Record<Provider, number> = { marketcheck: 0, autodev: 0, tavily: 0 };
    for (const r of data ?? []) if ((PROVIDERS as string[]).includes(r.provider)) out[r.provider as Provider] = r.calls as number;
    return out;
  } catch {
    return null;
  }
}

/** Keep this share of each monthly quota unused, as a safety margin. */
const RESERVE = 0.05;

/**
 * Hard stop before spending quota: refuses when this month's recorded calls
 * plus what the next step needs would pass the free limit (minus a 5%
 * margin). Stored in Supabase, so it holds across every server instance,
 * unlike the in-memory per-minute limits. Returns a message to show, or null
 * when it's fine.
 *
 * Hard rule (Amogh, 2026-11-12: "I should never be charged"): it fails closed.
 * If the meter can't be read, the paid call doesn't happen. VinVerdict never
 * spends what it can't prove is inside the free quota.
 */
export async function quotaBlock(needs: Partial<Record<Provider, number>>, o: { strict?: boolean } = {}): Promise<string | null> {
  const used = await getUsage(o);
  const cant = "Can't confirm the free lookup quota right now, so this lookup is skipped (VinVerdict never risks a paid call). Try again in a minute.";
  if (!used) return cant;
  // Demo visitors' live checks this month (~2 MarketCheck + 2 Auto.dev each). `strict` (the PC collector, no login):
  // a count that can't be read refuses the call instead of counting as 0.
  const guest = await guestMonthChecks();
  if (guest == null && o.strict) return cant;
  used.marketcheck += (guest ?? 0) * 2;
  used.autodev += (guest ?? 0) * 2;
  for (const [provider, n] of Object.entries(needs) as [Provider, number][]) {
    if (n && used[provider] + n > MONTHLY_LIMIT[provider] * (1 - RESERVE)) {
      const name = NAME[provider];
      return `This month's free ${name} lookups are used up (${used[provider]} of ${MONTHLY_LIMIT[provider]}). They reset on the 1st.`;
    }
  }
  return null;
}

/** One deep check's paid calls: the owner's price check (the live listing, the VIN's history, the price sources). */
export const DEEP_CHECK_CALLS: Partial<Record<Provider, number>> = { marketcheck: 4, autodev: 2 };

/**
 * How many deep checks may run now, spread evenly over the rest of the month (Amogh: "spread over the month"). Pure.
 * For each provider a deep check uses: what's left this month under the 5% margin, less every remaining day's
 * automatic dealer searches (`dealerPerDay`, today included), divided by the days left (today included) and by one
 * check's calls, gives the day's share; `today` (deep checks already run today) comes off it. The smallest wins.
 */
export function deepAllowance(i: { used: Record<Provider, number>; now: Date; dealerPerDay: Partial<Record<Provider, number>>; today: number; cost?: Partial<Record<Provider, number>> }): { left: number; why: string | null } {
  const cost = i.cost ?? DEEP_CHECK_CALLS;
  const days = new Date(Date.UTC(i.now.getUTCFullYear(), i.now.getUTCMonth() + 1, 0)).getUTCDate();
  const daysLeft = days - i.now.getUTCDate() + 1;
  let left = Infinity;
  let why: string | null = null;
  for (const [p, c] of Object.entries(cost) as [Provider, number][]) {
    if (!c) continue;
    const spare = MONTHLY_LIMIT[p] * (1 - RESERVE) - i.used[p] - (i.dealerPerDay[p] ?? 0) * daysLeft;
    const perDay = Math.floor(spare / daysLeft / c);
    const n = perDay - i.today;
    if (n < left) {
      left = n;
      why =
        n > 0 ? null
          : spare < c ? `The rest of this month's free ${NAME[p]} lookups are kept for the daily dealer searches.`
            : perDay < 1 ? `What's left of this month's free ${NAME[p]} lookups, spread over the ${daysLeft} days left, is under one deep check a day; the next one waits.`
              : `Today's share of the free ${NAME[p]} lookups for deep checks is used; more tomorrow.`;
    }
  }
  return { left: Math.max(0, left === Infinity ? 0 : left), why };
}

/** The deep checks allowed now, from the meter (every login and the demo visitors). Unreadable meter: none. */
export async function deepBudget(dealerPerDay: Partial<Record<Provider, number>>, today: number): Promise<{ left: number; why: string | null }> {
  const used = await getUsage({ strict: true });
  const guest = await guestMonthChecks();
  if (!used || guest == null) return { left: 0, why: "Can't read the free lookup meter right now, so no deep check runs (VinVerdict never risks a paid call)." };
  used.marketcheck += guest * 2;
  used.autodev += guest * 2;
  return deepAllowance({ used, now: new Date(), dealerPerDay, today });
}

/** Demo visitors' live price checks this month; null when it can't be read. */
async function guestMonthChecks(): Promise<number | null> {
  const db = await createSupabase();
  try {
    const { data, error } = await db.rpc("guest_month_usage");
    return !error && typeof data === "number" && data >= 0 ? data : null;
  } catch {
    return null;
  }
}

/**
 * Counts calls BEFORE they're made, and says whether the count was stored. For a service whose meter row may not be
 * set up yet (Tavily: supabase/migrations/20261206e_web_research.sql), recording after the call would fail silently
 * and the meter would never stop anything; this fails closed instead: no stored count, no call.
 */
export async function reserveUsage(provider: Provider, calls: number): Promise<boolean> {
  const db = await createSupabase();
  try {
    const rpc = await db.rpc("add_api_usage", { p_provider: provider, p_calls: calls });
    return !rpc.error;
  } catch {
    return false;
  }
}
