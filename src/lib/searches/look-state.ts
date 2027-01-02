/**
 * What "Have a look" does with the cars it was given (components/searches/LookBoard): which list each is in, in what
 * order, and what happens to them when the page is read again under him. It never judges a car: the server did
 * (./look-types). Pure.
 */
import { SENT, type LookRow, type LookView } from "./look-types";
import type { Section } from "./place";

export const SECTION_TEXT: Record<Section, string> = {
  best: "Best so far", look: "Have a look", waiting: "Waiting for a better price", investigating: "Still investigating", excluded: "Excluded",
};

export type LookFilter = "titled" | "clean" | "private";
/** They narrow every list alike. No car is only reachable with one on. */
export const FILTER_TEXT: Record<LookFilter, string> = { titled: "Clean title on record", clean: "No accidents reported", private: "Private seller" };
const PASS: Record<LookFilter, (r: LookRow) => boolean> = { titled: (r) => r.titled, clean: (r) => r.cleanHistory, private: (r) => r.privateSeller };
export const FILTERS = Object.keys(FILTER_TEXT) as LookFilter[];

export type LookSort = "default" | "miles" | "cost" | "delivered" | "mpg" | "new" | "clean";
export const SORT_TEXT: Record<LookSort, string> = {
  default: "Lower miles + good price", miles: "Fewest miles", cost: "Lowest price with fees", delivered: "Cost at home (estimate)", mpg: "MPG", new: "Newest", clean: "Confirmed history",
};
export const SORTS = Object.keys(SORT_TEXT) as LookSort[];
/** Smallest first; null when it isn't known. The default is the order the server gave. */
const BY: Record<Exclude<LookSort, "default">, (r: LookRow) => number | null> = {
  miles: (r) => r.sort.miles,
  cost: (r) => r.sort.cost,
  delivered: (r) => r.sort.delivered,
  mpg: (r) => (r.sort.mpg == null ? null : -r.sort.mpg),
  new: (r) => -Date.parse(r.sort.found),
  clean: (r) => (r.cleanHistory ? 0 : r.check === "done" ? 1 : 2),
};

/** Every key in the chosen order: unknown values last, ties in the order given. */
function orderOf(rows: LookRow[], sort: LookSort): string[] {
  if (sort === "default") return rows.map((r) => r.key);
  const value = new Map(rows.map((r) => { const v = BY[sort](r); return [r.key, v == null || Number.isNaN(v) ? Infinity : v]; }));
  return rows.map((r) => r.key).sort((a, b) => { const x = value.get(a)!, y = value.get(b)!; return x === y ? 0 : x - y; });
}

/**
 * The lists, from the top. A car is in one of them at most.
 *  - main         verified, under 200,000 miles; `high` the verified ones over it
 *  - pending      no accidents reported, something else missing; `pendingHigh` the ones over 200,000
 *  - first        "Check these first", when nothing is verified; taken out of the next one
 *  - unconfirmed  nobody has confirmed the history; `unpriced` the ones too few cars compare with, `worn` the ones over 200,000
 *  - noprice      the ad's number can't be the price (a down payment), so nobody knows what it costs
 *  - waiting      costs too much for now
 */
export type Part = "main" | "high" | "pending" | "pendingHigh" | "first" | "unconfirmed" | "unpriced" | "noprice" | "worn" | "waiting";
export const PARTS: Part[] = ["main", "high", "pending", "pendingHigh", "first", "unconfirmed", "unpriced", "noprice", "worn", "waiting"];
export const PART_TEXT: Record<Part, string> = {
  main: "Have a look", high: "Higher mileage", pending: "No accidents reported · other checks pending", pendingHigh: "Higher mileage", first: "Check these first",
  unconfirmed: "History unconfirmed", unpriced: "Price not judged yet", noprice: "Price not stated", worn: "Higher mileage", waiting: SECTION_TEXT.waiting,
};

/** How he left the board: all that's kept in the tab (keys and choices, nothing about a car). `shown`: the lists he opened. */
export type LookPrefs = { filters: LookFilter[]; sort: LookSort; open: string | null; all: boolean; shown: Part[] };
export const START: LookPrefs = { filters: [], sort: "default", open: null, all: false, shown: ["pending", "unconfirmed", "unpriced"] };
/** Goes up when what's stored means something else. Version 1 (to 2027-01-01) had no number, a "Cash price" sort and a filter that changed which cars were listed. Since version 3 the two small groups start open, with the cars too few others compare with. */
const VERSION = 3;
const OLD_SORT: Record<string, LookSort> = { price: "cost" };

