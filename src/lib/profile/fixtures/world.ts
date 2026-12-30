/**
 * Test-only: two made-up accounts and their database in memory, so one car can be followed from the collector's request to
 * the board, the printed report and the phone. Each function does what the SQL of the same name does
 * (supabase/migrations/20261206, 20261213_push, 20261226, 20261228*); nothing reaches a network, a phone or a real table.
 * NHTSA answers only for the VINs a test names (`decodes`), the phone is a list (`phone`), and the clock is the test's.
 */
import type { DecodedVin } from "@/lib/nhtsa/parse";
import type { Track } from "@/lib/searches/match";
import type { VinInfo } from "@/lib/searches/review";
import { collectorHash, type FoundRow } from "@/lib/searches/store";
import { vinCheckDigit } from "@/lib/vin";
import type { Standing } from "../alerts";
import { profileSearchInput } from "../policy";
import type { Schedule } from "../service";

type Args = Record<string, unknown>;
export type Row = FoundRow & { user_id: string };
export type Inbox = { id: number; user_id: string; kind: string; title: string; lines: string[]; url: string | null; message: string | null; due_at: string; created_at: string; sent_at: string | null };
type Outbox = { user_id: string; offer: string; state: string; kind: string; price: number; url: string | null; inbox_id: number | null; created_at: string; sending_at: string | null };
type Search = Record<string, unknown> & { id: number; user_id: string; active: boolean; name: string };
type Device = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; tz: string };

export const T0 = Date.parse("2026-12-27T18:00:00Z");
export const OWNER = "owner-1", OTHER = "owner-2";
export const KEY = { [OWNER]: `vvc_${"a".repeat(48)}`, [OTHER]: `vvc_${"b".repeat(48)}` } as Record<string, string>;
export const MARKER = 9;

const fresh = () => ({ found: [] as Row[], searches: [] as Search[], runs: [] as { user_id: string; ran_at: string; report: unknown }[], inbox: [] as Inbox[], outbox: [] as Outbox[], devices: [] as Device[], meta: {} as Record<string, Args>, login: OWNER as string | null, decodes: {} as Record<string, Partial<DecodedVin> | null>, token: 0, nextId: 1, phone: [] as { to: string; title: string; body: string }[], phoneDown: 0 as number, onSend: null as null | (() => void), calls: [] as string[], schedule: null as Schedule | null, standing: [] as Standing[] });
export const w = fresh();
const search = (id: number, user_id: string, o: Args = {}): Search => {
  const p = profileSearchInput("08540");
  return { id, user_id, name: p.name, make: p.make, model: p.model, hybrid: null, min_year: p.minYear, max_year: p.maxYear, max_price: null, max_miles: null, max_per_year: null, seller: "all", clean_title: true, zip: "08540", active: true, last_dealer_run: null, last_collector_run: null, market: null, created_at: "2026-12-01T00:00:00Z", ...o };
};
export function reset() {
  Object.assign(w, fresh());
  w.searches = [search(MARKER, OWNER)];
  w.devices = [{ id: "d1", user_id: OWNER, endpoint: "https://fcm.googleapis.com/fcm/send/one", p256dh: "p", auth: "a", tz: "America/New_York" }];
}
/** The second account, with its own nationwide search and phone. */
export function secondOwner() {
  w.searches.push(search(19, OTHER));
  w.devices.push({ id: "d2", user_id: OTHER, endpoint: "https://fcm.googleapis.com/fcm/send/two", p256dh: "p", auth: "a", tz: "America/New_York" });
}
export const addSearch = (id: number, o: Args) => w.searches.push(search(id, OWNER, o));

const now = () => new Date().toISOString();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const ok = (data: unknown) => ({ data: copy(data), error: null, count: null });
const none = { data: null, error: { code: "PGRST202", message: "not here" }, count: null };

function add(owner: string, searchId: number, rows: { url: string; source: string; car: FoundRow["car"]; price: number; vin: string | null }[]): number {
  if (!w.searches.some((s) => s.id === searchId && s.user_id === owner)) return -1;
  let added = 0;
  for (const r of copy(rows)) {
    const was = w.found.find((f) => f.search_id === searchId && f.url === r.url);
    if (!was) {
      w.found.push({ id: w.nextId++, user_id: owner, search_id: searchId, url: r.url, source: r.source, car: r.car, price: r.price, vin: r.vin || null, prices: [{ p: r.price, at: now() }], first_seen: now(), last_seen: now(), track: null });
      added++;
    } else {
      if (was.price !== r.price) was.prices = [...was.prices, { p: r.price, at: now() }].slice(-40);
      Object.assign(was, { car: r.car, price: r.price, last_seen: now(), vin: r.vin || was.vin });
    }
  }
  return added;
}

