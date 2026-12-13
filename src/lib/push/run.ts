import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { noteMessages, type PhoneNotes } from "@/lib/searches/phone";
import type { RunView } from "@/lib/searches/run-view";
import { toInbox } from "./policy";
import { flushDue, pushConfigured, type Device } from "./send";

export const rpcOf = (db: SupabaseClient) => (fn: string, args: Record<string, unknown>) => db.rpc(fn, args);

/**
 * A collector run's notes for the owner's phone: kept in the inbox (each with when it's due and the seller message),
 * then what's due now is sent. Null when he hasn't turned notifications on (no device, or the push table isn't set
 * up yet): the collector then sends its ntfy note as before.
 */
export async function pushRun(db: SupabaseClient, keyHash: string, phone: PhoneNotes, view: RunView): Promise<{ devices: number; added: number; sent: number } | null> {
  if (!pushConfigured()) return null;
  const rpc = rpcOf(db);
  try {
    const { data, error } = await rpc("collector_push_devices", { p_key_hash: keyHash });
    const devices = (data as Device[] | null) ?? [];
    if (error || !devices.length) return null;
    const items = toInbox({ ...phone, messages: noteMessages(phone, view) }, new Date(), devices[0].tz);
    const added = items.length ? (((await rpc("collector_push_add", { p_key_hash: keyHash, p_items: items })).data as number | null) ?? 0) : 0;
    const f = await flushDue(rpc, keyHash, devices);
    return { devices: devices.length, added, sent: f.sent };
  } catch {
    return null;
  }
}
