/**
 * The live auditor's word on a search run (tools/live_audit.py), read safely. It rides in the PC's own status row, which
 * only the owner's two-step login reads. Everything here is data from a PC: checked, shortened and shown as plain text. Pure.
 */

export type Level = "stop" | "fix" | "watch";
export type Trouble = { level: Level; where: string; text: string; times: number; runsBefore: number; back: boolean };
export type LiveRun = {
  head: string;
  sub: string;
  /** When something last happened in the run (unix seconds). */
  at: number | null;
  done: boolean;
  /** What stopped it short. */
  why: string | null;
  plan: { name: string; done: number; of: number }[];
  n: { pages: number; cars: number; saved: number; refused: number };
  troubles: Trouble[];
  more: number;
  latest: { at: number; where: string; text: string }[];
};

const GROUPS = [["yours", "Your searches"], ["nationwide", "Nationwide"], ["market", "Market prices"]] as const;
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const list = (x: unknown, n: number): unknown[] => (Array.isArray(x) ? x.slice(0, n) : []);
const text = (x: unknown, n: number) => (typeof x === "string" ? x.trim().slice(0, n) : "");
const count = (x: unknown) => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? Math.min(x, 1_000_000) : 0);
const time = (x: unknown) => (typeof x === "number" && Number.isSafeInteger(x) && x > 1_600_000_000 && x < 4_000_000_000 ? x : null);

export function readLive(raw: unknown): LiveRun | null {
  const s = obj(raw);
  const head = text(s.head, 100);
  if (!head) return null;
  const plan = obj(s.plan);
  const n = obj(s.n);
  return {
    head, sub: text(s.sub, 130), at: time(s.at), done: s.done === true, why: text(s.why, 130) || null,
    plan: GROUPS.flatMap(([key, name]) => {
      const [done, of] = list(plan[key], 2).map(count);
      return of ? [{ name, done: Math.min(done, of), of }] : [];
    }),
    n: { pages: count(n.pages), cars: count(n.cars), saved: count(n.saved), refused: count(n.refused) },
    troubles: list(s.bad, 8).flatMap((x): Trouble[] => {
      const [level, where, words, times, runs, back] = list(x, 6);
      const t = text(words, 160);
      return t && (level === "stop" || level === "fix" || level === "watch") ? [{ level, where: text(where, 40), text: t, times: count(times), runsBefore: count(runs), back: back === "back" }] : [];
    }),
    more: count(s.more),
    latest: list(s.last, 8).flatMap((x) => {
      const [at, where, words] = list(x, 3);
      const t = time(at);
      return t && text(words, 80) ? [{ at: t, where: text(where, 40), text: text(words, 80) }] : [];
    }).reverse(),
  };
}

/** How often a trouble was seen, in words. */
export function seenWords(t: Trouble): string {
  const now = t.times > 1 ? `${t.times} times in this run` : "once in this run";
  if (t.back) return `${now}; it was fixed before and is back`;
  return t.runsBefore ? `${now}, and in ${t.runsBefore} earlier ${t.runsBefore === 1 ? "run" : "runs"}` : `${now}, first time seen`;
}

/** A run that says it's going, from a PC that has gone quiet: it may be asleep, off, or the search died. */
export const QUIET_AFTER_S = 180;
export const wentQuiet = (live: LiveRun, seenAt: string, now: Date) => !live.done && now.getTime() - Date.parse(seenAt) > QUIET_AFTER_S * 1000;
