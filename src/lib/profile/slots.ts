/**
 * The nationwide search's slots: 0, 6, 12 and 18 UTC (the policy's hours), so a clock change in New York never moves,
 * doubles or skips one. A slot has one coordinator at a time, his PC or a cloud machine: the claim, its lease and its
 * token live in the database (supabase/migrations/20261228_slots.sql), and this is what the server asks it. Until that
 * SQL has been run nothing is claimed: the PC works alone, as before, and the cloud does nothing.
 */
import { NATIONWIDE_SEDAN } from "./policy";

export type Worker = "pc" | "cloud";
export const PROFILE = NATIONWIDE_SEDAN.profile;
/** How long a claim holds without being renewed. The PC renews after every page, so a crash frees the slot in this long. */
export const LEASE_SECONDS = 900;

const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-12-28T06Z": the name both machines work out for themselves from the same clock. */
export const slotId = (at: Date) => `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}T${pad(at.getUTCHours())}Z`;
export function slotTime(id: string): Date | null {
  const m = /^(\d{4}-\d\d-\d\d)T(\d\d)Z$/.exec(id);
  const t = m ? new Date(`${m[1]}T${m[2]}:00:00Z`) : null;
  return t && !Number.isNaN(t.getTime()) && slotId(t) === id && NATIONWIDE_SEDAN.scheduleHoursUTC.includes(t.getUTCHours()) ? t : null;
}
/** The slot that's on now: the last of the policy's hours that has struck. */
export function slotNow(now: Date): Date {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const all = [-1, 0].flatMap((d) => NATIONWIDE_SEDAN.scheduleHoursUTC.map((h) => day + d * 86_400_000 + h * 3_600_000)).sort((a, b) => a - b);
  return new Date(all.filter((t) => t <= now.getTime()).at(-1)!);
}
export function nextSlot(now: Date): Date {
  const at = slotNow(now).getTime();
  const later = [0, 1, 2].flatMap((d) => NATIONWIDE_SEDAN.scheduleHoursUTC.map((h) => Math.floor(at / 86_400_000) * 86_400_000 + d * 86_400_000 + h * 3_600_000)).filter((t) => t > at);
  return new Date(Math.min(...later));
}
/** Slots that came and went between two times with nothing said about them (the PC was off): never run late, only counted. */
export function slotsBetween(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let t = nextSlot(from); t.getTime() < slotNow(to).getTime() && out.length < 400; t = nextSlot(t)) out.push(t);
  return out;
}

export type SlotRow = { slot: string; worker: Worker; state: "running" | "partial" | "done"; finished_at: string | null; lease_until: string; watermark: Record<string, unknown> };
export type Claimed =
  | { ok: true; slot: string; token: number; watermark: Record<string, unknown>; last: { slot: string; worker: Worker; state: string; watermark: Record<string, unknown> } | null }
  | { ok: false; slot: string; why: "not-set-up" | "unreachable" | "busy" | "done" | "partial" | "newer" | "key" | "bad"; note: string };

const NOTE: Record<Exclude<Claimed, { ok: true }>["why"], string> = {
  "not-set-up": "The shared slots aren't set up (run supabase/migrations/20261228_slots.sql once): this PC works alone, and the cloud run does nothing.",
  unreachable: "The slots couldn't be read just now.",
  busy: "Another machine is working on this slot.",
  done: "This slot's list has already been worked through.",
  partial: "The cloud part of this slot is already done.",
  newer: "A later slot has already started.",
  key: "Unknown collector key.",
  bad: "The slot wasn't understood.",
};
type Err = { code?: string; message?: string } | null;
export type Db = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: Err }> };
/** The function isn't in the database yet (PostgREST's and Postgres' own codes): not an outage. */
export const notSetUp = (e: Err) => e?.code === "PGRST202" || e?.code === "42883";
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** A watermark as sent: a plain object of a few thousand characters, or nothing. */
export const cleanMark = (v: unknown): Record<string, unknown> => (JSON.stringify(obj(v)).length <= 15_000 ? obj(v) : {});
export const cleanToken = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);

/** Claims the slot that's on by the server's clock, never the sender's (a PC's clock can be wrong). */
export async function claimSlot(db: Db, hash: string, worker: Worker, token: number | null, now = new Date()): Promise<Claimed> {
  const at = slotNow(now), slot = slotId(at);
  const no = (why: Exclude<Claimed, { ok: true }>["why"]): Claimed => ({ ok: false, slot, why, note: NOTE[why] });
  const r = await db.rpc("profile_slot_claim", { p_key_hash: hash, p_profile: PROFILE, p_slot: at.toISOString(), p_worker: worker, p_lease: LEASE_SECONDS, p_token: token });
  if (r.error) return no(notSetUp(r.error) ? "not-set-up" : "unreachable");
  const d = obj(r.data);
  if (d.ok !== true) return no(typeof d.why === "string" && d.why in NOTE ? (d.why as keyof typeof NOTE) : "unreachable");
  const got = cleanToken(d.token);
  if (!got) return no("unreachable");
  const last = obj(d.last);
  return { ok: true, slot, token: got, watermark: obj(d.watermark), last: typeof last.slot === "string" ? { slot: slotId(new Date(last.slot)), worker: last.worker === "cloud" ? "cloud" : "pc", state: String(last.state), watermark: obj(last.watermark) } : null };
}
/** true: still this machine's. false: a newer claim exists, so stop. null: couldn't ask (carry on; every write checks the token itself). */
export async function renewSlot(db: Db, hash: string, token: number, mark: Record<string, unknown> | null): Promise<boolean | null> {
  const r = await db.rpc("profile_slot_renew", { p_key_hash: hash, p_profile: PROFILE, p_token: token, p_lease: LEASE_SECONDS, p_watermark: mark });
  return r.error ? null : r.data === true;
}
export async function finishSlot(db: Db, hash: string, token: number, done: boolean, mark: Record<string, unknown>): Promise<boolean | null> {
  const r = await db.rpc("profile_slot_finish", { p_key_hash: hash, p_profile: PROFILE, p_token: token, p_done: done, p_watermark: mark });
  return r.error ? null : r.data === true;
}
/** The last slots, newest first; null when they can't be read, with whether that's because they aren't set up. */
export async function listSlots(db: Db, hash: string): Promise<{ rows: SlotRow[] | null; setUp: boolean }> {
  const r = await db.rpc("profile_slot_list", { p_key_hash: hash, p_profile: PROFILE });
  if (r.error || !Array.isArray(r.data)) return { rows: null, setUp: !notSetUp(r.error) };
  return { rows: r.data as SlotRow[], setUp: true };
}
