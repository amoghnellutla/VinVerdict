import "server-only";
import { currentUser } from "@/lib/auth/session";

/**
 * Who may use "Research this VIN online" (Amogh, 2026-12-06: "only you and me can use it, later we can make it
 * public"): the logins listed in RESEARCH_USER_IDS (Supabase user ids, comma-separated; .env.local and Vercel only).
 * Not set, or not listed: no one. Fails closed.
 */
export function researchAllowed(userId: string | null | undefined): boolean {
  if (!userId) return false;
  const ids = (process.env.RESEARCH_USER_IDS ?? "").split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s));
  return ids.includes(userId);
}

/** The logged-in (two-step) user, when they may research. */
export async function researcher(): Promise<{ id: string } | null> {
  const user = await currentUser();
  return user && researchAllowed(user.id) ? { id: user.id } : null;
}
