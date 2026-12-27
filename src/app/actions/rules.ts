"use server";

import { currentUser } from "@/lib/auth/session";
import { NO_PREFS, parsePrefs, type PatientPrefs } from "@/lib/patient/prefs";
import { DEFAULT_RULES, parseRules, type BuyerRules } from "@/lib/rules/rules";
import { createSupabase } from "@/lib/supabase/server";

/**
 * The owner's rules (Settings → My rules), kept in his own account's settings (Supabase user metadata: no table, no
 * SQL to run). They're preferences, never used to decide who can do what. His mission until he changes them.
 */
const KEY = "vv_rules";
/** What he can add for a patient buy (lib/patient/prefs), kept the same way. */
const PATIENT = "vv_patient";

export async function myRulesAction(): Promise<{ rules: BuyerRules; saved: boolean; patient: PatientPrefs } | null> {
  if (!(await currentUser())) return null;
  try {
    const supabase = await createSupabase();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    const saved = parseRules((data.user.user_metadata ?? {})[KEY]);
    return { rules: saved ?? DEFAULT_RULES, saved: !!saved, patient: parsePrefs((data.user.user_metadata ?? {})[PATIENT]) ?? NO_PREFS };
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

export async function savePatientAction(raw: unknown): Promise<{ ok: true; patient: PatientPrefs } | { ok: false; message: string }> {
  if (!(await currentUser())) return { ok: false, message: "Your login has expired. Reload and log in again." };
  const patient = parsePrefs(raw);
  if (!patient) return { ok: false, message: "One of the amounts isn't valid: check that each low is under its high." };
  try {
    const supabase = await createSupabase();
    const { error } = await supabase.auth.updateUser({ data: { [PATIENT]: patient } });
    return error ? { ok: false, message: "Couldn't save just now. Try again." } : { ok: true, patient };
  } catch {
    return { ok: false, message: "Couldn't save just now. Try again." };
  }
}
