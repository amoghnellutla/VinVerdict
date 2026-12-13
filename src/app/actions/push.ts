"use server";

import { headers } from "next/headers";
import { currentUser } from "@/lib/auth/session";
import { deviceLabel, parseSubscription } from "@/lib/push/endpoint";
import { validTz } from "@/lib/push/policy";
import { pushConfigured, sendTest } from "@/lib/push/send";
import { deviceKeys, listDevices, markDeviceOk, markRead, removeDevice, saveDevice, type DeviceRow } from "@/lib/push/store";
import { rateLimit } from "@/lib/rate-limit";

/**
 * Phone notifications (Settings → Phone notifications, and the inbox at /alerts). Every action checks the two-step
 * login first and validates what the browser sent; the database's row-level security keeps each to his own rows.
 */

const EXPIRED = "Your login has expired. Reload and log in again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type PushState =
  | { status: "off"; message: string }
  | { status: "not-set-up" }
  | { status: "ready"; devices: DeviceRow[] };

/** Whether notifications can work here, and his devices. */
export async function pushStateAction(): Promise<PushState | null> {
  if (!(await currentUser())) return null;
  if (!pushConfigured()) return { status: "off", message: "Notifications aren't set up on this server yet (the VAPID keys)." };
  const r = await listDevices();
  if (!r.ok) return r.error === "not-set-up" ? { status: "not-set-up" } : { status: "off", message: "Couldn't load your devices just now. Reload to try again." };
  return { status: "ready", devices: r.value };
}

export type PushResult = { ok: true; message: string; id?: string } | { ok: false; message: string };

/** Saves this browser's subscription, then sends it a first notification so he sees it work. */
export async function saveDeviceAction(raw: unknown, tz: unknown): Promise<PushResult> {
  const user = await currentUser();
  if (!user) return { ok: false, message: EXPIRED };
  if (!rateLimit(`push-save:${user.id}`, 10, 60 * 60_000)) return { ok: false, message: "Too many tries for now. Try again in an hour." };
  if (!pushConfigured()) return { ok: false, message: "Notifications aren't set up on this server yet." };
  const sub = parseSubscription(raw);
  if (!sub) return { ok: false, message: "This browser gave a push address VinVerdict doesn't accept." };
  const label = deviceLabel((await headers()).get("user-agent"));
  const saved = await saveDevice({ ...sub, label, tz: validTz(tz) });
  if (saved === null) return { ok: false, message: "You already have 10 devices. Remove one first." };
  if (!saved.ok) return { ok: false, message: saved.error === "not-set-up" ? "Run supabase/migrations/20261213_push.sql first." : "Couldn't save just now. Try again." };
  const sent = await sendTest({ id: saved.value, ...sub });
  if (sent === "ok") await markDeviceOk(saved.value);
  return sent === "ok"
    ? { ok: true, id: saved.value, message: `On. A first notification is on its way to this ${label}.` }
    : { ok: true, id: saved.value, message: "Saved, but the first notification didn't go through. Use “Send a test” to try again." };
}

export async function testDeviceAction(id: unknown): Promise<PushResult> {
  const user = await currentUser();
  if (!user) return { ok: false, message: EXPIRED };
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, message: "Unknown device." };
  if (!rateLimit(`push-test:${user.id}`, 6, 10 * 60_000)) return { ok: false, message: "That's enough tests for now. Try again in 10 minutes." };
  const d = await deviceKeys(id);
  if (!d) return { ok: false, message: "That device isn't on your list anymore." };
  const r = await sendTest(d);
  if (r === "ok") {
    await markDeviceOk(id);
    return { ok: true, message: "Sent. It should show on that device in a few seconds." };
  }
  if (r === "gone") {
    await removeDevice({ id });
    return { ok: false, message: "That device has turned notifications off or removed the app, so it's been taken off your list." };
  }
  return { ok: false, message: r === "off" ? "Notifications aren't set up on this server yet." : "The push service didn't take it. Try again in a minute." };
}

/** Removes a device by id (the list), or this browser's own address (turning it off here). */
export async function removeDeviceAction(where: unknown): Promise<PushResult> {
  if (!(await currentUser())) return { ok: false, message: EXPIRED };
  const w = where as { id?: unknown; endpoint?: unknown } | null;
  if (typeof w?.id === "string" && UUID.test(w.id)) return (await removeDevice({ id: w.id })) ? { ok: true, message: "Removed." } : { ok: false, message: "Couldn't remove it just now." };
  const sub = parseSubscription({ endpoint: w?.endpoint, keys: { p256dh: "x".repeat(40), auth: "x".repeat(16) } });
  if (sub) return (await removeDevice({ endpoint: sub.endpoint })) ? { ok: true, message: "Turned off on this device." } : { ok: false, message: "Couldn't turn it off just now." };
  return { ok: false, message: "Unknown device." };
}

/** Marks inbox notes read (opening them in /alerts). */
export async function markReadAction(ids: unknown): Promise<boolean> {
  if (!(await currentUser())) return false;
  if (!Array.isArray(ids)) return false;
  const clean = ids.filter((n): n is number => Number.isSafeInteger(n) && n > 0).slice(0, 300);
  return markRead(clean);
}