export const writePrefs = (p: LookPrefs): string => JSON.stringify({ v: VERSION, ...p });
/** What the tab's storage held, with anything it couldn't have written left out. From an older version his sort is kept under its new name; its filters, which meant something else, aren't. */
export function readPrefs(raw: string | null): LookPrefs {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Record<keyof LookPrefs | "v" | "waiting", unknown>> | null;
    if (!v || typeof v !== "object") return START;
    const old = v.v === undefined;
    if (!old && v.v !== VERSION) return START;
    return {
      filters: old ? [] : FILTERS.filter((f) => Array.isArray(v.filters) && v.filters.includes(f)),
      sort: SORTS.find((s) => s === (old && typeof v.sort === "string" ? OLD_SORT[v.sort] ?? v.sort : v.sort)) ?? START.sort,
      open: typeof v.open === "string" ? v.open : null,
      all: v.all === true,
      shown: old ? [...START.shown, ...(v.waiting === true ? ["waiting" as const] : [])] : PARTS.filter((p) => Array.isArray(v.shown) && v.shown.includes(p)),
    };
  } catch {
    return START;
  }
}

/** Which list a car is in now, or null for none. */
export function partOf(r: LookRow, filters: LookFilter[]): Part | null {
  if (!filters.every((f) => PASS[f](r))) return null;
  if (r.section === "look") return r.high ? "high" : "main";
  if (r.section === "waiting") return "waiting";
  if (r.group === "pending") return r.high ? "pendingHigh" : "pending";
  if (r.group === "unconfirmed") return r.first ? "first" : r.noPrice ? "noprice" : r.high ? "worn" : r.unpriced ? "unpriced" : "unconfirmed";
  return null;
}
/**
 * The view with the first cars of each list, and how many each list has: what the page is drawn from at once, while the whole
 * view follows in the same answer (2027-01-02: with 700 cars the page waited for more than a megabyte of them). The very
 * same view when it's short.
 */
export function firstRows(view: LookView): LookView {
  if (view.rows.length <= 4 * SENT) return view;
  const sizes: Partial<Record<Part, number>> = {};
  const built = new Date(view.builtAt);
  const sent = new Map<Part, number>();
  const rows = view.rows.filter((r) => {
    const p = partOf(r, []);
    if (!p) return false;
    if (isLive(r, built)) sizes[p] = (sizes[p] ?? 0) + 1;
    sent.set(p, (sent.get(p) ?? 0) + 1);
    return sent.get(p)! <= SENT;
  });
  return { ...view, rows, sizes };
}
/** Lists always in sight. The others count as seen once he opens them. */
const IN_SIGHT = new Set<Part>(["main", "first", "pending"]);

/** A car that was listed and isn't now: its line stays where it was, with why. */
export type Gone = { key: string; name: string; why: string; report: string; part: Part };
export type LookList = {
  view: LookView;
  order: Record<Part, string[]>;
  gone: Gone[];
  /** New cars put at the end, so an open row didn't move. */
  added: number;
  /** What a screen reader is told about the change. */
  said: string;
};

const each = (f: (p: Part) => string[]) => Object.fromEntries(PARTS.map((p) => [p, f(p)])) as Record<Part, string[]>;
/** The list as first read, and again whenever he picks a filter or a sort. What to check first and the price watch keep their own order. */
export const listOf = (view: LookView, sort: LookSort): LookList => {
  const [own, his] = [orderOf(view.rows, "default"), orderOf(view.rows, sort)];
  return { view, order: each((p) => (p === "waiting" || p === "first" ? own : his)), gone: [], added: 0, said: "" };
};

/** The new order, with each car that left still in its place: after the car it came after. */
function withGone(prev: string[], next: string[], gone: Set<string>): string[] {
  const out = next.filter((k) => !gone.has(k));
  let after: string | null = null;
  for (const k of prev) {
    if (gone.has(k)) out.splice(after === null ? 0 : out.indexOf(after) + 1, 0, k);
    if (out.includes(k)) after = k;
  }
  return out;
}

/** The old order, less what isn't there any more, then what's new. */
function held(prev: string[], next: string[], gone: Set<string>): string[] {
  const now = new Set(next);
  const had = new Set(prev);
  return [...prev.filter((k) => now.has(k) || gone.has(k)), ...next.filter((k) => !had.has(k))];
}

/** Where a car went, in the words of its list. */
const wentTo = (r: LookRow): string => {
  const p = partOf(r, []);
  return `It's under "${p ? PART_TEXT[p] : SECTION_TEXT[r.section]}" now`;
};

