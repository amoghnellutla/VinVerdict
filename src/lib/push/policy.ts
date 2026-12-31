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

/**
 * A note's key, for "once each": a recommendation by its car and price, so a car noted as "To check" can still be announced
 * when it qualifies, and a pick that got cheaper is news (independent review, 2026-12-26); any other note by its car.
 */
const noteKey = (url: string, title: string, lines: string[]) => (recommends(title) ? `deal:${notedPrice({ title, lines }) ?? ""}:${carKey(url)}`.slice(0, 300) : carKey(url));

/** A run's phone notes as inbox items, each with when it's due. `back`: cars told of again because they came back, by `carKey`, with when. */
export function toInbox(notes: PhoneNotes & { messages?: Record<string, string> }, now: Date, tzIn: unknown, urgentKind: "urgent" | "fresh" = "urgent", back: Map<string, { at: string; line: string }> = new Map()): InboxItem[] {
  // A car that came back (lib/searches/recover) at the price of its withdrawn note: that note's key would swallow this one.
  const keyOf = (url: string, title: string, lines: string[]) => { const at = recommends(title) ? back.get(carKey(url))?.at : undefined; return at ? `back:${at}:${noteKey(url, title, lines)}`.slice(0, 300) : noteKey(url, title, lines); };
  // What held it, and what still isn't known.
  const held = (url: string, title: string) => { const b = recommends(title) ? back.get(carKey(url)) : undefined; return b ? [b.line.slice(0, 160)] : []; };
  const tz = validTz(tzIn);
  const urgentAt = (quietHours(now, tz) ? nextAt(now, tz, QUIET_UNTIL) : now).toISOString();
  const digestAt = nextAt(now, tz, DIGEST_HOUR).toISOString();
  const msg = (url: string) => notes.messages?.[url]?.slice(0, 1500) ?? null;
  const https = (url: string) => (/^https:\/\//.test(url) ? url : null);
  return [
    // The fast lane's are "fresh": a car noted as just listed can still come again as a Strong candidate.
    ...notes.urgent.map((n: PhoneNote) => ({ kind: urgentKind, title: n.title.slice(0, 120), lines: [...held(n.url, n.title), ...n.lines].slice(0, 6).map((l) => l.slice(0, 160)), url: https(n.url), message: msg(n.url), car_key: keyOf(n.url, n.title, n.lines), due_at: urgentAt })),
    ...notes.digest.map((d: DigestItem) => ({ kind: "digest" as const, title: d.line.slice(0, 120), lines: held(d.url, d.line), url: https(d.url), message: msg(d.url), car_key: keyOf(d.url, d.line, []), due_at: digestAt })),
  ];
}

/**
 * The due notes not to send any more: a car note (urgent, digest, fresh) whose car `why` says is no longer worth it.
 * A shared listing's answer is what he asked for: always sent.
 */
export function withdrawnIds(due: DueRow[], why: (url: string) => string | null | undefined, notBacked?: (url: string, title: string) => string | null | undefined): number[] {
  return [...withdrawnWhy(due, why, notBacked).keys()];
}

/** How long a recommendation waits for something that settles by itself before it's closed unsent, in hours since it was written. */
export const HOLD_HOURS = 48;

/**
 * The due notes, sorted right before sending: `close` never goes out (its car is no longer worth it), `hold` waits for the
 * next delivery, the rest go. A recommendation goes only while the board names its car now (lib/searches/run-view
 * `backing`); one that lacks only something that settles by itself, or a read that failed, waits, at most HOLD_HOURS.
 */
export function sortDue(due: DueRow[], why: (url: string) => string | null | undefined, backing: (url: string, title: string) => { wait: boolean } | null | undefined, now: Date): { close: number[]; hold: number[] } {
  const out = { close: [] as number[], hold: [] as number[] };
  for (const r of due) {
    if (r.kind === "shared" || !r.url) continue;
    if (why(r.url)) out.close.push(r.id);
    // A deep check's own note too: up to 40 cars a day are checked, and only the ones the board backs are worth his phone.
    else if (recommends(r.title) || reportsDeep(r.title)) {
      const not = backing(r.url, r.title);
      if (!not) continue;
      const age = now.getTime() - Date.parse(r.created_at);
      (not.wait && age < HOLD_HOURS * 3_600_000 ? out.hold : out.close).push(r.id);
    }
  }
  return out;
}

/**
 * Whether a note recommends its car ("Great deal", "Worth a look", a "Buy it" or "Buy only if" deep check), not one that says what's
 * missing ("To check: ..."). A recommendation goes out only while the board's own decision still backs it
 * (lib/searches/run-view `notBacked`), whenever it was queued and whatever rule queued it.
 */
export const recommends = (title: string) => /^(?:Strong candidate|Great deal|Good deal|Just listed|Worth a look|Closer look):/.test(title) || (reportsDeep(title) && GOOD_CALL.test(title));

/** A deep check's call that speaks for buying, as `reportNote` ends its title (buyer-report/report CALL_TEXT; a test keeps the two together). */
const GOOD_CALL = /: Buy (?:it$|only if\b.*$)/;

/**
 * A note's title once its word no longer stands (withdrawn, or its car isn't on Best so far): the car, its price and its
 * miles. A good call, a fair range, "clean title (seller says)" and what was still missing that day are left out.
 */
export const carOnly = (title: string) => title.replace(GOOD_CALL, "").replace(/^(.*?\$\d[\d,]*\d)(?: \([^)]*\))?(, [\d.,]+k? mi)?(?:, .*)?$/, "$1$2");

/** A note that reports a deep check: it needs its car to pass everything else, not a second, complete deep check. */
export const reportsDeep = (title: string) => /^Deep check: /.test(title);

/**
 * The same, with each note's reason. Also read on the inbox: a note withdrawn at send time is closed through
 * collector_push_done's "sent" list (the table has no withdrawn state), so the inbox checks again rather than show it as
 * delivered good news.
 */
export function withdrawnWhy(rows: Pick<DueRow, "id" | "kind" | "url" | "title">[], why: (url: string) => string | null | undefined, notBacked?: (url: string, title: string) => string | null | undefined): Map<number, string> {
  const out = new Map<number, string>();
  for (const r of rows) {
    const w = r.kind !== "shared" && r.url ? why(r.url) ?? (recommends(r.title) ? notBacked?.(r.url, r.title) : null) : null;
    if (w) out.set(r.id, w);
  }
  return out;
}

const linesOf = (x: unknown): string[] => (Array.isArray(x) ? x.filter((l): l is string => typeof l === "string") : []);

/**
 * The asking price a queued note told him (its title, then its lines: "Price: $14,800", "…, $13,300 (fair $12.1k–13.9k)",
 * "$9,995 · 192,910 mi"), or null. The inbox keeps no other copy of it, so the send-time recheck reads it from the note
 * itself to tell when the car's price has gone up since (R13: a note never goes out at a price that's no longer true).
 */
export function notedPrice(row: { title: string; lines: unknown }): number | null {
  for (const s of [row.title, ...linesOf(row.lines)]) {
    const m = /\$(\d{1,3}(?:,\d{3})+|\d{4,6})(?![\d.,]*k)/.exec(s);
    if (m) return Number(m[1].replace(/,/g, ""));
  }
  return null;
}

/** Each queued car note's told price, by its listing address (for `withdrawn`'s price check). */
export function notedPrices(rows: { title: string; lines: unknown; url: string | null }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const p = r.url ? notedPrice(r) : null;
    if (r.url && p != null) out.set(r.url, Math.min(p, out.get(r.url) ?? Infinity));
  }
  return out;
}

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
