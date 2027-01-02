/**
 * "Your PC": what the PC agent (agent/, Go) last said, read safely, and what the phone may ask it. Pure.
 *
 * The agent writes its status every 20 seconds (agent_beat, supabase/migrations/20261214_agent.sql); the page reads it
 * through the owner's login. Every field is checked here: it's data from a PC, never trusted as-is.
 */

import { readLive, type LiveRun } from "./live";

export const ONLINE_FOR_S = 90;

export type PcStatus = {
  seenAt: string;
  online: boolean;
  running: boolean;
  runSince: number | null;
  next: number | null;
  upcoming: number | null;
  holdUntil: number | null;
  skip: boolean;
  lastRun: number | null;
  fast: { on: boolean; every: number; lastAt: number | null; lastNew: number } | null;
  problem: string | null;
  version: string | null;
  /** Told by a search run itself (tools/live_audit.py), which speaks only while it searches and takes no requests. */
  byRun: boolean;
  live: LiveRun | null;
};

const ts = (x: unknown): number | null => (typeof x === "number" && Number.isSafeInteger(x) && x > 1_600_000_000 && x < 4_000_000_000 ? x : null);
const text = (x: unknown, max: number): string | null => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : null);

export function readStatus(row: { seen_at: string; status: unknown } | null, now: Date): PcStatus | null {
  if (!row || typeof row.seen_at !== "string") return null;
  const seen = Date.parse(row.seen_at);
  if (!Number.isFinite(seen)) return null;
  const s = (row.status && typeof row.status === "object" ? row.status : {}) as Record<string, unknown>;
  const f = s.fast && typeof s.fast === "object" ? (s.fast as Record<string, unknown>) : null;
  const online = now.getTime() - seen < ONLINE_FOR_S * 1000;
  return {
    seenAt: new Date(seen).toISOString(),
    online,
    // A run "going" on a PC that stopped answering isn't known to be going.
    running: online && s.running === true,
    runSince: ts(s.runSince),
    next: ts(s.next),
    upcoming: ts(s.upcoming),
    holdUntil: ts(s.holdUntil),
    skip: s.skip === true,
    lastRun: ts(s.lastRun),
    fast: f ? { on: f.on === true, every: typeof f.every === "number" && f.every >= 1 && f.every <= 120 ? Math.round(f.every) : 10, lastAt: ts(f.lastAt), lastNew: typeof f.lastNew === "number" && f.lastNew >= 0 ? Math.min(Math.round(f.lastNew), 999) : 0 } : null,
    problem: text(s.problem, 200),
    version: text(s.v, 20),
    byRun: s.v === "run",
    live: readLive(s.live),
  };
}

/** What the phone may ask the PC. Anything else is refused before it's saved (and again by the agent). */
export type PcAsk = { kind: "run" } | { kind: "snooze"; minutes: 60 | 120 } | { kind: "skip" } | { kind: "resume" } | { kind: "fast-on" } | { kind: "fast-off" };

export function parseAsk(raw: unknown): PcAsk | null {
  const r = raw as { kind?: unknown; minutes?: unknown } | null;
  switch (r?.kind) {
    case "run":
    case "skip":
    case "resume":
    case "fast-on":
    case "fast-off":
      return { kind: r.kind };
    case "snooze":
      return r.minutes === 60 || r.minutes === 120 ? { kind: "snooze", minutes: r.minutes } : null;
  }
  return null;
}

export const ASK_TEXT: Record<PcAsk["kind"], string> = {
  run: "Run a search now",
  snooze: "Snooze the next run",
  skip: "Skip the next run",
  resume: "Put the next run back on time",
  "fast-on": "Turn the fast lane on",
  "fast-off": "Turn the fast lane off",
};

export type PcCommand = { id: number; kind: string; arg: string | null; createdAt: string; doneAt: string | null; ok: boolean | null; result: string | null };
