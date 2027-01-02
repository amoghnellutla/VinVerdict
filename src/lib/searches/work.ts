/**
 * Every promising offer has one accountable outcome (P0, 2026-12-26: "Zero silently skipped candidates"). The offers are
 * worked out from what's stored each time, never from a list someone must remember to add to, so a crash after an offer is
 * saved can't lose it. The PC collector keeps the ledger (its state file, op "work" in app/api/collector) with when each
 * offer was first in line, started and finished; this module says what each one is waiting for, and which have no answer to
 * that at all (`missing`): a queue that forgets a car shows up as a number that isn't zero.
 *
 * An offer is one listing for one search, at one revision of its evidence (price, fees, VIN, miles, history, title, his
 * limits): anything that could change the decision makes a new revision, linked from the old one. Its state:
 *   queued      in line for a check or a page read that this code will do by itself
 *   running     the collector started it, and its lease hasn't run out
 *   blocked     needs something this code can't get now: what, and what starts it again
 *   done        a decision: qualified, needs review, excluded or unavailable, with the reason
 *   superseded  a newer revision of it, or another listing of the same car, took over
 * "great" and "plausible" are places in the queue (lib/searches/deep-plan `promising`), never shown as a deal. Pure.
 */
import { carName } from "@/lib/deal/market";
import { answersFor, listingKeys, vinOfCar, type DeepOf } from "./deep-lookup";
import { deepState } from "./deep-complete";
import { closedSite } from "./closed-pages";
import { asksTitle, canOpen, leadOffer, openable, promising, sharedWith, type Turn } from "./deep-plan";
import { awaitsLook, placeOf } from "./place";
import { cleanRecovery, lacksOf, nextRecovery, type Recovery } from "./recover";
import type { DeepResult } from "./deep-result";
import { decide, evidenceRev, readyForDeep, twinsByVin, type Decision, type Outcome } from "./eligibility";
import { listedKey, restEnds, type Ledger } from "./listed";
import { readsHistory, type RecheckItem } from "./listed-plan";
import type { Reviewed } from "./review";
import { listingKey } from "./run-view";

/** Raised when the rules a decision rests on change, so every open offer is looked at again under them. */
export const RULES_VERSION = 1;
/** A started check not heard of for this long is taken to have died, and goes back in line. */
export const LEASE_MS = 15 * 60_000;
/** In line longer than this without starting: said as overdue, however tidy the books are. */
export const OVERDUE_MS = { great: 24 * 3_600_000, plausible: 7 * 86_400_000 } as const;
const KEEP_MS = 7 * 86_400_000;
/** A held alert's record outlives its last change by this long: the inbox shows the alert for weeks. */
const RECOVER_KEEP_MS = 45 * 86_400_000;
const MAX_ITEMS = 1_500;

export type WorkState = "queued" | "running" | "blocked" | "done" | "superseded";
export type WorkItem = {
  /** `<search>|<listing>|<revision>`. */
  id: string;
  search: number;
  key: string;
  rev: string;
  url: string;
  vin: string | null;
  name: string;
  price: number;
  grade: "great" | "plausible";
  /** "recovered": this car was known by a listing that went quiet, was taken down or couldn't be read. */
  via: "new" | "recovered";
  state: WorkState;
  outcome?: Outcome;
  /** Why it's in this state, and what moves it on. */
  why: string;
  next: string;
  /** In line since, first started, last finished, last changed (ISO). */
  at: string;
  started?: string;
  finished?: string;
  changed: string;
  /** The first time this listing was in line, and its first check's answer, whatever changed about it since: what the waits are measured by. */
  first?: string;
  ended?: string;
  /** While running: when the collector is taken to have died. */
  lease?: string;
  /** Checks started for it. */
  runs?: number;
  /** Superseded: the item that took over. */
  by?: string;
  /** Qualified and said to the phone. */
  told?: boolean;
  /** Held after it was checked, told or asked about, and what became of it (./recover). */
  recover?: Recovery;
};