type Item = { offer: string; state: string; kind: string; price: number; url: string | null; title: string; lines: string[]; message: string | null; due_at: string; quiet?: boolean };
function outboxAdd(owner: string, items: Item[]): number {
  let n = 0;
  for (const i of items.slice(0, 40)) {
    const had = w.outbox.find((o) => o.user_id === owner && o.offer === i.offer && o.state === i.state);
    if (had) {
      if (i.quiet || had.sending_at || w.inbox.some((x) => x.id === had.inbox_id && !x.sent_at)) continue;
      Object.assign(had, { created_at: now(), inbox_id: null });
    } else w.outbox.push({ user_id: owner, offer: i.offer, state: i.state, kind: i.kind, price: i.price, url: i.url, inbox_id: null, created_at: now(), sending_at: i.quiet ? now() : null });
    if (i.quiet) continue;
    const id = w.nextId++;
    const due = Math.max(Date.now(), Math.min(Date.parse(i.due_at), Date.now() + 2 * 86_400_000));
    w.inbox.push({ id, user_id: owner, kind: "urgent", title: i.title, lines: copy(i.lines), url: i.url, message: i.message, due_at: new Date(due).toISOString(), created_at: now(), sent_at: null });
    w.outbox.find((o) => o.user_id === owner && o.offer === i.offer && o.state === i.state)!.inbox_id = id;
    n++;
  }
  return n;
}

function rpc(fn: string, a: Args) {
  w.calls.push(fn);
  const owner = Object.keys(KEY).find((k) => collectorHash(KEY[k]) === a.p_key_hash);
  if (!owner) return fn === "collector_searches" ? ok([]) : ok(null);
  const mine = w.searches.filter((s) => s.user_id === owner);
  const rows = (id: unknown) => w.found.filter((f) => f.user_id === owner && f.search_id === id && f.last_seen >= ago(21));
  const stale = a.p_token !== undefined && a.p_token !== w.token;
  switch (fn) {
    case "collector_searches": return ok(mine.filter((s) => s.active));
    case "collector_found": return ok([...rows(a.p_search)].sort((x, y) => x.price - y.price).slice(0, 500));
    case "collector_found_page": return ok(rows(a.p_search).filter((r) => r.id > Number(a.p_after)).sort((x, y) => x.id - y.id).slice(0, 1_000));
    case "collector_found_urls": return ok(w.found.filter((f) => f.user_id === owner && f.search_id === a.p_search && (a.p_urls as string[]).includes(f.url)));
    case "collector_found_twins": {
      const shown = w.found.filter((f) => f.user_id === owner && f.vin && f.last_seen >= ago(21) && mine.some((s) => s.active && s.id === f.search_id));
      return ok(w.found.filter((f) => f.user_id === owner && f.vin && shown.some((x) => x.vin === f.vin) && !shown.includes(f)));
    }
    case "collector_add": return ok(add(owner, a.p_search as number, a.p_rows as never));
    case "profile_add": return ok(stale ? -2 : add(owner, a.p_search as number, a.p_rows as never));
    case "collector_add_run": w.runs.push({ user_id: owner, ran_at: now(), report: copy(a.p_report) }); return ok(1);
    case "profile_add_run": if (stale) return ok(false); w.runs.push({ user_id: owner, ran_at: now(), report: copy(a.p_report) }); return ok(true);
    case "collector_rules": return ok({ known: true, rules: w.meta[owner]?.vv_rules ?? null, patient: w.meta[owner]?.vv_patient ?? null });
    case "collector_push_devices": return ok(w.devices.filter((d) => d.user_id === owner));
    case "collector_push_due": return ok(w.inbox.filter((i) => i.user_id === owner && !i.sent_at && i.due_at <= now()).slice(0, 60));
    case "collector_push_unread": return ok(0);
    case "collector_push_done": for (const i of w.inbox) if (i.user_id === owner && (a.p_sent as number[]).includes(i.id) && !i.sent_at) i.sent_at = now(); return ok(null);
    case "collector_push_add": return ok(0);
    case "collector_outbox_add": return ok(outboxAdd(owner, a.p_items as Item[]));
    case "collector_outbox_mark":
      for (const o of w.outbox) if (o.user_id === owner && (a.p_ids as number[]).includes(o.inbox_id ?? -1)) {
        if (a.p_sending) o.sending_at ??= now();
        else if (w.inbox.some((i) => i.id === o.inbox_id && !i.sent_at)) o.sending_at = null;
      }
      return ok(true);
    case "collector_outbox_told": return ok(w.outbox.filter((o) => o.user_id === owner && o.sending_at).sort((x, y) => (x.sending_at! < y.sending_at! ? 1 : -1)).map((o) => ({ offer: o.offer, state: o.state, kind: o.kind, price: o.price, url: o.url, told_at: o.sending_at })));
    case "collector_add_market": return ok(0);
    default: return none;
  }
}