/**
 * The page was read again. A car that isn't listed any more goes at once, with the reason in its place. While a row is
 * open the others keep their order and new ones go last; with none open, the new order is taken.
 */
export function refreshed(prev: LookList, view: LookView, p: LookPrefs): LookList {
  // The rest of the same cars arrived: none of them is news.
  if (prev.view.sizes) return listOf(view, p.sort);
  const seen = (r: LookRow | undefined): Part | null => {
    const part = r ? partOf(r, p.filters) : null;
    return part && !IN_SIGHT.has(part) && !p.shown.includes(part) ? null : part;
  };
  const latest = new Map(view.rows.map((r) => [r.key, r]));
  const old = new Map(prev.view.rows.map((r) => [r.key, r]));
  const left = prev.view.rows.flatMap((r): Gone[] => {
    const part = seen(r);
    const next = latest.get(r.key);
    const now = next ? partOf(next, p.filters) : null;
    // Overtaken in "Check these first", it's still listed just below: no news, unless he was reading it.
    if (!part || now === part || (now && p.open !== r.key && ((part === "first" && now === "unconfirmed") || (part === "unconfirmed" && now === "first")))) return [];
    const why = !next ? view.left[r.key] ?? "It isn't in the latest results" : partOf(next, []) !== partOf(r, []) ? wentTo(next) : "It doesn't match your filters any more";
    return [{ key: r.key, name: r.name, why, report: r.report, part }];
  });
  const open = p.open !== null && seen(old.get(p.open)) !== null;
  const back = (g: Gone) => { const r = latest.get(g.key); return !!r && partOf(r, p.filters) === g.part; };
  const gone = [...(open ? prev.gone.filter((g) => !back(g) && !left.some((x) => x.key === g.key)) : []), ...left];
  const fresh = view.rows.filter((r) => !old.has(r.key) && partOf(r, p.filters) === "main").length;
  const next = listOf(view, p.sort);
  const place = (part: Part) => (open ? held : withGone)(prev.order[part], next.order[part], new Set(gone.filter((g) => g.part === part).map((g) => g.key)));
  return {
    view,
    order: each(place),
    gone,
    added: open ? fresh : 0,
    said: [
      ...left.slice(0, 3).map((g) => `${g.name} left the list. ${g.why}.`),
      left.length > 3 ? `${left.length - 3} more left the list.` : "",
      fresh ? `${fresh} new car${fresh === 1 ? "" : "s"}${open ? " at the end of the list" : ""}.` : "",
    ].filter(Boolean).join(" "),
  };
}

export const STALE = "Not confirmed lately";
/** Shown until its own time runs out on this clock; a time that can't be read is over. */
export const isLive = (r: LookRow, now: Date): boolean => now.getTime() < Date.parse(r.until);

export type Entry = { key: string; row: LookRow } | { key: string; row: null; gone: Gone };
/** One list, in order: its cars, and a line for each that left or hasn't been confirmed lately. */
export function entriesOf(l: LookList, filters: LookFilter[], part: Part, now: Date): Entry[] {
  const rows = new Map(l.view.rows.map((r) => [r.key, r]));
  const gone = new Map(l.gone.filter((g) => g.part === part).map((g) => [g.key, g]));
  return l.order[part].flatMap((key): Entry[] => {
    const g = gone.get(key);
    if (g) return [{ key, row: null, gone: g }];
    const row = rows.get(key);
    if (!row || partOf(row, filters) !== part) return [];
    return [isLive(row, now) ? { key, row } : { key, row: null, gone: { key, name: row.name, why: STALE, report: row.report, part } }];
  });
}
export const carsIn = (list: Entry[]): number => list.filter((e) => e.row).length;

/** The first `n` cars, and the lines between them. */
export function firstOf(list: Entry[], n: number): Entry[] {
  let cars = 0;
  const end = list.findIndex((e) => e.row && ++cars === n);
  return end < 0 ? list : list.slice(0, end + 1);
}

/** What he just saved about a watch, and the watch the page had then. */
export type Saved = { on: boolean; over: string | null };
/** His save stands until the page's own answer changes; then that does. `stopped`: he just stopped it, so it can be undone. */
export function watchShown(saved: Saved | null, watch: LookRow["watch"]): { on: boolean; stopped: boolean } {
  const on = saved && saved.over === (watch?.at ?? null) ? saved.on : !!watch;
  return { on, stopped: !on && saved?.on === false };
}
