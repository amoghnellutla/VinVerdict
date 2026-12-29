import "server-only";

import webpush from "web-push";
import { pushHostAllowed } from "./endpoint";
import { bundle, type DueRow, type Payload } from "./policy";

/**
 * Sends Web Push notifications with VinVerdict's own VAPID key pair (free: the push services charge nothing). The
 * private key is server-only (VAPID_PRIVATE_KEY); the public one is what a phone subscribes with.
 */

export type Device = { id: string; endpoint: string; p256dh: string; auth: string; tz?: string };
export type DeviceResults = { ok: string[]; gone: string[]; failed: string[] };

let ready: boolean | null = null;

export function pushConfigured(): boolean {
  if (ready !== null) return ready;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return (ready = false);
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://vinverdict.vercel.app", pub, priv);
    return (ready = true);
  } catch {
    return (ready = false);
  }
}

/** A Web Push topic from a note's tag: URL-safe characters only, at most 32 (the protocol's limit). */
export function topicOf(tag: string): string | undefined {
  const t = tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  return t || undefined;
}

/** The JSON the service worker (public/sw.js) reads; `badge` is the unread count shown on the app's icon. */
export function wire(p: Payload, badge?: number): string {
  return JSON.stringify({ title: p.title, body: p.body, url: p.url, tag: p.tag, ...(badge && badge > 0 ? { badge: Math.min(badge, 99) } : {}) });
}

/**
 * Each payload to each device. A device the push service says is gone (404/410: the app was removed or notifications
 * turned off) is reported so it's deleted; any other failure counts against it.
 */
export async function deliver(devices: Device[], payloads: Payload[], badge?: number): Promise<DeviceResults> {
  const res: DeviceResults = { ok: [], gone: [], failed: [] };
  if (!pushConfigured() || !payloads.length) return res;
  await Promise.all(
    devices.map(async (d) => {
      if (!pushHostAllowed(d.endpoint)) {
        res.gone.push(d.id);
        return;
      }
      let ok = 0;
      for (const p of payloads) {
        try {
          await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, wire(p, badge), {
            TTL: p.urgent ? 12 * 3600 : 24 * 3600,
            urgency: p.urgent ? "high" : "normal",
            // The push service keeps one undelivered message per topic: a retried send (the server crashed before
            // recording the first) replaces the waiting copy instead of queueing a second. public/sw.js shows each tag once.
            topic: topicOf(p.tag),
            timeout: 8000,
          });
          ok++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) {
            res.gone.push(d.id);
            return;
          }
        }
      }
      (ok ? res.ok : res.failed).push(d.id);
    }),
  );
  return res;
}

/** One test notification to one device (Settings → "Send a test"). */
export async function sendTest(d: Device): Promise<"ok" | "gone" | "failed" | "off"> {
  if (!pushConfigured()) return "off";
  const r = await deliver([d], [{ title: "VinVerdict is on this phone", body: "Strong candidates come right away (at 7 AM if found overnight); the rest at 12 PM.", url: "/alerts", tag: "vv-test", ids: [], urgent: true }]);
  return r.ok.length ? "ok" : r.gone.length ? "gone" : "failed";
}

/**
 * Notes whose telling is put on record right before they're handed over (lib/profile/alert-run), so a crash after that
 * still counts as told. One that can't be recorded waits; one no device took is taken off the record again.
 */
export type Claim = { ids: number[]; mark: (ids: number[], sending: boolean) => Promise<boolean> };
/** The due notes checked right before sending: the ids to close unsent, and (when given apart) the ones to keep for the next delivery. */
export type Withdraw = (due: DueRow[]) => Promise<number[] | { close: number[]; hold: number[]; claim?: Claim }>;

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

/**
 * Sends the key owner's due notes to their devices and records it (the collector's functions in
 * supabase/migrations/20261213_push.sql). A note counts as sent once any device took it; if none did, it waits for
 * the next try. Returns how many notifications went and to how many devices.
 */
export async function flushDue(rpc: Rpc, keyHash: string, known?: Device[], withdraw?: Withdraw): Promise<{ devices: number; sent: number; notes: number }> {
  if (!pushConfigured()) return { devices: 0, sent: 0, notes: 0 };
  const devices = known ?? (((await rpc("collector_push_devices", { p_key_hash: keyHash })).data as Device[] | null) ?? []);
  if (!devices.length) return { devices: 0, sent: 0, notes: 0 };
  const queued = ((await rpc("collector_push_due", { p_key_hash: keyHash })).data as DueRow[] | null) ?? [];
  // Checked again at send time (a record, a Pass or a new limit since it was queued): a withdrawn note is closed
  // without being sent, so it never goes out later either. If the check itself fails, the car notes wait for the
  // next try (never sent unchecked); answers about a shared listing still go.
  let gone: number[] = [];
  let held: number[] = [];
  let claim: Claim | undefined;
  if (withdraw) {
    try {
      const x = await withdraw(queued);
      [gone, held] = Array.isArray(x) ? [x, []] : [x.close, x.hold];
      if (!Array.isArray(x)) claim = x.claim;
    } catch {
      held = queued.filter((r) => r.kind !== "shared" && !!r.url).map((r) => r.id);
    }
  }
  let due = queued.filter((r) => !gone.includes(r.id) && !held.includes(r.id));
  const told = claim ? due.filter((r) => claim.ids.includes(r.id)).map((r) => r.id) : [];
  if (claim && told.length && !(await claim.mark(told, true).catch(() => false))) due = due.filter((r) => !told.includes(r.id));
  const payloads = bundle(due);
  if (!payloads.length) {
    if (gone.length) await rpc("collector_push_done", { p_key_hash: keyHash, p_sent: gone, p_ok: [], p_gone: [], p_failed: [] });
    return { devices: devices.length, sent: 0, notes: 0 };
  }
  // The icon's number: notes already sent and not opened, plus these.
  const before = (await rpc("collector_push_unread", { p_key_hash: keyHash })).data;
  const badge = (typeof before === "number" ? before : 0) + due.length;
  const r = await deliver(devices, payloads, badge);
  const sent = r.ok.length ? payloads.flatMap((p) => p.ids) : [];
  if (claim && told.length && !sent.length) await claim.mark(told, false).catch(() => false);
  await rpc("collector_push_done", { p_key_hash: keyHash, p_sent: [...sent, ...gone], p_ok: r.ok, p_gone: r.gone, p_failed: r.failed });
  return { devices: devices.length, sent: r.ok.length ? payloads.length : 0, notes: sent.length };
}
