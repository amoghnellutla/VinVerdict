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
  /** "done": every page it planned was read and saved. The cloud is never "done". Not how much of the country was covered: see `worker` and `reach`. */
  state: "done" | "partial";
  /** Whether the machine got to the end of its own list, whatever it found there: 92 failed pages of 93 are still "finished", and so are pages left because their source refused. */
  worker: "finished" | "stopped";
  /** How much of what it planned was covered: "complete" only when every list was read to its end, "none" when no page was read. */
  reach: "complete" | "partial" | "none";
  /** When a page covering the state was last read. A state missing here was never read. */
  states: Record<string, string>;
  /** Every query and place pair: how many there are, how many were read since the round began, and the longest wait of the rest. */
  round: { total: number; read: number; never: number; oldest: string | null; /** About when the last one waiting gets its turn, from each source's own line, pace and waits. */ next: string | null; /** When every one had last been read once. */ full?: string };
  /** This run's jobs. `left`: planned but not reached, first in line next time. */
  jobs: Jobs;
  /** Cars read, saved, and what wasn't: over the room there was, or ruled out by what the ad itself says. */
  cars: { read: number; saved: number; noRoom: number; ruledOut: number; /** Lists the site cut short: split by year next time. */ cut: number };
  sources: SourceRun[];
  /** How long each source's searches and regions have waited. Absent from a collector that doesn't say. */
  waits?: SourceWait[];
  /** The budget lane (./queries `ProfileBudget`). Absent from a collector without one. */
  budget?: BudgetRun;
};
/** `toEnd`: the ones whose whole list was read, as far as the page itself proved it. */
export type Jobs = { planned: number; read: number; failed: number; refused: number; left: number; toEnd?: number };
/** Hours since a source's searches (and its regions) were last read and saved. `never`: how many never were; they're in no other number. */
export type SourceWait = {
  id: string; jobs: number; never: number; typical: number | null; worst: number | null;
  /** When the last one waiting this round gets its turn; null: not within 15 days. */
  next: string | null;
  /** Left alone until then, as the source asked. */
  retry: string | null;
  regions?: { total: number; never: number; typical: number | null; worst: number | null; /** The ones that waited longest. */ oldest: string[] };
  /** Searches that ask for one model at a time: how many models and places there are, and how many were asked for so far. */
  models?: { total: number; asked: number };
};
/** "cooling-down": every source of it asked to be left alone, until `nextRetry`. Only a page really read makes it "read" or "partial". */
export type BudgetState = "read" | "partial" | "failed" | "cooling-down" | "not-run";
export type BudgetRun = {
  max: number; state: BudgetState; jobs: Jobs;
  cars: { cars: number; saved: number; noRoom: number; opened: number };
  /** Listings in line to be opened: in the lane's price range, and with no price on their card. */
  waiting: number; noPrice: number;
  /** When the lane last read a page, and for each kind of its searches: every sedan, hybrids only, other models one by one. */
  lastSuccess: string | null; general: string | null; hybrid: string | null; others: string | null;
  nextRetry: string | null; next: string | null;
  waits: SourceWait[];
};

const iso = (v: unknown): string | null => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(1_000_000, Math.floor(v)) : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ids = new Set(SOURCES.map((s) => s.id));
const hours = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(100_000, Math.round(v * 10) / 10) : null);
const WORKED = ["finished", "stopped"] as const, BUDGET = ["read", "partial", "failed", "cooling-down", "not-run"] as const;
const one = <T extends string>(all: readonly T[], v: unknown): T | null => all.find((x) => x === v) ?? null;
const jobsOf = (v: unknown): Jobs => {
  const j = obj(v), read = int(j.read);
  return { planned: int(j.planned), read, failed: int(j.failed), refused: int(j.refused), left: int(j.left), ...(typeof j.toEnd === "number" ? { toEnd: Math.min(int(j.toEnd), read) } : {}) };
};
/** Jobs the report itself doesn't account for. */
const lostOf = (j: Jobs) => j.planned - j.read - j.failed - j.refused - j.left;
const allRead = (j: Jobs) => j.read > 0 && j.read === j.planned && lostOf(j) === 0;
function waitsOf(v: unknown): SourceWait[] {
  return (Array.isArray(v) ? v.slice(0, 20) : []).flatMap((x): SourceWait[] => {
    const w = obj(x);
    if (typeof w.id !== "string" || !ids.has(w.id)) return [];
    const r = obj(w.regions), m = obj(w.models);
    const span = (a: Record<string, unknown>) => ({ typical: hours(a.typical), worst: hours(a.worst) });
    const oldest = (Array.isArray(r.oldest) ? r.oldest : []).filter((h): h is string => typeof h === "string" && /^[a-z]{2,24}$/.test(h)).slice(0, 5);
    return [{
      id: w.id, jobs: int(w.jobs), never: Math.min(int(w.never), int(w.jobs)), ...span(w), next: iso(w.next), retry: iso(w.retry),
      ...(w.regions ? { regions: { total: int(r.total), never: Math.min(int(r.never), int(r.total)), ...span(r), oldest } } : {}),
      ...(w.models ? { models: { total: int(m.total), asked: Math.min(int(m.asked), int(m.total)) } } : {}),
    }];
  });
}

