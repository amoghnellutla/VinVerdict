import "server-only";

import { createSupabase } from "@/lib/supabase/server";
import type { InboxKind } from "./policy";

/**
 * The owner's own push devices and inbox (supabase/migrations/20261213_push.sql), read and changed through his login:
 * row-level security keeps every query to his rows, after the two-step login. A missing table (the SQL not run yet)
 * comes back as "not-set-up", so the pages say what to do instead of failing.
 */

export type DeviceRow = { id: string; label: string; created_at: string; last_ok: string | null; fails: number };
export type InboxRow = {
  id: number;
  kind: InboxKind;
  title: string;
  lines: string[];
  url: string | null;
  message: string | null;
  created_at: string;
  due_at: string;
  sent_at: string | null;
  read_at: string | null;
  /** The full answer to a listing he shared (a DeepResult, checked with cleanDeep before it's shown). */
  detail?: unknown;
};
export type Got<T> = { ok: true; value: T } | { ok: false; error: "not-set-up" | "failed" };

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache|could not find the table/i.test(e.message ?? ""));
const fail = <T>(e: { code?: string; message?: string } | null): Got<T> => ({ ok: false, error: missing(e) ? "not-set-up" : "failed" });
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((l): l is string => typeof l === "string") : []);

export const MAX_DEVICES = 10;

export async function listDevices(): Promise<Got<DeviceRow[]>> {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("push_devices").select("id, label, created_at, last_ok, fails").order("created_at", { ascending: false }).limit(MAX_DEVICES);
    return error ? fail(error) : { ok: true, value: (data ?? []) as DeviceRow[] };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** Saves this browser's subscription (a known address gets its new keys). Null when he already has 10 others. */
export async function saveDevice(d: { endpoint: string; p256dh: string; auth: string; label: string; tz: string }): Promise<Got<string> | null> {
  try {
    const db = await createSupabase();
    const mine = await db.from("push_devices").select("id, endpoint").limit(MAX_DEVICES + 1);
    if (mine.error) return fail(mine.error);
    const known = (mine.data ?? []).find((r) => r.endpoint === d.endpoint);
    if (!known && (mine.data ?? []).length >= MAX_DEVICES) return null;
    const r = known
      ? await db.from("push_devices").update({ p256dh: d.p256dh, auth: d.auth, label: d.label, tz: d.tz, fails: 0 }).eq("id", known.id).select("id").single()
      : await db.from("push_devices").insert(d).select("id").single();
    return r.error ? fail(r.error) : { ok: true, value: (r.data as { id: string }).id };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** The keys of one of his devices, to send it a test. */
export async function deviceKeys(id: string): Promise<{ id: string; endpoint: string; p256dh: string; auth: string } | null> {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("push_devices").select("id, endpoint, p256dh, auth").eq("id", id).maybeSingle();
    return error || !data ? null : data;
  } catch {
    return null;
  }
}

export async function removeDevice(where: { id: string } | { endpoint: string }): Promise<boolean> {
  try {
    const db = await createSupabase();
    const q = db.from("push_devices").delete();
    const { error } = "id" in where ? await q.eq("id", where.id) : await q.eq("endpoint", where.endpoint);
    return !error;
  } catch {
    return false;
  }
}

export async function markDeviceOk(id: string): Promise<void> {
  try {
    const db = await createSupabase();
    await db.from("push_devices").update({ last_ok: new Date().toISOString(), fails: 0 }).eq("id", id);
  } catch {
    // Only the "last worked" date; the test's answer is what matters.
  }
}

/** His notes, newest first (the inbox keeps 300). */
export async function listInbox(limit = 120): Promise<Got<InboxRow[]>> {
  try {
    const db = await createSupabase();
    const read = (withDetail: boolean) =>
      db
        .from("push_inbox")
        .select(withDetail ? "id, kind, title, lines, url, message, created_at, due_at, sent_at, read_at, detail" : "id, kind, title, lines, url, message, created_at, due_at, sent_at, read_at")
        .order("created_at", { ascending: false })
        .limit(limit)
        .returns<Record<string, unknown>[]>();
    let { data, error } = await read(true);
    // Before supabase/migrations/20261215_share.sql there's no detail column: the inbox still shows.
    if (error && (error.code === "42703" || /column .*detail/i.test(error.message ?? ""))) ({ data, error } = await read(false));
    if (error) return fail(error);
    return { ok: true, value: (data ?? []).map((r) => ({ ...r, lines: strings(r.lines) }) as InboxRow) };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** Whether the record of what the nationwide search told him is there (supabase/migrations/20261228b_outbox.sql). */
export async function outboxReady(): Promise<Got<null>> {
  try {
    const db = await createSupabase();
    const { error } = await db.from("push_outbox").select("offer").limit(1);
    return error ? fail(error) : { ok: true, value: null };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** Marks notes read (only read_at can change: the table's grants). Ids that aren't his are ignored by RLS. */
export async function markRead(ids: number[]): Promise<boolean> {
  if (!ids.length) return true;
  try {
    const db = await createSupabase();
    const { error } = await db.from("push_inbox").update({ read_at: new Date().toISOString() }).in("id", ids).is("read_at", null);
    return !error;
  } catch {
    return false;
  }
}
