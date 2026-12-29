"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth/session";
import { DEFAULT_RULES, parseRules } from "@/lib/rules/rules";
import { listCollectorRuns } from "@/lib/searches/store";
import { createSupabase } from "@/lib/supabase/server";
import { guardOf } from "@/lib/profile/guard";

/**
 * The owner lets the nationwide search go on after a pause (lib/profile/guard): only the pause he was looking at, and
 * only while it's the one in force. It's kept beside his rules, in his own account's settings, where the collector's
 * route reads it too; the rules themselves don't change. The next audit pauses again if the mistake is still there.
 */
export async function goOnAction(id: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!(await currentUser())) return { ok: false, message: "Your login has expired. Reload and log in again." };
  if (typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id)) return { ok: false, message: "Reload the page and try again." };
  const sorry = { ok: false as const, message: "Couldn't save just now. Nothing was changed." };
  try {
    const runs = await listCollectorRuns(6);
    if (!runs.ok) return sorry;
    const now = guardOf(runs.value.map((r) => r.report), null);
    if (now?.id !== id) return { ok: false, message: "This isn't the current pause any more. Reload the page." };
    const supabase = await createSupabase();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return sorry;
    const rules = parseRules((data.user.user_metadata ?? {}).vv_rules) ?? DEFAULT_RULES;
    const saved = await supabase.auth.updateUser({ data: { vv_rules: { ...rules, guardOk: { id, at: new Date().toISOString() } } } });
    if (saved.error) return sorry;
    revalidatePath("/searches");
    return { ok: true };
  } catch {
    return sorry;
  }
}