export type WorkInput = {
  board: Reviewed[];
  deepOf: DeepOf;
  answers: DeepResult[];
  /** The deep checks' order and the pages to re-read, as the next requests would get them. */
  turns: Turn[];
  reads: RecheckItem[];
  /** Searches with more saved listings than could be read: an offer missing from them isn't gone. */
  cut?: Set<number>;
  ledger?: Ledger;
  walled?: Set<string>;
  /** The paid price check may run now; else why not. */
  paid: boolean;
  noPaid?: string | null;
  tried?: Set<string>;
  /** What the collector kept. */
  items: WorkItem[];
  /** A run just started: nothing can still be running. */
  starting?: boolean;
  now?: Date;
};

const hash = (s: string) => {
  let h = 0x811c9dc5, g = 0x1000193;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    g = Math.imul(g ^ s.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return h.toString(36) + g.toString(36);
};

/** What a decision on this offer rests on, as one short code: the same evidence always gives the same one. */
export function revisionOf(r: Reviewed, d: Decision, opens: boolean): string {
  return hash(JSON.stringify([
    RULES_VERSION, r.price, vinOfCar(r), r.car.miles ?? null, r.car.fee?.amount ?? null, r.car.feesIncluded ?? null, d.price.charges, d.price.unsettled, !!d.price.doubt,
    evidenceRev(r, d), opens, r.budget ?? null, r.maxPerYear ?? null,
  ]));
}

const WAITING = new Set<WorkState>(["queued", "running"]);
type Say = Pick<WorkItem, "state" | "why" | "next">;
const queued = (why: string, next: string): Say => ({ state: "queued", why, next });
const blocked = (why: string, next: string): Say => ({ state: "blocked", why, next });

/** What a checked offer still lacks, and what starts it again. Null for a code nothing here explains. */
function lacking(d: Decision, r: Reviewed, historyOpen: boolean, historyFrom: number | null = null): Say | null {
  const again = "It's judged again on every run";
  switch (d.code) {
    case "no-vin": return blocked("No VIN in its listing", `${again}: a VIN on any listing of it puts it in line`);
    case "vin-no-answer": return queued("NHTSA hasn't answered for its VIN", "The next run asks NHTSA again");
    case "vin-not-matched": case "vin-partial": return blocked(d.reason, `${again}, with NHTSA's record of the VIN`);
    case "listing-unchecked": return queued(d.reason, "The next run checks its words again");
    case "no-miles": return blocked("Miles not stated", `${again}: a listing that gives them puts it in line`);
    case "no-typical": return blocked(d.reason, `${again}, as more similar cars are found`);
    case "history-missing": case "history-stale": case "history-unread": case "one-source":
      return blocked(d.reason, historyOpen
        ? "Its page's history section is read again after a day's wait"
        // The page with its history failed (a bot check, an error): said with the day it's asked for again.
        : historyFrom ? `Its history page couldn't be read: it's tried again from ${new Date(historyFrom).toISOString().slice(0, 10)}, or another listing of this VIN with a dated history starts it sooner`
        : "Starts again by itself when another listing of this VIN shows a dated history, or a report is attached to it");
    case "title-risk": case "title-missing": return blocked(d.reason, `${again}: a full history report attached to it settles it`);
    case "fees-missing": return blocked(d.reason, `${again}: a listing or dealer page that states its fees settles it`);
    case "price-unsettled": case "conditional-price": case "not-a-price": return blocked(d.reason, `${again}, whenever one of its prices changes`);
    case "policy-pending": return blocked(d.reason, `${again}. ${d.action}`);
    case "offer-stale": case "not-confirmed": return queued(d.reason, "The next run that reads its listing confirms it");
    case "records-unread": return blocked(d.reason, "The next request that reads every saved listing");
    case "deep-open": return blocked(d.reason, "Settled with the seller, or by a new check when it's a week old or its price changes");
    case "ai-pending": return queued(d.reason, "Every run asks the free AI again, with no new price check");
    case "report-pending": return queued(d.reason, "The run's report brings it");
    default: void r; return null;
  }
}

/** An offer that's still open: what it waits for. Null: nothing accounts for it. */
function stateOf(r: Reviewed, d: Decision, i: WorkInput, ctx: { turn: Set<string>; read: Set<string>; own: DeepResult[]; now: Date }): Say | null {
  const keys = listingKeys(r);
  if (keys.some((k) => ctx.turn.has(k))) {
    const last = ctx.own[0];
    return queued(!last ? "Not checked yet" : readyForDeep(d) ? "Everything else is in place: its price check and full review are next" : "To be checked again: its price, its page or its evidence changed", "Its place in line, in this run or the next");
  }
  if ([r.url, ...r.alsoOn.map((a) => a.url)].some((u) => ctx.read.has(listedKey(u)))) return queued(d.reason, "Its listing's page is read next, for what's missing");
  if (keys.some((k) => i.tried?.has(k))) return blocked("Its check was started twice today and never answered", "Tomorrow (the day changes at midnight UTC)");
  const last = ctx.own[0];
  const now = ctx.now;
  if (readyForDeep(d)) {
    const s = deepState(last, r.price, now, r.car.miles, evidenceRev(r, d));
    if (s.state === "partial" && s.free) return lacking(d, r, false);
    if (last && !last.priced && !i.paid) return blocked(`Only its price check is left: ${i.noPaid ?? "today's free lookups are used"}`, "The first run with a free lookup left (the day changes at midnight UTC, the month on the 1st)");
    if (last && !openable(r, now, i.ledger, i.walled)) return blocked(`${d.reason}; its page couldn't be read`, "A run after the wait, or another listing of this VIN that opens");
    if (last) return blocked(d.reason, "Checked today: once more tomorrow");
  }
  const at = openable(r, now, i.ledger, i.walled);
  const vin = vinOfCar(r);
  if (!last && !vin) return lacking({ ...d, code: "no-vin" }, r, false);
  if (!last && sharedWith(r, i.board, i.answers)) return blocked("Another car is listed at the same address, and the check there is that car's", "When that car leaves, or this one is listed elsewhere too");
  const closed = at ? null : closedSite(r.url);
  if (!last && closed) return blocked(`${closed} asks automated visitors not to open its car pages`, "You open its page, or another listing of this VIN that can be read");
  if (!last && !at) return blocked("Its page couldn't be read (its site refused, or it's waiting after a failed read)", "A run after the wait, or another listing of this VIN that opens");
  if (!last && asksTitle(r, d) && i.turns.some((t) => vinOfCar(t.r) === vin)) return blocked("Another ad of this VIN is checked first: it's the same title", "Judged with what that check finds");
  if (!last) return null;
  if (last.done?.pageRead === false && readyForDeep(d) === false && !at) return blocked(`${d.reason}; its page couldn't be read`, "A run after the wait, or another listing of this VIN that opens");
  const pages = [r.url, ...r.alsoOn.map((a) => a.url)].filter(readsHistory);
  const waits = pages.map((u) => restEnds(i.ledger?.get(listedKey(u)))).filter((t) => t > now.getTime());
  return lacking(d, r, pages.some((u) => canOpen(u, now, i.ledger, i.walled)), waits.length ? Math.min(...waits) : null);
}

/** Offers of the board that need an outcome, with their decision. */
function offers(i: WorkInput, now: Date) {
  const twins = twinsByVin([{ reviewed: i.board }]);
  return i.board.map((r) => {
    const d = decide(r, { now, twins: twins.get(vinOfCar(r)), deep: i.deepOf(r) });
    // A Great price that's already known to be bad news gets its outcome too, so it's never a car nobody can explain.
    const adverse = r.tier === "great" && (d.outcome === "review" || (d.outcome === "excluded" && d.code !== "outside-search" && d.code !== "passed"));
    // Its title is on record and it waits for its deep check, whatever its price ("Have a look"): its place in line is kept too.
    const titled = awaitsLook(r, d, now, i.deepOf(r), twins.get(vinOfCar(r)));
    // Held for its title alone: still looked into (./deep-plan `asksTitle`), so it's in the books like the others.
    const asks = asksTitle(r, d);
    return { r, d, titled, asks, grade: promising(r, d) ?? (asks || leadOffer(r, d) ? ("plausible" as const) : null) ?? (adverse ? ("great" as const) : titled ? ("plausible" as const) : null) };
  });
}

/** The ledger brought up to date with what's stored now. `missing`: promising offers nothing accounts for. */
export function reconcile(i: WorkInput): { items: WorkItem[]; missing: string[] } {
  const now = i.now ?? new Date();
  const iso = now.toISOString();
  const answersOf = answersFor(i.answers);
  const turn = new Set(i.turns.flatMap((t) => listingKeys(t.r)));
  const read = new Set(i.reads.map((x) => listedKey(x.url)));
  const all = offers(i, now);
  const twins = twinsByVin([{ reviewed: i.board }]);
  const open = new Map<string, WorkItem>();
  const closed: WorkItem[] = [];
  for (const x of i.items) {
    if (x.state === "superseded") closed.push(x);
    else open.set(`${x.search}|${x.key}`, x);
  }
  const byVin = new Map<string, Reviewed[]>();
  for (const { r } of all) for (const x of [r, ...(r.merged ?? [])]) { const v = vinOfCar(x); if (v) byVin.set(v, [...(byVin.get(v) ?? []), x]); }
  const quiet = (x: Reviewed) => x.maybeSold || (i.ledger?.get(listedKey(x.url))?.state ?? "listed") !== "listed";
  const known = new Set(i.items.flatMap((x) => (x.vin ? [`${x.vin}|${x.key}`] : [])));
  const out: WorkItem[] = [];
  const missing: string[] = [];
  const used = new Set<string>();
  /** Promising offers still listed: they stay on the list however long ago they were decided (`unaccounted` looks for each). */
  const listed = new Set<string>();
  for (const { r, d, titled, asks, grade } of all) {
    const key = listingKey(r.url);
    const slot = `${r.searchId}|${key}`;
    const prev = open.get(slot);
    if (!grade && !prev) continue;
    used.add(slot);
    const rev = revisionOf(r, d, canOpen(r.url, now, i.ledger));
    const id = `${slot}|${rev}`;
    if (grade) listed.add(id);
    const same = prev?.rev === rev ? prev : undefined;
    if (prev && !same) closed.push({ ...prev, state: "superseded", by: id, changed: iso, next: "Its newer revision" });
    // Its other listings' own places in line are this one's now.
    let toldAt = prev?.told ? prev.price : Infinity;
    const since = prev && WAITING.has(prev.state) ? prev.at : iso;
    let was = prev?.recover;
    for (const k of listingKeys(r).slice(1)) {
      const old = open.get(`${r.searchId}|${k}`);
      if (old && !used.has(`${r.searchId}|${k}`)) {
        used.add(`${r.searchId}|${k}`);
        if (old.told) toldAt = Math.min(toldAt, old.price);
        was ??= old.recover;
        closed.push({ ...old, state: "superseded", by: id, changed: iso, next: "The same car's listing that can be read" });
      }
    }
    const vin = vinOfCar(r) || null;
    const back = !!vin && ((byVin.get(vin) ?? []).some((x) => listingKey(x.url) !== key && quiet(x)) || [...known].some((k) => k.startsWith(`${vin}|`) && k !== `${vin}|${key}`));
    // `own`: the checks that count for this offer, as the plan counts them.
    const own = answersOf(r).filter((a) => a.key === key || a.done?.pageRead === true || ["complete", "against", "open"].includes(deepState(a, r.price, now, r.car.miles, evidenceRev(r, d)).state));
    const running = same?.state === "running" && !i.starting && !!same.lease && Date.parse(same.lease) > now.getTime();
    const say: (Say & { outcome?: Outcome }) | null = !grade || (d.outcome !== "checking" && !titled && !asks)
      ? { state: "done", outcome: d.outcome, why: d.reason, next: d.outcome === "best" ? "Judged again on every look; its check is good for 7 days at this price" : "Judged again if its evidence changes" }
      : running ? { state: "running", why: same!.why, next: same!.next } : stateOf(r, d, i, { turn, read, own, now });
    if (!say) missing.push(id);
    const s = say ?? { state: "blocked" as const, why: `Nothing accounts for it (${d.code})`, next: "None: this is a fault" };
    const last = own[0];
    const item: WorkItem = {
      id, search: r.searchId, key, rev, url: r.url, vin, name: (carName(r.car) || "A car").slice(0, 80), price: r.price,
      grade: grade ?? prev!.grade, via: prev?.via ?? (back ? "recovered" : "new"), state: s.state, ...("outcome" in s && s.outcome ? { outcome: s.outcome } : {}), why: s.why.slice(0, 240), next: s.next.slice(0, 200),
      // Evidence that changes while an offer waits doesn't start its wait again; one that had its answer is in line anew.
      at: same && (WAITING.has(same.state) || !WAITING.has(s.state)) ? same.at : since, changed: same && same.state === s.state && same.why === s.why.slice(0, 240) ? same.changed : iso,
      first: prev?.first ?? prev?.at ?? iso, ...(prev?.ended ? { ended: prev.ended } : {}),
      ...(prev?.started ? { started: prev.started } : {}), ...(prev?.runs ? { runs: prev.runs } : {}),
      ...(running ? { lease: same!.lease } : {}), ...(toldAt <= r.price ? { told: true } : {}),
    };
    const page = i.ledger?.get(listedKey(r.url));
    const rest = restEnds(page);
    const looked = [last?.at, page?.state === "listed" ? page.at : undefined].flatMap((t) => (t && !Number.isNaN(Date.parse(t)) ? [new Date(t).toISOString()] : [])).sort().at(-1);
    const recover = nextRecovery(was, {
      good: ["best", "look"].includes(placeOf({ r, decision: d, deep: i.deepOf(r), others: twins.get(vinOfCar(r)) }, now).section),
      spoke: toldAt < Infinity || !!last, away: d.outcome === "unavailable" || d.code === "offer-stale" || d.code === "not-confirmed", code: d.code, lacks: lacksOf(d), ...(looked ? { last: looked } : {}), ...(rest > now.getTime() ? { retry: new Date(rest).toISOString() } : {}), at: iso,
    });
    if (recover) item.recover = recover;
    if (item.state === "done" || (item.state === "blocked" && last)) item.finished = same?.finished ?? iso;
    out.push(item);
  }
  // A listing no search holds any more: said, not dropped.
  for (const [slot, x] of open) if (!used.has(slot)) out.push(i.cut?.has(x.search) ? (x.state === "done" ? x : { ...x, state: "blocked", why: "Among the saved listings that couldn't be read this time", next: "The next request that reads every saved listing", changed: x.state === "blocked" ? x.changed : iso }) : x.state === "done" && x.outcome === "unavailable" ? x : { ...x, state: "done", outcome: "unavailable", why: "No longer among the cars your searches hold", next: "A listing of it found again puts it back in line", finished: iso, changed: iso, lease: undefined });
  // Evidence that went back to what it was (a price up, then down again) is that same revision, live again: never also
  // kept as superseded, which on the PC's disk took the live one's place (found by the end-to-end run, 2026-12-26).
  const ids = new Set(out.map((x) => x.id));
  const past = closed.reverse().filter((x) => !ids.has(x.id) && !!ids.add(x.id));
  const kept = [...out, ...past.map((x) => ({ ...x, recover: undefined }))].filter((x) => listed.has(x.id) || (x.state !== "superseded" && !!x.recover && now.getTime() - Date.parse(x.changed) < RECOVER_KEEP_MS) || (x.state !== "done" && x.state !== "superseded") || now.getTime() - Date.parse(x.changed) < KEEP_MS || (x.state === "done" && x.outcome === "best"));
  const rank: Record<WorkState, number> = { running: 0, queued: 1, blocked: 2, done: 3, superseded: 4 };
  return { items: kept.sort((a, b) => rank[a.state] - rank[b.state] || Date.parse(b.changed) - Date.parse(a.changed)).slice(0, MAX_ITEMS), missing };
}

/**
 * The end-of-run check, on what the collector really has on disk: each promising offer stored now must have exactly one
 * current item at this very revision. Makes nothing: an offer without one is counted.
 */
export function unaccounted(i: WorkInput): string[] {
  const now = i.now ?? new Date();
  const current = new Map<string, number>();
  for (const x of i.items) if (x.state !== "superseded" && !/^Nothing accounts for it/.test(x.why)) current.set(x.id, (current.get(x.id) ?? 0) + 1);
  return offers(i, now).flatMap(({ r, d, grade }) => {
    if (!grade) return [];
    const id = `${r.searchId}|${listingKey(r.url)}|${revisionOf(r, d, canOpen(r.url, now, i.ledger))}`;
    return current.get(id) === 1 ? [] : [id];
  });
}

export type Tally = {
  /** Different offers (a listing in two searches is one). */
  offers: number; great: number;
  started: number; finished: number; queued: number; running: number;
  /** Waiting on something, by what. */
  blocked: Record<string, number>;
  qualified: number; review: number; excluded: number; unavailable: number; superseded: number;
  /** Minutes from first in line to the check starting, and to its end: the middle one and the worst. */
  toStart: { median: number; worst: number } | null;
  toFinish: { median: number; worst: number } | null;
};
export type WorkCounts = { new: Tally; recovered: Tally; /** Cars looked at to find these. */ analyzed: number; unaccounted: number; overdue: number; /** Cars held only for their title that a dated clean record would free (./review `TITLE_RECORD_ON`, counted while it's off). */ settles?: number; /** Hours the longest-waiting offer in line has waited. */ oldestHours: number | null };

const spread = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const r = (n: number) => Math.round(n * 10) / 10;
  return { median: r(s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2), worst: r(s[s.length - 1]) };
};
/** A blocker in a few words, for the counts: its reason without the dates and prices in it. */
const kind = (x: WorkItem) => x.why.split(/[:;(]/)[0].replace(/["“”]/g, "").trim().slice(0, 60);

export function workCounts(items: WorkItem[], analyzed: number, missing: number, now = new Date()): WorkCounts {
  const tally = (via: WorkItem["via"]): Tally => {
    const mine = items.filter((x) => x.via === via);
    const by = new Map<string, WorkItem>();
    for (const x of mine) if (x.state !== "superseded" && !by.has(x.key)) by.set(x.key, x);
    const cur = [...by.values()];
    const n = (f: (x: WorkItem) => boolean) => cur.filter(f).length;
    const mins = (to: "started" | "ended") => spread(cur.flatMap((x) => (x.runs && x.first && x[to] && Date.parse(x[to]!) >= Date.parse(x.first) ? [(Date.parse(x[to]!) - Date.parse(x.first)) / 60_000] : [])));
    const why: Record<string, number> = {};
    for (const x of cur) if (x.state === "blocked") why[kind(x)] = (why[kind(x)] ?? 0) + 1;
    return {
      offers: cur.length, great: n((x) => x.grade === "great"), started: n((x) => !!x.runs), finished: n((x) => !!x.runs && !!x.finished), queued: n((x) => x.state === "queued"), running: n((x) => x.state === "running"), blocked: why,
      qualified: n((x) => x.outcome === "best"), review: n((x) => x.outcome === "review"), excluded: n((x) => x.outcome === "excluded"), unavailable: n((x) => x.outcome === "unavailable"), superseded: mine.length - mine.filter((x) => x.state !== "superseded").length,
      toStart: mins("started"), toFinish: mins("ended"),
    };
  };
  const waiting = items.filter((x) => x.state === "queued").map((x) => ({ x, ms: now.getTime() - Date.parse(x.at) }));
  return {
    new: tally("new"), recovered: tally("recovered"), analyzed, unaccounted: missing,
    overdue: waiting.filter(({ x, ms }) => ms > OVERDUE_MS[x.grade]).length,
    oldestHours: waiting.length ? Math.round((Math.max(...waiting.map((w) => w.ms)) / 3_600_000) * 10) / 10 : null,
  };
}

// ---- What the collector sends back, cleaned ----

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const when = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
const STATES: WorkState[] = ["queued", "running", "blocked", "done", "superseded"];
const OUTCOMES: Outcome[] = ["unavailable", "excluded", "review", "checking", "best"];

export function cleanWork(raw: unknown): WorkItem[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw.slice(0, MAX_ITEMS) : []).flatMap((v): WorkItem[] => {
    const x = (v ?? {}) as Record<string, unknown>;
    const [id, key, rev, url] = [text(x.id, 400), text(x.key, 300), text(x.rev, 40), text(x.url, 1_000)];
    const at = when(x.at);
    if (!id || !key || !rev || !/^https?:\/\//.test(url) || !at || !Number.isInteger(x.search) || typeof x.price !== "number" || !Number.isFinite(x.price) || !STATES.includes(x.state as WorkState) || seen.has(id)) return [];
    if (id !== `${x.search}|${key}|${rev}`) return [];
    seen.add(id);
    const recover = cleanRecovery(x.recover);
    const [started, finished, lease, first, ended] = [when(x.started), when(x.finished), when(x.lease), when(x.first), when(x.ended)];
    return [{
      id, search: x.search as number, key, rev, url, vin: typeof x.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(x.vin) ? x.vin : null, name: text(x.name, 80) || "A car", price: x.price,
      grade: x.grade === "great" ? "great" : "plausible", via: x.via === "recovered" ? "recovered" : "new", state: x.state as WorkState,
      ...(OUTCOMES.includes(x.outcome as Outcome) ? { outcome: x.outcome as Outcome } : {}), why: text(x.why, 240), next: text(x.next, 200), at, changed: when(x.changed) ?? at,
      ...(first ? { first } : {}), ...(ended ? { ended } : {}),
      ...(started ? { started } : {}), ...(finished ? { finished } : {}), ...(lease ? { lease } : {}), ...(Number.isInteger(x.runs) && Number(x.runs) > 0 ? { runs: Math.min(Number(x.runs), 999) } : {}),
      ...(text(x.by, 400) ? { by: text(x.by, 400) } : {}), ...(x.told === true ? { told: true as const } : {}), ...(recover ? { recover } : {}),
    }];
  });
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v * 10) / 10, 1_000_000) : 0);
const pair = (v: unknown) => {
  const x = v as { median?: unknown; worst?: unknown } | null;
  return x && typeof x === "object" ? { median: num(x.median), worst: num(x.worst) } : null;
};
/** The counts as a run report stores them: numbers and short plain words only. */
export function cleanCounts(raw: unknown): WorkCounts | null {
  const c = raw as Record<string, unknown> | null;
  if (!c || typeof c !== "object") return null;
  const tally = (v: unknown): Tally => {
    const t = (v ?? {}) as Record<string, unknown>;
    const why = Object.entries((t.blocked ?? {}) as Record<string, unknown>).slice(0, 20).map(([k, n]) => [text(k, 60), num(n)] as const).filter(([k]) => k);
    return {
      offers: num(t.offers), great: num(t.great), started: num(t.started), finished: num(t.finished), queued: num(t.queued), running: num(t.running), blocked: Object.fromEntries(why),
      qualified: num(t.qualified), review: num(t.review), excluded: num(t.excluded), unavailable: num(t.unavailable), superseded: num(t.superseded), toStart: pair(t.toStart), toFinish: pair(t.toFinish),
    };
  };
  return { new: tally(c.new), recovered: tally(c.recovered), analyzed: num(c.analyzed), unaccounted: num(c.unaccounted), overdue: num(c.overdue), oldestHours: c.oldestHours == null ? null : num(c.oldestHours), ...(num(c.settles) ? { settles: num(c.settles) } : {}) };
}
