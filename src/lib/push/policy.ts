/**
 * When each phone note is delivered, and what the phone shows (Amogh 2026-12-12/13: urgent right away but never at
 * night, the rest in one 12 PM digest; Web Push to the installed app in place of ntfy). Pure: the clock and the
 * owner's time zone come in, so it's tested at any hour.
 *
 * - Urgent (a Strong candidate, a fully verified Great deal): now, or 7 AM when it's 11 PM to 7 AM on his phone. An
 *   iPhone web app can't send a silent notification, so night notes wait instead of waking him; a seller is asleep too.
 * - Digest (a closer look, a new car worth a look): the next 12 PM (today's if it's before noon), all of that day's
 *   cars in one notification.
 * - Every note is also kept in the app's inbox (/alerts), so one swiped away on the lock screen is never lost.
 */

import type { DigestItem, PhoneNote, PhoneNotes } from "@/lib/searches/phone";

/** "shared": the answer to a listing he shared from his phone (step 2c), sent at once, day or night: he asked. */
export type InboxKind = "urgent" | "digest" | "fresh" | "shared";

/** A note as the inbox keeps it (push_inbox), before it has an id. */
export type InboxItem = { kind: InboxKind; title: string; lines: string[]; url: string | null; message: string | null; car_key: string | null; due_at: string; detail?: Record<string, unknown> | null };

/** A note waiting in the inbox, as collector_push_due returns it. */
export type DueRow = { id: number; kind: InboxKind; title: string; lines: unknown; url: string | null; created_at: string };

/** What a phone is sent: its notification, and the page a tap opens. */
export type Payload = { title: string; body: string; url: string; tag: string; ids: number[]; urgent: boolean };

export const DEFAULT_TZ = "America/New_York";
export const QUIET_FROM = 23;
export const QUIET_UNTIL = 7;
export const DIGEST_HOUR = 12;
/** More urgent notes than this due at once (the 7 AM batch after a busy night) send the first ones and a summary. */
const URGENT_EACH = 3;
const DIGEST_LINES = 6;

/** A time zone name the runtime knows, else the default (a phone can report anything). */
export function validTz(tz: unknown): string {
  if (typeof tz !== "string" || !tz || tz.length > 60) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

type Parts = { y: number; m: number; d: number; h: number; min: number; s: number };

/** The wall clock in `tz` at instant `t`. */
export function localParts(t: Date, tz: string): Parts {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(t)) if (x.type !== "literal") p[x.type] = Number(x.value);
  return { y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute, s: p.second };
}

/** The instant when the wall clock in `tz` shows y-m-d hh:00 (daylight saving handled by measuring the offset). */
export function zoned(y: number, m: number, d: number, h: number, tz: string): Date {
  const wall = Date.UTC(y, m - 1, d, h);
  let t = wall;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(t), tz);
    const off = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - t;
    t = wall - off;
  }
  return new Date(t);
}

/** The next time the clock in `tz` shows `hour`:00 after `now` (today's, or tomorrow's if it has passed). */
export function nextAt(now: Date, tz: string, hour: number): Date {
  const p = localParts(now, tz);
  const today = zoned(p.y, p.m, p.d, hour, tz);
  if (today.getTime() > now.getTime()) return today;
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + 1));
  return zoned(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), hour, tz);
}

export function quietHours(now: Date, tz: string): boolean {
  const h = localParts(now, tz).h;
  return h >= QUIET_FROM || h < QUIET_UNTIL;
}

/** One listing's key for "each car once" (the address without its tracking bits). */
export function carKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`.slice(0, 300);
  } catch {
    return url.slice(0, 300);
  }
}

/** A run's phone notes as inbox items, each with when it's due. */
export function toInbox(notes: PhoneNotes & { messages?: Record<string, string> }, now: Date, tzIn: unknown, urgentKind: "urgent" | "fresh" = "urgent"): InboxItem[] {
  const tz = validTz(tzIn);
  const urgentAt = (quietHours(now, tz) ? nextAt(now, tz, QUIET_UNTIL) : now).toISOString();
  const digestAt = nextAt(now, tz, DIGEST_HOUR).toISOString();
  const msg = (url: string) => notes.messages?.[url]?.slice(0, 1500) ?? null;
  const https = (url: string) => (/^https:\/\//.test(url) ? url : null);
  return [
    // The fast lane's are "fresh": a car noted as just listed can still come again as a Strong candidate.
    ...notes.urgent.map((n: PhoneNote) => ({ kind: urgentKind, title: n.title.slice(0, 120), lines: n.lines.slice(0, 6).map((l) => l.slice(0, 160)), url: https(n.url), message: msg(n.url), car_key: carKey(n.url), due_at: urgentAt })),
    ...notes.digest.map((d: DigestItem) => ({ kind: "digest" as const, title: d.line.slice(0, 120), lines: [], url: https(d.url), message: msg(d.url), car_key: carKey(d.url), due_at: digestAt })),
  ];
}

/**
 * The due notes not to send any more: a car note (urgent, digest, fresh) whose car `why` says is no longer worth it.
 * A shared listing's answer is what he asked for: always sent.
 */
export function withdrawnIds(due: DueRow[], why: (url: string) => string | null | undefined): number[] {
  return [...withdrawnWhy(due, why).keys()];
}

/**
 * The same, with each note's reason. Also read on the inbox: a note withdrawn at send time is closed through
 * collector_push_done's "sent" list (the table has no withdrawn state), so the inbox checks again rather than show it as
 * delivered good news.
 */
export function withdrawnWhy(rows: Pick<DueRow, "id" | "kind" | "url">[], why: (url: string) => string | null | undefined): Map<number, string> {
  const out = new Map<number, string>();
  for (const r of rows) {
    const w = r.kind !== "shared" && r.url ? why(r.url) : null;
    if (w) out.set(r.id, w);
  }
  return out;
}

const linesOf = (x: unknown): string[] => (Array.isArray(x) ? x.filter((l): l is string => typeof l === "string") : []);

/**
 * The due notes as notifications: each urgent one on its own (a tap opens it in the inbox, with the listing, the full
 * check and the seller message), the digest as one ("Today's cars: 3 to look at"). A burst of urgent notes sends the
 * first few and one for the rest.
 */
export function bundle(rows: DueRow[]): Payload[] {
  const out: Payload[] = [];
  const urgent = rows.filter((r) => r.kind === "urgent" || r.kind === "fresh" || r.kind === "shared");
  for (const r of urgent.slice(0, URGENT_EACH)) {
    out.push({ title: r.title, body: linesOf(r.lines).join("\n") || "Tap to see it.", url: `/alerts#n${r.id}`, tag: `vv-${r.id}`, ids: [r.id], urgent: true });
  }
  const rest = urgent.slice(URGENT_EACH);
  if (rest.length) {
    out.push({ title: `And ${rest.length} more car${rest.length === 1 ? "" : "s"} for you`, body: rest.map((r) => r.title).slice(0, DIGEST_LINES).join("\n"), url: "/alerts", tag: `vv-more-${rest[0].id}`, ids: rest.map((r) => r.id), urgent: true });
  }
  const digest = rows.filter((r) => r.kind === "digest");
  if (digest.length) {
    const lines = digest.slice(0, DIGEST_LINES).map((r) => r.title);
    if (digest.length > DIGEST_LINES) lines.push(`and ${digest.length - DIGEST_LINES} more in VinVerdict`);
    out.push({ title: `Today's cars: ${digest.length} to look at`, body: lines.join("\n"), url: "/alerts", tag: `vv-digest-${digest[0].id}`, ids: digest.map((r) => r.id), urgent: false });
  }
  return out;
}
