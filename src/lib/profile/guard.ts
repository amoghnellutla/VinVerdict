/**
 * What stops the nationwide profile by itself (the owner's section 9): a wrong pick, the same note sent twice, two
 * workings-out of a cost that differ, a way to be charged, or another person's data. From then on the board shows
 * "Paused: ..." and recommends nothing, no good news goes to the phone, and bad news and corrections still count and go.
 *
 * Where the pause lives, so the next request, a new server and a new day all still have it, without any SQL: the PC keeps
 * it (tools/nightly_audit.py) and sends it with every request, and every run report the site stores carries it. The
 * newest stored report that says anything about the guard is what the board reads. With
 * supabase/migrations/20261228c_evidence.sql the collector's route reads it from there too, so a PC that lost its file
 * can't lift it.
 *
 * What lifts it, and nothing else: the owner, on the board, for exactly this pause (kept in his own account's settings);
 * or a whole audit that finds nothing new, run on another release than the one that tripped. An audit on the same
 * release never does: the same code would make the same mistake again. If the owner's "go on" can't be read, it stays
 * paused. Pure.
 */
import type { AuditFinding } from "./auditor";
import { digest } from "./evidence";
import type { BuyerPolicy } from "./policy";

export const TRIGGERS = ["false-best", "duplicate-send", "money-mismatch", "charge-path", "other-owner"] as const;
export type Trigger = (typeof TRIGGERS)[number];
/** `live`: it's still so (a car recommended now, a way to be charged), not only on record. */
export type Trip = { id: string; trigger: Trigger; text: string; live: boolean };
export type Guard = { id: string; at: string; release: string | null; trips: Trip[] };
export type Kept = { guard: Guard | null; /** Found before and settled by a lift: old picks and notes that the audit meets again every night. */ settled: string[] };

export const SAY: Record<Trigger, string> = {
  "false-best": "a car was recommended that shouldn't have been", "duplicate-send": "the same note was sent twice", "money-mismatch": "a cost worked out twice came out different", "charge-path": "a lookup could have cost money", "other-owner": "another account's data turned up",
};
export const trip = (trigger: Trigger, what: string, text: string, live: boolean): Trip => ({ id: digest(`${trigger}|${what}`).slice(0, 16), trigger, text: text.replace(/\s+/g, " ").trim().slice(0, 200), live });

/** What's checked on every audit, apart from the cars. */
export type Live = { /** Different accounts among the rows read with one key. */ owners: number; /** Every AI service in use is on the free list. */ freeAi: boolean; quota: { name: string; used: number; limit: number }[] | null; /** The profile's own search spent a paid dealer search. */ paidSearch: boolean };
export function liveTrips(l: Live): Trip[] {
  return [
    ...(l.owners > 1 ? [trip("other-owner", "rows", `Rows of ${l.owners} accounts came back for one key`, true)] : []),
    ...(!l.freeAi ? [trip("charge-path", "ai", "An AI service in use isn't on the free list", true)] : []),
    ...(l.paidSearch ? [trip("charge-path", "dealer", "The nationwide search ran a dealer search that costs quota", true)] : []),
    ...(l.quota ?? []).filter((q) => q.used >= q.limit).map((q) => trip("charge-path", `quota ${q.name}`, `${q.name}: ${q.used} of ${q.limit} free lookups are used`, true)),
  ];
}
/** The audit's findings that stop the profile. `best`: the cars recommended now. */
export function tripsOf(findings: AuditFinding[], best: ReadonlySet<string>): Trip[] {
  return findings.flatMap((f): Trip[] => (f.kind === "false-best" || f.kind === "duplicate-send" || f.kind === "money-mismatch" ? [trip(f.kind, `${f.key}|${f.text}`, `${f.name}: ${f.text}`, f.kind !== "duplicate-send" && best.has(f.key))] : []))
    .filter((t, k, xs) => xs.findIndex((u) => u.id === t.id) === k);
}

export type OwnerOk = { id: string; at: string } | null;
const okFor = (g: Guard, ok: OwnerOk) => !!ok && ok.id === g.id && Date.parse(ok.at) >= Date.parse(g.at);
const worst = (a: Trip, b: Trip) => Number(b.live) - Number(a.live) || TRIGGERS.indexOf(a.trigger) - TRIGGERS.indexOf(b.trigger) || (a.id < b.id ? -1 : 1);
const make = (trips: Trip[], at: string, release: string | null): Guard => {
  const kept = [...trips].sort(worst).slice(0, 10);
  return { id: digest(kept.map((t) => t.id).sort().join()).slice(0, 16), at, release, trips: kept };
};

