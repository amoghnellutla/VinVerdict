import "server-only";
import type { Claim } from "@/lib/meter";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Monthly API usage meter (PLAN.md §10, Phase 7). Counts requests per
 * provider for the logged-in user in Supabase (row-level security). It
 * counts every request, even ones the "use cache" layer may answer for free,
 * so it errs high: a safe guide for the free quotas. A call is counted
 * before it's made (`claimUsage`); one that can't be counted isn't made.
 */

export type Provider = "marketcheck" | "autodev" | "tavily";
/** Free monthly quotas. Tavily: the free Researcher plan, 1,000 credits a month, 1 per basic search (no card). */
export const MONTHLY_LIMIT: Record<Provider, number> = { marketcheck: 500, autodev: 1_000, tavily: 1_000 };
const PROVIDERS = Object.keys(MONTHLY_LIMIT) as Provider[];
const NAME: Record<Provider, string> = { marketcheck: "MarketCheck", autodev: "Auto.dev", tavily: "Tavily web search" };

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
    // No total, no lookup (fails closed). With more than one login, one login's own rows would read as far less than
    // what was really used; `strict` is kept for callers that say so.
    void o.strict;
    return null;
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
  // Demo visitors' live checks this month (~2 MarketCheck + 2 Auto.dev each). A count that can't be read refuses any
  // MarketCheck or Auto.dev call, logged in or not (`strict` or not): counted as 0 it would hide up to 190 MarketCheck
  // calls a month. Visitors never use Tavily, so a web search doesn't wait on their count.
  const guest = await guestMonthChecks();
  if (guest == null && (o.strict || (needs.marketcheck ?? 0) > 0 || (needs.autodev ?? 0) > 0)) return cant;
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
 * Deep checks come first (Amogh, 2026-12-22: "yes spend free marketcheck lookups on deepchecks"): this many a day, for
 * every day left in the month (today included), is kept for them before any dealer search may run. 2 a day is 8
 * MarketCheck and 4 Auto.dev calls, 248 and 124 in a 31-day month; the dealer searches run with the rest.
 */
export const DEEP_KEPT_PER_DAY = 2;

/** Days left in the month, today included (UTC, like the meter's month). */
const daysLeftIn = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate() - now.getUTCDate() + 1;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * How many deep checks may run now, spread evenly over the rest of the month (Amogh: "spread over the month"). Pure.
 * For each provider a deep check uses: what's left this month under the 5% margin, divided by the days left (today
 * included) and by one check's calls, gives the day's share; `today` (deep checks already run today) is counted back
 * into what was left, so the share doesn't shrink as the day's checks run, and comes off the share. The
 * smallest wins. Nothing is held back for the dealer searches: they wait for the deep checks (`dealerAllowance`).
 * `note` says, for the run log, how many may run and why (always, with the numbers); `why` only when none may.
 */
export function deepAllowance(i: { used: Record<Provider, number>; now: Date; today: number; cost?: Partial<Record<Provider, number>> }): { left: number; why: string | null; note: string } {
  const cost = i.cost ?? DEEP_CHECK_CALLS;
  const daysLeft = daysLeftIn(i.now);
  let left = Infinity;
  let why: string | null = null;
  let note = "No deep check uses a metered lookup.";
  for (const [p, c] of Object.entries(cost) as [Provider, number][]) {
    if (!c) continue;
    // What was left before today's own deep checks (their calls are in `used`), so the day's share holds all day.
    const spare = Math.max(0, Math.floor(MONTHLY_LIMIT[p] * (1 - RESERVE) - i.used[p] + i.today * c));
    const perDay = Math.floor(spare / daysLeft / c);
    const n = perDay - i.today;
    if (n < left) {
      left = n;
      note =
        `Deep checks today: ${perDay} (${i.today} run, ${Math.max(0, n)} left). ${spare} of this month's free ${NAME[p]} lookups were left under the 5% margin before today's deep checks, ` +
        `spread over ${plural(daysLeft, "day")} (today included) at ${c} a check; deep checks come before the dealer searches.`;
      why =
        n > 0 ? null
          : spare < c ? `This month's free ${NAME[p]} lookups are used up (${spare} left under the 5% margin, a deep check needs ${c}). They reset on the 1st.`
            : perDay < 1 ? `The ${spare} free ${NAME[p]} lookups left this month, spread over ${plural(daysLeft, "day")}, are under one deep check a day; the next one waits.`
              : `Today's ${plural(perDay, "deep check")} from the free ${NAME[p]} lookups ${perDay === 1 ? "has" : "have"} run; more tomorrow.`;
    }
  }
  return { left: Math.max(0, left === Infinity ? 0 : left), why, note };
}

/**
 * What the collector's next deep check may do (app/api/collector, op "deep"). Pure. Within the day's share: the paid
 * check. Past it (the share used, the month's quota used up, or a meter that can't be read): up to `freePerDay` free
 * reports a day, with no metered call at all, each labelled with the real reason it isn't priced (R14: an unpriced
 * report never reads as "today's priced check has run" when the month is used up or the meter is down). Else none.
 */
export function deepGate(b: { left: number; why: string | null }, today: number, paidToday: number, freePerDay: number): { run: "paid" | "free" | "none"; noPrice?: string } {
  if (b.left >= 1) return { run: "paid" };
  if (today - paidToday >= freePerDay) return { run: "none" };
  return { run: "free", noPrice: `A free report, without the paid price check: ${b.why ?? "today's priced deep checks have run."}` };
}

