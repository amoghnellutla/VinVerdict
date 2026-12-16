import "server-only";
import { currentUser, type User } from "@/lib/auth/session";
import { createSupabase } from "@/lib/supabase/server";
import { quotaBlock, type Provider } from "@/lib/usage";
import { isOwner, overPassCap, planFrom, type Plan } from "./plan";

/**
 * Who is asking, and what their plan lets them do (the Hunt Pass plan, Phase 1). The one place that decides it:
 * every action that spends paid lookups, or runs the owner's own tools, asks here first.
 *
 * - **owner**: before sign-up opens (OPEN_SIGNUP unset), every login, as today; after, only the logins in
 *   OWNER_USER_IDS (else RESEARCH_USER_IDS, which already lists the owner). Everything.
 * - **pass**: a Hunt Pass that hasn't ended (`entitlements`, supabase/migrations/20261218_accounts.sql). Paid lookups
 *   without the "I'm human" check, inside a monthly cap per person (`PASS_MONTHLY_CAP`).
 * - **free**: any other login. The free checks, saving to My cars, My rules, Auto search's saved searches; paid
 *   lookups only through the same daily allowance as a visitor, keyed by the account.
 *
 * Fails closed: an entitlement that can't be read is "free", never "pass".
 */

export type Account = User & { plan: Plan };

export async function account(): Promise<Account | null> {
  const user = await currentUser();
  if (!user) return null;
  const env = { open: process.env.OPEN_SIGNUP, owners: process.env.OWNER_USER_IDS, researchers: process.env.RESEARCH_USER_IDS };
  if (isOwner(user.id, env)) return { ...user, plan: "owner" };
  return { ...user, plan: planFrom(await passUntil()) };
}

/** The owner's own tools (the PC collector and agent, Auto search, the share key): the owner's login, else null. */
export async function ownerAccount(): Promise<Account | null> {
  const a = await account();
  return a?.plan === "owner" ? a : null;
}

export const PASS_ONLY = "Live market lookups are part of the Hunt Pass (coming soon). Every free check on this page still works.";

/**
 * The gate in front of every paid lookup: a login with a plan that includes it (owner or Hunt Pass), the Pass's own
 * monthly cap, then the shared free-quota guard. Returns the login, or the message to show.
 */
export async function paidLookup(needs: Partial<Record<Provider, number>>): Promise<{ ok: true; who: Account } | { ok: false; message: string }> {
  const who = await account();
  if (!who) return { ok: false, message: "Your login has expired. Reload and log in again." };
  if (!privileged(who)) return { ok: false, message: PASS_ONLY };
  const blocked = (await passBlock(who, needs)) ?? (await quotaBlock(needs));
  return blocked ? { ok: false, message: blocked } : { ok: true, who };
}

/** Owner or Hunt Pass: paid lookups without the visitor allowance. */
export const privileged = (a: Account | null): a is Account => !!a && (a.plan === "owner" || a.plan === "pass");

/** When this login's Hunt Pass ends (its own row, by row-level security), or null. */
async function passUntil(): Promise<Date | null> {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("entitlements").select("pass_until").maybeSingle();
    if (error || !data?.pass_until) return null;
    const until = new Date(data.pass_until as string);
    return Number.isFinite(until.getTime()) ? until : null;
  } catch {
    return null;
  }
}

/**
 * A Hunt Pass holder's own share of the paid lookups this month: refused when the next step would pass their cap, or
 * when their own usage can't be read (fails closed). The owner has no cap of his own; the shared free-quota guard
 * (`quotaBlock`) still applies to everyone.
 */
export async function passBlock(a: Account, needs: Partial<Record<Provider, number>>): Promise<string | null> {
  if (a.plan !== "pass") return null;
  try {
    const db = await createSupabase();
    const month = new Date().toISOString().slice(0, 7);
    const { data, error } = await db.from("api_usage").select("provider, calls").eq("month", month);
    if (error) return "Can't confirm your lookups this month right now, so this one is skipped. Try again in a minute.";
    const used: Partial<Record<Provider, number>> = {};
    for (const r of data ?? []) used[r.provider as Provider] = Number(r.calls) || 0;
    return overPassCap(used, needs);
  } catch {
    return "Can't confirm your lookups this month right now, so this one is skipped. Try again in a minute.";
  }
}
