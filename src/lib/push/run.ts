import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { noteMessages, type PhoneNotes } from "@/lib/searches/phone";
import type { RunView } from "@/lib/searches/run-view";
import { toInbox, validTz, type DueRow, type InboxItem } from "./policy";
import { flushDue, pushConfigured, type Device } from "./send";

export const rpcOf = (db: SupabaseClient) => (fn: string, args: Record<string, unknown>) => db.rpc(fn, args);

type Built = { notes: PhoneNotes; messages: Record<string, string>; kind?: "urgent" | "fresh" };

/**
 * Notes for the owner's phone: kept in his inbox (each with when it's due and the seller message), then what's due
 * now is sent. `build` gets his phone's time zone (a note can say "Posted 3:12 PM" in it). Null when he hasn't turned
 * notifications on (no device, or the push table isn't set up yet).
 */
export async function pushNotes(db: SupabaseClient, keyHash: string, build: (tz: string) => Built, withdraw?: (due: DueRow[]) => Promise<number[]>): Promise<{ devices: number; added: number; sent: number } | null> {
  if (!pushConfigured()) return null;
  const rpc = rpcOf(db);
  try {
    const { data, error } = await rpc("collector_push_devices", { p_key_hash: keyHash });
    const devices = (data as Device[] | null) ?? [];
    if (error || !devices.length) return null;
    const tz = validTz(devices[0].tz);
    const b = build(tz);
    const items = toInbox({ ...b.notes, messages: b.messages }, new Date(), tz, b.kind);
    const added = items.length ? (((await rpc("collector_push_add", { p_key_hash: keyHash, p_items: items })).data as number | null) ?? 0) : 0;
    const f = await flushDue(rpc, keyHash, devices, withdraw);
    return { devices: devices.length, added, sent: f.sent };
  } catch {
    return null;
  }
}

/**
 * Notes made whole by the caller (the answer to a shared listing): kept in the inbox even when no phone is set up
 * (the Alerts page shows them), and sent to his devices when there are any. Null when the inbox can't take them.
 */
export async function pushItems(db: SupabaseClient, keyHash: string, items: InboxItem[]): Promise<{ added: number; sent: number } | null> {
  const rpc = rpcOf(db);
  try {
    const { data, error } = await rpc("collector_push_add", { p_key_hash: keyHash, p_items: items });
    if (error) return null;
    const added = (data as number | null) ?? 0;
    if (!pushConfigured()) return { added, sent: 0 };
    const d = await rpc("collector_push_devices", { p_key_hash: keyHash });
    const devices = (d.data as Device[] | null) ?? [];
    if (d.error || !devices.length) return { added, sent: 0 };
    const f = await flushDue(rpc, keyHash, devices);
    return { added, sent: f.sent };
  } catch {
    return null;
  }
}

/** A collector run's notes (then the collector sends no ntfy note). */
export function pushRun(db: SupabaseClient, keyHash: string, phone: PhoneNotes, view: RunView, withdraw?: (due: DueRow[]) => Promise<number[]>) {
  return pushNotes(db, keyHash, () => ({ notes: phone, messages: noteMessages(phone, view) }), withdraw);
}