/** The logged-in side: a table read under row-level security, with the few filters the site uses. */
function table(name: string) {
  const all: Record<string, (Args & { user_id: string })[]> = { found_listings: w.found as never, saved_searches: w.searches, collector_runs: w.runs as never, push_inbox: w.inbox as never };
  if (!all[name]) { const q: Args = {}; for (const k of ["select", "eq", "in", "gte", "gt", "lt", "order", "limit", "or", "ilike", "neq", "is", "range", "not"]) q[k] = () => q; q.then = (f: (x: unknown) => unknown) => Promise.resolve({ data: null, error: { code: "42P01", message: "does not exist" } }).then(f); return q; }
  let rows = all[name].filter((r) => r.user_id === w.login);
  let cols = "*";
  const q: Args = {};
  const by = (f: (r: Args) => boolean) => { rows = rows.filter(f); return q; };
  Object.assign(q, {
    select: (c: string) => { cols = c; return q; },
    eq: (k: string, v: unknown) => by((r) => r[k] === v), in: (k: string, v: unknown[]) => by((r) => v.includes(r[k])),
    ilike: (k: string, v: string) => by((r) => String(r[k]).toLowerCase() === v.toLowerCase()),
    gte: (k: string, v: string) => by((r) => r[k]! >= v), gt: (k: string, v: number) => by((r) => Number(r[k]) > v), lt: (k: string, v: number) => by((r) => Number(r[k]) < v),
    or: () => by((r) => (r.report as { kind?: string }).kind !== "work"),
    order: (k: string, o?: { ascending?: boolean }) => { rows = [...rows].sort((a, b) => (a[k]! < b[k]! ? -1 : a[k]! > b[k]! ? 1 : 0) * (o?.ascending === false ? -1 : 1)); return q; },
    limit: (n: number) => { rows = rows.slice(0, n); return q; },
    then: (f: (x: unknown) => unknown) => {
      const pick = (r: Args) => (cols === "*" ? r : Object.fromEntries(cols.split(",").map((c) => c.trim()).map((c) => { const [as, from] = c.includes(":") ? c.split(":") : [c, c]; const [k, inner] = from.split("->"); return [as, inner ? (r[k] as Args)?.[inner] ?? null : r[k]]; })));
      return Promise.resolve({ data: copy(rows.map(pick)), error: null, count: null }).then(f);
    },
  });
  return q;
}
export const client = async () => ({
  rpc: async (fn: string, a: Args) => rpc(fn, a), from: table,
  auth: { getUser: async () => ({ data: { user: w.login ? { id: w.login, user_metadata: w.meta[w.login] ?? {} } : null }, error: null }), getClaims: async () => ({ data: w.login ? { claims: { sub: w.login, aal: "aal2" } } : null, error: null }) },
});
export async function send(to: { endpoint: string }, body: string) {
  w.onSend?.();
  if (w.phoneDown > 0) { w.phoneDown--; throw Object.assign(new Error("push"), { statusCode: 500 }); }
  const p = JSON.parse(body) as { title: string; body: string };
  w.phone.push({ to: w.devices.find((d) => d.endpoint === to.endpoint)!.user_id, title: p.title, body: p.body });
}
export const vinInfo = async (vins: string[]): Promise<Record<string, VinInfo>> => Object.fromEntries(vins.map((v) => {
  const d = w.decodes[v.toUpperCase()];
  if (!d) return [v, { valid: true, status: "no-answer" }];
  const decoded = { vin: v, trim: null, driveType: "FWD", curbWeightLb: 3_000, electrification: null, fuel: "Gasoline", errorCode: "0", errorText: "", clean: true, doors: 4, body: "Sedan/Saloon", ...d } as DecodedVin;
  return [v, { valid: true, status: "decoded", year: decoded.year, make: decoded.make, model: decoded.model, decoded }];
}));

export async function decodeVin(vin: string): Promise<DecodedVin> {
  const d = (await vinInfo([vin]))[vin].decoded;
  if (!d) throw new Error("NHTSA didn't answer");
  return d;
}

/** A VIN with the right check digit, made up from a pattern: never one of the owner's cars. */
export const vinOf = (pattern: string, serial: number) => { const v = `${pattern}${String(serial).padStart(17 - pattern.length, "0")}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
export const track = (user: string, url: string, t: Partial<Track>) => { for (const r of w.found) if (r.user_id === user && r.url === url) r.track = { status: null, quote: null, note: "", at: now(), ...r.track, ...t }; };