/** A run's coverage as sent, checked: known states, sources and slots, whole numbers, real dates none of them in the future. Null when there's none. */
export function cleanCoverage(raw: unknown, now = new Date()): RunCoverage | null {
  const c = obj(raw);
  if (c.rev !== 1 || (c.by !== "pc" && c.by !== "cloud")) return null;
  const past = (v: unknown) => {
    const t = iso(v);
    return t && Date.parse(t) <= now.getTime() + 300_000 ? t : null;
  };
  const st = obj(c.states), r = obj(c.round), k = obj(c.cars);
  const sources = (Array.isArray(c.sources) ? c.sources.slice(0, 60) : []).flatMap((x): SourceRun[] => {
    const s = obj(x);
    if (typeof s.id !== "string" || !ids.has(s.id)) return [];
    const why = typeof s.why === "string" ? s.why.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) : "";
    const tried = int(s.tried), read = Math.min(int(s.read), tried);
    return [{ id: s.id, tried, read, listings: int(s.listings), lastAttempt: past(s.lastAttempt), lastSuccess: past(s.lastSuccess), nextRetry: iso(s.nextRetry), ...(why ? { why } : {}) }];
  });
  const jobs = jobsOf(c.jobs), cut = int(k.cut), full = past(r.full);
  // Worked out from the counts, never taken from the sender's word alone: a collector from before 2027-01-01 said "done"
  // for one page read and 92 failed, and its stored reports are read by this too.
  const said = one(WORKED, c.worker);
  const stopped = said === "stopped" || lostOf(jobs) !== 0 || (!said && (jobs.left > 0 || !jobs.planned));
  const reach = !jobs.read ? "none" : c.reach === "complete" && allRead(jobs) && jobs.toEnd === jobs.planned && !cut ? "complete" : "partial";
  return {
    rev: 1, by: c.by, slot: typeof c.slot === "string" && slotTime(c.slot) ? c.slot : null, state: c.state === "done" && c.by === "pc" && allRead(jobs) ? "done" : "partial",
    worker: stopped ? "stopped" : "finished", reach,
    states: Object.fromEntries(STATES_AND_DC.flatMap((s) => { const t = past(st[s]); return t ? [[s, t]] : []; })),
    round: { total: int(r.total), read: Math.min(int(r.read), int(r.total)), never: int(r.never), oldest: past(r.oldest), next: iso(r.next), ...(full ? { full } : {}) },
    jobs, cars: { read: int(k.read), saved: int(k.saved), noRoom: int(k.noRoom), ruledOut: int(k.ruledOut), cut }, sources,
    ...(Array.isArray(c.waits) ? { waits: waitsOf(c.waits) } : {}),
    ...(c.budget && typeof c.budget === "object" ? { budget: budgetRun(obj(c.budget), past) } : {}),
  };
}
function budgetRun(b: Record<string, unknown>, past: (v: unknown) => string | null): BudgetRun {
  const jobs = jobsOf(b.jobs), x = obj(b.cars), said = one(BUDGET, b.state);
  // No page read is never a success, whatever the sender calls it.
  const state: BudgetState = allRead(jobs) ? "read" : jobs.read ? "partial" : said === "cooling-down" ? said : jobs.failed + jobs.refused ? "failed" : "not-run";
  return {
    max: int(b.max), state, jobs, cars: { cars: int(x.cars), saved: int(x.saved), noRoom: int(x.noRoom), opened: int(x.opened) }, waiting: int(b.waiting), noPrice: int(b.noPrice),
    lastSuccess: past(b.lastSuccess), general: past(b.general), hybrid: past(b.hybrid), others: past(b.others), nextRetry: iso(b.nextRetry), next: iso(b.next), waits: waitsOf(b.waits),
  };
}

/** A state not read for this long is said as behind. A full round is meant to fit well inside it. */
export const STATE_STALE_HOURS = 72;

export type Coverage = {
  /** The last slot anyone worked on: whether its worker got through its list, and apart from that how much was covered. */
  lastSlot: { slot: string; state: "done" | "partial"; worker: RunCoverage["worker"]; reach: RunCoverage["reach"]; by: Worker; at: string } | null;
  /** The last slot whose every planned page was read and saved. */
  lastDone: string | null;
  /** The last slot whose worker got through its list, whatever came of its pages. */
  lastWorked: string | null;
  nextSlot: string;
  /** Slots since the last one worked on that nobody ran. They weren't done late, and nothing is claimed for them. */
  missed: string[];
  states: { state: string; at: string | null; hours: number | null; stale: boolean }[];
  covered: number;
  round: RunCoverage["round"] | null;
  jobs: (Jobs & { unaccounted: number }) | null;
  waits: SourceWait[] | null;
  /** The budget lane in the PC's last run, and when one last read a page; null when no run said. */
  budget: BudgetRun | null;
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
    lastSlot: last ? { slot: last.c.slot!, state: last.c.state, worker: last.c.worker, reach: last.c.reach, by: last.c.by, at: last.at } : null,
    lastDone: slots.find((x) => x.c.state === "done")?.c.slot ?? null,
    lastWorked: slots.find((x) => x.c.by === "pc" && x.c.worker === "finished")?.c.slot ?? null,
    nextSlot: slotId(nextSlot(now)),
    missed: last ? slotsBetween(slotTime(last.c.slot!)!, now).map(slotId) : [],
    states, covered: states.filter((s) => s.at && !s.stale).length,
    round: pc?.round ?? null,
    jobs: pc ? { ...pc.jobs, unaccounted: Math.max(0, lostOf(pc.jobs)) } : null,
    waits: pc?.waits ?? null,
    budget: pc?.budget ?? null,
    cars: pc?.cars ?? null,
    sources: sourceStates(all.map((x) => ({ at: x.at, sources: x.c.sources }))),
    queue: work ? { oldestHours: work.oldestHours, unaccounted: work.unaccounted } : null,
    blockedAsSold: [...(o.ledger ?? [])].filter((e) => e.state === "gone" && goneKind(e.signal ?? "") === "inferred").length,
  };
}
/** Whether the slot that's on now has been worked on, for the cloud's first look. */
export const slotTaken = (rows: { slot: string }[], now: Date): boolean => rows.some((r) => slotId(new Date(r.slot)) === slotId(slotNow(now)));
