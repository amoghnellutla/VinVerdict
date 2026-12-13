import "server-only";

import { createSupabase } from "@/lib/supabase/server";
import { readStatus, type PcAsk, type PcCommand, type PcStatus } from "./status";

/**
 * The owner's PC status and his requests to it (supabase/migrations/20261214_agent.sql), through his login: row-level
 * security keeps every query to his rows, after the two-step login.
 */

type Got<T> = { ok: true; value: T } | { ok: false; error: "not-set-up" | "failed" };
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache|could not find the table/i.test(e.message ?? ""));

const command = (r: { id: number; kind: string; arg: string | null; created_at: string; done_at: string | null; ok: boolean | null; result: string | null }): PcCommand => ({
  id: r.id, kind: r.kind, arg: r.arg, createdAt: r.created_at, doneAt: r.done_at, ok: r.ok, result: r.result,
});

export async function getPc(): Promise<Got<{ status: PcStatus | null; recent: PcCommand[] }>> {
  try {
    const db = await createSupabase();
    const [s, c] = await Promise.all([
      db.from("agent_status").select("seen_at, status").maybeSingle(),
      db.from("agent_commands").select("id, kind, arg, created_at, done_at, ok, result").order("created_at", { ascending: false }).limit(5),
    ]);
    if (s.error || c.error) return { ok: false, error: missing(s.error) || missing(c.error) ? "not-set-up" : "failed" };
    return { ok: true, value: { status: readStatus(s.data, new Date()), recent: (c.data ?? []).map(command) } };
  } catch {
    return { ok: false, error: "failed" };
  }
}

export async function askPc(ask: PcAsk): Promise<Got<number>> {
  try {
    const db = await createSupabase();
    const arg = ask.kind === "snooze" ? String(ask.minutes) : null;
    const { data, error } = await db.from("agent_commands").insert({ kind: ask.kind, arg }).select("id").single();
    if (error) return { ok: false, error: missing(error) ? "not-set-up" : "failed" };
    return { ok: true, value: (data as { id: number }).id };
  } catch {
    return { ok: false, error: "failed" };
  }
}

export async function getCommand(id: number): Promise<PcCommand | null> {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("agent_commands").select("id, kind, arg, created_at, done_at, ok, result").eq("id", id).maybeSingle();
    return error || !data ? null : command(data);
  } catch {
    return null;
  }
}