/** The guard after an audit (`done`: it went through everything it planned) or a live check (`done` false). */
export function guardAfter(was: Kept, found: Trip[], o: { now: Date; release: string | null; done: boolean; ok: OwnerOk }): Kept {
  let { guard } = was;
  let settled = new Set(was.settled);
  const settle = (g: Guard) => {
    // What's only on record is never held against him twice. What was live has to be gone, or it trips again.
    settled = new Set([...settled, ...g.trips.filter((t) => !t.live).map((t) => t.id)]);
    guard = null;
  };
  if (guard && okFor(guard, o.ok)) settle(guard);
  const old = new Set(guard?.trips.map((t) => t.id));
  const fresh = found.filter((t) => t.live || (!settled.has(t.id) && !old.has(t.id)));
  if (guard && !fresh.length && o.done && o.release && guard.release && o.release !== guard.release) settle(guard);
  if (fresh.length) {
    const more = fresh.filter((t) => !old.has(t.id));
    // The same trip again is the same pause: a new one (and a new "go on" to ask for) only when there's something new.
    if (!guard) guard = make(fresh, o.now.toISOString(), o.release);
    else if (more.length || guard.release !== o.release) guard = make([...guard.trips, ...more], more.length ? o.now.toISOString() : guard.at, o.release);
  }
  return { guard, settled: [...settled].slice(-300) };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const iso = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const ID = /^[0-9a-f]{16}$/;
/** A guard as sent or stored. Something that isn't one but isn't "none" either is a pause: what can't be read is never "go on". */
export function cleanGuard(raw: unknown): Guard | null {
  if (raw === null || raw === undefined) return null;
  const g = (typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const trips = (Array.isArray(g.trips) ? g.trips.slice(0, 10) : []).flatMap((x): Trip[] => {
    const t = (x ?? {}) as Record<string, unknown>;
    return typeof t.id === "string" && ID.test(t.id) && (TRIGGERS as readonly unknown[]).includes(t.trigger) ? [{ id: t.id, trigger: t.trigger as Trigger, text: text(t.text, 200), live: t.live === true }] : [];
  });
  const at = iso(g.at);
  if (typeof g.id !== "string" || !ID.test(g.id) || !at || !trips.length) return { id: "0".repeat(16), at: at ?? new Date(0).toISOString(), release: null, trips: [{ id: "0".repeat(16), trigger: "false-best", text: "The saved pause couldn't be read", live: true }] };
  return { id: g.id, at, release: text(g.release, 60) || null, trips };
}
export const cleanSettled = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(-300) : []);
/** His "go on" for one pause, kept beside his rules (`guardOk`). */
export function okFrom(rules: unknown): OwnerOk {
  const o = (rules as { guardOk?: { id?: unknown; at?: unknown } } | null | undefined)?.guardOk;
  const at = iso(o?.at);
  return typeof o?.id === "string" && ID.test(o.id) && at ? { id: o.id, at } : null;
}

/** The pause in force, from the newest report that says anything about it. Reports from before the guard say nothing. */
export function guardOf(reports: object[], ok: OwnerOk): Guard | null {
  const newest = (reports as { guard?: unknown }[]).find((r) => r.guard !== undefined);
  const g = newest ? cleanGuard(newest.guard) : null;
  return g && !okFor(g, ok) ? g : null;
}
/** The pause for the collector's requests: what the PC sent or what the site has stored. Either one pauses. */
export function pauseFor(sent: unknown, stored: unknown, ok: OwnerOk): Guard | null {
  return [sent, stored].map(cleanGuard).find((g) => g && !okFor(g, ok)) ?? null;
}

/** "Paused: a car was recommended that shouldn't have been." */
export const pauseWords = (g: Guard) => `Paused: ${[...new Set(g.trips.map((t) => SAY[t.trigger]))].join(", and ")}. Nothing is recommended until it's settled.`;
/** The policy as it's decided under: with the pause in it, no surface that asks ./decide can recommend a car. */
export const pausedUnder = (p: BuyerPolicy, g: Guard | null): BuyerPolicy => (g ? { ...p, paused: pauseWords(g) } : p);
/** The cars as the phone notes see them (`flag`: lead, best, bad or open): no good news goes out, corrections do. */
export const quiet = <S extends { flag: string }>(g: Guard | null, all: S[]): S[] => (g ? all.map((s) => (s.flag === "best" || s.flag === "lead" ? { ...s, flag: "open" as S["flag"] } : s)) : all);
