/**
 * How much of the country and of the queries the nationwide search has really covered, from its runs' own reports
 * (`CollectorRun.coverage`). Only what a run says it read counts; a slot nobody ran, an area nobody reached and a source
 * that refused are said, never filled in. For the dashboard and the nightly audit. Pure.
 */
import { goneKind, type ListedEntry } from "@/lib/searches/listed";
import type { WorkCounts } from "@/lib/searches/work";
import { STATES_AND_DC } from "./regions";
import { nextSlot, slotId, slotNow, slotsBetween, slotTime, type Worker } from "./slots";
import { SOURCES, sourceStates, type SourceRun } from "./sources";

/** What a run's report carries about the nationwide search. Every count is of this run, but `states` and `round`, which are of all runs so far. */
export type RunCoverage = {
  rev: 1;
  by: Worker;
  /** The slot it worked for (null: a run he started himself between slots). */
  slot: string | null;
  /** Everything it planned was accounted for and nothing cut it short. The cloud is never "done". */
  state: "done" | "partial";
  /** When a page covering the state was last read. A state missing here was never read. */
  states: Record<string, string>;
  /** Every query and place pair: how many there are, how many were read since the round began, and the longest wait of the rest. */
  round: { total: number; read: number; never: number; oldest: string | null; /** About when the last one waiting gets its turn, at this pace. */ next: string | null };
  /** This run's jobs. `left`: planned but not reached, first in line next time. */
  jobs: { planned: number; read: number; failed: number; refused: number; left: number };
  /** Cars read, saved, and what wasn't: over the room there was, or ruled out by what the ad itself says. */
  cars: { read: number; saved: number; noRoom: number; ruledOut: number; /** Lists the site cut short: split by year next time. */ cut: number };
  sources: SourceRun[];
};

const iso = (v: unknown): string | null => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(1_000_000, Math.floor(v)) : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ids = new Set(SOURCES.map((s) => s.id));

/** A run's coverage as sent, checked: known states, sources and slots, whole numbers, real dates none of them in the future. Null when there's none. */
export function cleanCoverage(raw: unknown, now = new Date()): RunCoverage | null {
  const c = obj(raw);
  if (c.rev !== 1 || (c.by !== "pc" && c.by !== "cloud")) return null;
  const past = (v: unknown) => {
    const t = iso(v);
    return t && Date.parse(t) <= now.getTime() + 300_000 ? t : null;
  };
  const st = obj(c.states), r = obj(c.round), j = obj(c.jobs), k = obj(c.cars);
  const sources = (Array.isArray(c.sources) ? c.sources.slice(0, 60) : []).flatMap((x): SourceRun[] => {
    const s = obj(x);
    if (typeof s.id !== "string" || !ids.has(s.id)) return [];
    const why = typeof s.why === "string" ? s.why.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) : "";
    const tried = int(s.tried), read = Math.min(int(s.read), tried);
    return [{ id: s.id, tried, read, listings: int(s.listings), lastAttempt: past(s.lastAttempt), lastSuccess: past(s.lastSuccess), nextRetry: iso(s.nextRetry), ...(why ? { why } : {}) }];
  });
  const jobs = { planned: int(j.planned), read: int(j.read), failed: int(j.failed), refused: int(j.refused), left: int(j.left) };
  const lost = jobs.planned - jobs.read - jobs.failed - jobs.refused - jobs.left;
  return {
    rev: 1, by: c.by, slot: typeof c.slot === "string" && slotTime(c.slot) ? c.slot : null, state: c.state === "done" && c.by === "pc" && lost === 0 ? "done" : "partial",
    states: Object.fromEntries(STATES_AND_DC.flatMap((s) => { const t = past(st[s]); return t ? [[s, t]] : []; })),
    round: { total: int(r.total), read: Math.min(int(r.read), int(r.total)), never: int(r.never), oldest: past(r.oldest), next: iso(r.next) },
    jobs, cars: { read: int(k.read), saved: int(k.saved), noRoom: int(k.noRoom), ruledOut: int(k.ruledOut), cut: int(k.cut) }, sources,
  };
}

/** A state not read for this long is said as behind. A full round is meant to fit well inside it. */
export const STATE_STALE_HOURS = 72;

export type Coverage = {
  /** The last slot that was really finished, and by whom; null when none was. */
  lastSlot: { slot: string; state: "done" | "partial"; by: Worker; at: string } | null;
  lastDone: string | null;
  nextSlot: string;
  /** Slots since the last one worked on that nobody ran. They weren't done late, and nothing is claimed for them. */
  missed: string[];
  states: { state: string; at: string | null; hours: number | null; stale: boolean }[];
  covered: number;
  round: RunCoverage["round"] | null;
  jobs: (RunCoverage["jobs"] & { unaccounted: number }) | null;
  cars: RunCoverage["cars"] | null;
  sources: ReturnType<typeof sourceStates>;
  /** The deep-check line: hours the longest waiter has waited, and promising offers nothing accounts for (null: no run said). */
  queue: { oldestHours: number | null; unaccounted: number } | null;
  /** Listings once marked gone only because their address now opens another page. They're opened again, not counted as sold. */
  blockedAsSold: number;
};

export function coverageOf(runs: { at: string; coverage?: RunCoverage | null; work?: WorkCounts | null }[], o: { now?: Date; ledger?: Iterable<ListedEntry> } = {}): Coverage {
  const now = o.now ?? new Date();
  const all = runs.flatMap((r) => (r.coverage ? [{ at: r.at, c: r.coverage }] : [])).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const pc = all.find((x) => x.c.by === "pc")?.c ?? null;
  const slots = all.filter((x) => x.c.slot);
  const last = slots[0];
  const states = STATES_AND_DC.map((state) => {
    const at = all.map((x) => x.c.states[state]).filter((t): t is string => !!t).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    const hours = at ? Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 3_600_000)) : null;
    return { state, at, hours, stale: hours == null || hours > STATE_STALE_HOURS };
  });
  const work = [...runs].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).find((r) => r.work)?.work ?? null;
  return {
    lastSlot: last ? { slot: last.c.slot!, state: last.c.state, by: last.c.by, at: last.at } : null,
    lastDone: slots.find((x) => x.c.state === "done")?.c.slot ?? null,
    nextSlot: slotId(nextSlot(now)),
    missed: last ? slotsBetween(slotTime(last.c.slot!)!, now).map(slotId) : [],
    states, covered: states.filter((s) => s.at && !s.stale).length,
    round: pc?.round ?? null,
    jobs: pc ? { ...pc.jobs, unaccounted: Math.max(0, pc.jobs.planned - pc.jobs.read - pc.jobs.failed - pc.jobs.refused - pc.jobs.left) } : null,
    cars: pc?.cars ?? null,
    sources: sourceStates(all.map((x) => ({ at: x.at, sources: x.c.sources }))),
    queue: work ? { oldestHours: work.oldestHours, unaccounted: work.unaccounted } : null,
    blockedAsSold: [...(o.ledger ?? [])].filter((e) => e.state === "gone" && goneKind(e.signal ?? "") === "inferred").length,
  };
}
/** Whether the slot that's on now has been worked on, for the cloud's first look. */
export const slotTaken = (rows: { slot: string }[], now: Date): boolean => rows.some((r) => slotId(new Date(r.slot)) === slotId(slotNow(now)));
