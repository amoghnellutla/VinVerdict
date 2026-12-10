"use server";

import { currentUser } from "@/lib/auth/session";
import { DEFAULT_RULES, parseRules, type BuyerRules } from "@/lib/rules/rules";
import { createSupabase } from "@/lib/supabase/server";

/**
 * The owner's rules (Settings → My rules), kept in his own account's settings (Supabase user metadata: no table, no
 * SQL to run). They're preferences, never used to decide who can do what. His mission until he changes them.
 */
const KEY = "vv_rules";

export async function myRulesAction(): Promise<{ rules: BuyerRules; saved: boolean } | null> {
  if (!(await currentUser())) return null;
  try {
    const supabase = await createSupabase();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    const saved = parseRules((data.user.user_metadata ?? {})[KEY]);
    return { rules: saved ?? DEFAULT_RULES, saved: !!saved };
  } catch {
    return null;
  }
}

export async function saveRulesAction(raw: unknown): Promise<{ ok: true; rules: BuyerRules } | { ok: false; message: string }> {
  if (!(await currentUser())) return { ok: false, message: "Your login has expired. Reload and log in again." };
  const rules = parseRules(raw);
  if (!rules) return { ok: false, message: "Something in the rules isn't valid: check the price, the years and the names." };
  try {
    const supabase = await createSupabase();
    const { error } = await supabase.auth.updateUser({ data: { [KEY]: rules } });
    if (error) return { ok: false, message: "Couldn't save just now. Try again." };
    return { ok: true, rules };
  } catch {
    return { ok: false, message: "Couldn't save just now. Try again." };
  }
}