/** The deep checks allowed now, from the meter (every login and the demo visitors). Unreadable meter: none. */
export async function deepBudget(today: number): Promise<{ left: number; why: string | null; note: string }> {
  const used = await meterWithGuests();
  if (!used) {
    const why = "Can't read the free lookup meter right now, so no deep check runs (VinVerdict never risks a paid call).";
    return { left: 0, why, note: why };
  }
  return deepAllowance({ used, now: new Date(), today });
}

/**
 * Whether a dealer search's `calls` MarketCheck lookups fit after the deep checks' share. Pure. The month's count plus
 * them must stay under the 5% margin less `DEEP_KEPT_PER_DAY` deep checks for every day left, today included. Returns
 * the reason it waits, or null.
 */
export function dealerAllowance(i: { used: Record<Provider, number>; now: Date; calls: number }): string | null {
  const daysLeft = daysLeftIn(i.now);
  const kept = (DEEP_CHECK_CALLS.marketcheck ?? 0) * DEEP_KEPT_PER_DAY * daysLeft;
  const room = Math.floor(MONTHLY_LIMIT.marketcheck * (1 - RESERVE) - kept - i.used.marketcheck);
  if (i.calls <= room) return null;
  return (
    `Kept for deep checks: ${kept} of this month's free MarketCheck lookups are held for ${DEEP_KEPT_PER_DAY} deep checks a day over the ` +
    `${plural(daysLeft, "day")} left, and ${i.used.marketcheck} are used, so ${Math.max(0, room)} are left for dealer searches (this one needs ${i.calls}).`
  );
}

/**
 * The guard for a dealer search: `quotaBlock` first (the 95% line, an unreadable meter refuses), then the deep checks'
 * share (`dealerAllowance`), read from the same meter. A reason it doesn't run, or null.
 */
export async function dealerBlock(calls: number, o: { strict?: boolean } = {}): Promise<string | null> {
  const blocked = await quotaBlock({ marketcheck: calls }, o);
  if (blocked) return blocked;
  const used = await meterWithGuests();
  if (!used) return "Can't confirm the free lookup quota right now, so this lookup is skipped (VinVerdict never risks a paid call). Try again in a minute.";
  return dealerAllowance({ used, now: new Date(), calls });
}

/** Deep checks a day whose Auto.dev calls are kept before the dealer feed may read a page: more than MarketCheck allows, so the feed never costs one. */
export const FEED_KEEPS_PER_DAY = 6;
/** Whether `calls` pages of the dealer feed fit in Auto.dev's free month after the deep checks' share. Pure. */
export function feedAllowance(i: { used: Record<Provider, number>; now: Date; calls: number }): string | null {
  const kept = (DEEP_CHECK_CALLS.autodev ?? 0) * FEED_KEEPS_PER_DAY * daysLeftIn(i.now);
  const room = Math.floor(MONTHLY_LIMIT.autodev * (1 - RESERVE) - kept - i.used.autodev);
  return i.calls <= room ? null : `Dealer feed (Auto.dev): waits, ${kept} of its free lookups are kept for the deep checks of the ${plural(daysLeftIn(i.now), "day")} left.`;
}
export async function feedBlock(calls: number): Promise<string | null> {
  const blocked = await quotaBlock({ autodev: calls }, { strict: true });
  if (blocked) return blocked;
  const used = await meterWithGuests();
  return used ? feedAllowance({ used, now: new Date(), calls }) : "Dealer feed (Auto.dev): waits, its free quota can't be read right now.";
}

/** This month's calls with the demo visitors' checks added (~2 MarketCheck + 2 Auto.dev each); null when either can't be read. */
async function meterWithGuests(): Promise<Record<Provider, number> | null> {
  const used = await getUsage({ strict: true });
  const guest = await guestMonthChecks();
  if (!used || guest == null) return null;
  used.marketcheck += guest * 2;
  used.autodev += guest * 2;
  return used;
}

/**
 * No call is made past this share of a free quota, however many checks run at once: `quotaBlock` stops new checks at
 * 95%, and what's already running may finish inside the margin. Kept short of 100% for calls the meter never saw.
 */
export const LAST_LINE = 0.98;

async function claimWith(add: (p: Provider, n: number) => Promise<boolean>, counts: Partial<Record<Provider, number>>): Promise<string | null> {
  const cant = "Can't count this lookup against the free quota right now, so it wasn't made (VinVerdict never risks a paid call). Try again in a minute.";
  const asked = (Object.entries(counts) as [Provider, number][]).filter(([, n]) => n > 0);
  if (!asked.length) return null;
  for (const [p, n] of asked) if (!(await add(p, n))) return cant;
  // Read after the add: of any calls claimed at the same moment, the last to be added sees all of them.
  const used = await meterWithGuests();
  if (!used) return cant;
  for (const [p] of asked) if (used[p] > MONTHLY_LIMIT[p] * LAST_LINE) return `This month's free ${NAME[p]} lookups are used up. They reset on the 1st.`;
  return null;
}

/** lib/meter `Claim` for a login: its own meter row, the total of every login and the demo visitors. */
export const claimUsage: Claim = (counts) => claimWith(reserveUsage, counts);

/** The same for the PC collector, which has a key and no login. `add` stores the count and says whether it was stored. */
export const collectorClaim = (add: (p: Provider, n: number) => Promise<boolean>): Claim => (counts) => claimWith(add, counts);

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
