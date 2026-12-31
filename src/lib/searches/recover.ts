/**
 * Recovering a withdrawn alert (Phase 4, 2026-12-31): taking back a recommendation never ends the car's research. The alert
 * stays as it was sent (push_inbox); this is the other half, one record per offer of his, kept on the PC's work list
 * (./work) and copied into the run reports the site keeps, with no new table. If the PC's file is lost the record starts again, which
 * is why the page says "first recorded", never "withdrawn at". It says why the car was held, what's missing, how often it was looked at, when it's looked at next, and whether it came back.
 *
 * An offer is one seller's listing: another seller's ad of the same VIN has its own record and takes nothing from this one.
 * Nothing here decides anything about a car: that's ./eligibility `decide`, on every run. Pure.
 */
import type { Decision, ReasonCode } from "./eligibility";
import type { WorkItem, WorkState } from "./work";

export type Recovery = {
  /** Held since: the first run that didn't back it after he was told of it (a run's note, or its deep check's). */
  since: string;
  /** Why, as the shared decision's code. */
  code: string;
  /** What's missing, in a few words each; once it's back, what was. */
  lacks: string[];
  /** The newest look at its page or its deep check. */
  last?: string;
  /** Its page can't be opened before then (a site that refused it). */
  retry?: string;
  /** When it earned its place back on the board. */
  back?: string;
  /** His phone was told once that it came back, or would have been while that note is switched off (`RECOVER_NOTES_ON`). Never again after. */
  said?: true;
};

/**
 * Whether a car that came back to Best so far may be told of again, once (route op "run"). Off until four runs in a row have shown
 * what it would have sent (`said` in the run reports); RECOVER_NOTES=on (Vercel) turns it on.
 */
export const RECOVER_NOTES_ON = process.env.RECOVER_NOTES === "on";

const LACKS: Record<string, string> = {
  title: "a record of its title", accidents: "an accident history", vin: "its VIN", miles: "its miles", fees: "the dealer's fees", price: "a settled price", listed: "proof it's still for sale", deep: "its deep check",
};
/** The checks a decision still lacks, in plain words, the title first. */
export function lacksOf(d: Pick<Decision, "checks">): string[] {
  const open = d.checks.filter((c) => (c.status === "missing" || c.status === "unavailable") && LACKS[c.id]).map((c) => c.id as string);
  return ["title", "accidents", ...open.filter((x) => x !== "title" && x !== "accidents")].filter((x) => open.includes(x)).map((x) => LACKS[x]);
}

/**
 * `good`: the board shows it now (Best so far, or Have a look). `spoke`: he was told of it. `away`: only not seen lately, or gone:
 * that isn't a doubt about the car, so it neither starts a record nor ends a recovery (else a PC off for a day would make every pick news again).
 */
export function nextRecovery(was: Recovery | undefined, now: { good: boolean; spoke: boolean; away?: boolean; code: ReasonCode; lacks: string[]; last?: string; retry?: string; at: string }): Recovery | undefined {
  const said = was?.said ? { said: true as const } : {};
  if (now.good) return was && !was.back ? { since: was.since, code: was.code, lacks: was.lacks, ...(now.last ? { last: now.last } : {}), back: now.at, ...said } : was;
  if (now.away) return was && now.last && !was.back ? { ...was, last: now.last } : was;
  if (!now.spoke && !was) return undefined;
  // Held again after it came back: a new episode, so its dates are about this one.
  const since = was && !was.back ? was.since : now.at;
  return { since, code: now.code, lacks: now.lacks.slice(0, 6), ...(now.last ? { last: now.last } : {}), ...(now.retry ? { retry: now.retry } : {}), ...said };
}

/** The line a "back on the board" note opens with: what held it and what still isn't known. */
export const backLine = (r: Pick<Recovery, "lacks">, open: string[]): string =>
  `It was held${r.lacks.length ? ` for want of ${words(r.lacks)}` : ""}; that's settled now.${open.length ? ` Still open: ${words(open)}.` : ""}`;
export const words = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

/** One offer's record as a run report carries it: what the Alerts page and the held page read. */
export type RecoverRow = Recovery & Pick<WorkItem, "key" | "url" | "vin" | "price" | "state" | "why"> & { outcome?: string; tries: number };

/** Records a run report holds at most, and the characters they may take: they come after everything else in it. */
export const RECOVER_ROWS = 40;
export const RECOVER_ROOM = 12_000;
const ORDER: Record<WorkState, number> = { running: 0, queued: 1, blocked: 2, done: 3, superseded: 4 };

/** The records of a work list, each offer once: the ones still held first (being worked on, then changed last), then the ones that came back. */
export function recoverRows(items: WorkItem[], max = RECOVER_ROWS): RecoverRow[] {
  const seen = new Set<string>();
  return items
    .filter((x) => !!x.recover && x.state !== "superseded")
    .sort((a, b) => Number(!!a.recover!.back) - Number(!!b.recover!.back) || ORDER[a.state] - ORDER[b.state] || Date.parse(b.changed) - Date.parse(a.changed))
    .filter((x) => !seen.has(x.key) && !!seen.add(x.key))
    .slice(0, max)
    .map((x) => ({ ...x.recover!, key: x.key, url: x.url, vin: x.vin, price: x.price, state: x.state, why: x.state === "blocked" ? x.why.slice(0, 160) : "", ...(x.outcome ? { outcome: x.outcome } : {}), tries: x.runs ?? 0 }));
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const when = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);

export function cleanRecovery(raw: unknown): Recovery | undefined {
  const x = raw as Record<string, unknown> | null;
  const since = when(x?.since);
  if (!x || typeof x !== "object" || !since) return undefined;
  const [last, retry, back] = [when(x.last), when(x.retry), when(x.back)];
  const said = x.said === true;
  return { since, code: text(x.code, 40), lacks: (Array.isArray(x.lacks) ? x.lacks.slice(0, 6) : []).map((l) => text(l, 60)).filter(Boolean), ...(last ? { last } : {}), ...(retry ? { retry } : {}), ...(back ? { back } : {}), ...(said ? { said: true as const } : {}) };
}

const STATES: WorkState[] = ["queued", "running", "blocked", "done"];
export function cleanRecoverRows(raw: unknown): RecoverRow[] {
  return (Array.isArray(raw) ? raw.slice(0, RECOVER_ROWS) : []).flatMap((v): RecoverRow[] => {
    const x = (v ?? {}) as Record<string, unknown>;
    const r = cleanRecovery(x);
    const [key, url] = [text(x.key, 300), text(x.url, 1_000)];
    if (!r || !key || !/^https?:\/\//.test(url) || typeof x.price !== "number" || !Number.isFinite(x.price) || !STATES.includes(x.state as WorkState)) return [];
    return [{ ...r, key, url, vin: typeof x.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(x.vin) ? x.vin : null, price: x.price, state: x.state as WorkState, why: text(x.why, 240), ...(text(x.outcome, 20) ? { outcome: text(x.outcome, 20) } : {}), tries: Number.isInteger(x.tries) && Number(x.tries) > 0 ? Math.min(Number(x.tries), 999) : 0 }];
  });
}
