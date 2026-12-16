/**
 * The plan rules, pure (no network), so they're unit-tested on their own. `entitlements.ts` reads the login and the
 * database and asks these.
 */

export type Plan = "owner" | "pass" | "free";

type Provider = "marketcheck" | "autodev" | "tavily";

/**
 * A Hunt Pass holder's paid lookups a month. About 10 full price checks (each up to 4 MarketCheck + 2 Auto.dev);
 * web research (Tavily) stays the owner's. Set well under the shared free quota so one person can't use it up.
 */
export const PASS_MONTHLY_CAP: Record<Provider, number> = { marketcheck: 40, autodev: 20, tavily: 0 };

/** The owner logins: OWNER_USER_IDS, else RESEARCH_USER_IDS. Only well-formed ids count; none set means no owner. */
export function ownerIdsFrom(owners: string | undefined, researchers: string | undefined): string[] {
  const raw = owners?.trim() ? owners : researchers ?? "";
  return raw
    .split(/[,;\s]+/)
    .map((s) => s.replace(/["']/g, "").trim().toLowerCase())
    .filter((s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s));
}

/**
 * Is this login the owner? Until sign-up is opened (OPEN_SIGNUP=1), accounts exist only when Amogh makes them in the
 * Supabase dashboard, so every two-step login is an owner, as before. Once it's open, only the listed ids are.
 */
export function isOwner(id: string, env: { open?: string; owners?: string; researchers?: string }): boolean {
  if (env.open?.trim() !== "1") return true;
  return ownerIdsFrom(env.owners, env.researchers).includes(id.toLowerCase());
}

/** A Pass that ends after `now` is a pass; ended, missing or unreadable is free. */
export function planFrom(passUntil: Date | null, now = new Date()): Plan {
  return passUntil && passUntil.getTime() > now.getTime() ? "pass" : "free";
}

/** The message when the next step would pass a Hunt Pass holder's monthly cap, else null. */
export function overPassCap(used: Partial<Record<Provider, number>>, needs: Partial<Record<Provider, number>>): string | null {
  for (const [p, n] of Object.entries(needs) as [Provider, number][]) {
    if (!n) continue;
    const cap = PASS_MONTHLY_CAP[p];
    if ((used[p] ?? 0) + n > cap) {
      return cap === 0
        ? "That lookup isn't part of the Hunt Pass."
        : `That's this month's live lookups for your Hunt Pass (${used[p] ?? 0} of ${cap} used). The free checks still work, and the lookups come back on the 1st.`;
    }
  }
  return null;
}
