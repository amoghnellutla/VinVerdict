/**
 * What "Have a look" does with the cars it was given (components/searches/LookBoard): which are listed, in what order,
 * and what happens to them when the page is read again under him. It never judges a car: the server did (./look-types). Pure.
 */
import type { LookRow, LookView } from "./look-types";
import type { Section } from "./place";

export const SECTION_TEXT: Record<Section, string> = {
  best: "Best so far", look: "Have a look", waiting: "Waiting for a better price", investigating: "Still investigating", excluded: "Excluded",
};

export type LookFilter = "titled" | "clean" | "private";
/** "Documented clean title" reaches past "Have a look" to every price; the others narrow what's listed. */
export const FILTER_TEXT: Record<LookFilter, string> = { titled: "Documented clean title, any price", clean: "No accidents on record", private: "Private seller" };
const PASS: Record<LookFilter, (r: LookRow) => boolean> = { titled: (r) => r.titled, clean: (r) => r.cleanHistory, private: (r) => r.privateSeller };
export const FILTERS = Object.keys(FILTER_TEXT) as LookFilter[];

export type LookSort = "default" | "price" | "delivered" | "miles" | "mpg" | "new";
export const SORT_TEXT: Record<LookSort, string> = { default: "Best match", price: "Cash price", delivered: "Cost at home (estimate)", miles: "Mileage", mpg: "MPG", new: "Newest" };
export const SORTS = Object.keys(SORT_TEXT) as LookSort[];
/** Smallest first; null when it isn't known. The default is the order the server gave. */
const BY: Record<Exclude<LookSort, "default">, (r: LookRow) => number | null> = {
  price: (r) => r.sort.price,
  delivered: (r) => r.sort.delivered,
  miles: (r) => r.sort.miles,
  mpg: (r) => (r.sort.mpg == null ? null : -r.sort.mpg),
  new: (r) => -Date.parse(r.sort.found),
};

/** Every key in the chosen order: unknown values last, ties in the order given. */
function orderOf(rows: LookRow[], sort: LookSort): string[] {
  if (sort === "default") return rows.map((r) => r.key);
  const value = new Map(rows.map((r) => { const v = BY[sort](r); return [r.key, v == null || Number.isNaN(v) ? Infinity : v]; }));
  return rows.map((r) => r.key).sort((a, b) => { const x = value.get(a)!, y = value.get(b)!; return x === y ? 0 : x - y; });
}

/** How he left the board: all that's kept in the tab (keys and choices, nothing about a car). */
export type LookPrefs = { filters: LookFilter[]; sort: LookSort; open: string | null; all: boolean; waiting: boolean };
export const START: LookPrefs = { filters: [], sort: "default", open: null, all: false, waiting: false };

/** What the tab's storage held, with anything it couldn't have written left out. */
export function readPrefs(raw: string | null): LookPrefs {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Record<keyof LookPrefs, unknown>> | null;
    if (!v || typeof v !== "object") return START;
    return {
      filters: FILTERS.filter((f) => Array.isArray(v.filters) && v.filters.includes(f)),
      sort: SORTS.find((s) => s === v.sort) ?? START.sort,
      open: typeof v.open === "string" ? v.open : null,
      all: v.all === true,
      waiting: v.waiting === true,
    };
  } catch {
    return START;
  }
}

export type Part = "main" | "waiting";
/** Which list a car is in now, or null for neither. With the title filter on, the cars waiting for a price are in the main one. */
export function partOf(r: LookRow, filters: LookFilter[]): Part | null {
  if (r.section === "excluded" || !filters.every((f) => PASS[f](r))) return null;
  if (filters.includes("titled") || r.section === "look") return "main";
  return r.section === "waiting" ? "waiting" : null;
}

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

/** The list as first read, and again whenever he picks a filter or a sort. */
export const listOf = (view: LookView, sort: LookSort): LookList => ({ view, order: { main: orderOf(view.rows, sort), waiting: orderOf(view.rows, "default") }, gone: [], added: 0, said: "" });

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

/**
 * The page was read again. A car that isn't listed any more goes at once, with the reason in its place. While a row is
 * open the others keep their order and new ones go last; with none open, the new order is taken.
 */
export function refreshed(prev: LookList, view: LookView, p: LookPrefs): LookList {
  const seen = (r: LookRow | undefined): Part | null => {
    const part = r ? partOf(r, p.filters) : null;
    return part === "waiting" && !p.waiting ? null : part;
  };
  const now = new Map(view.rows.map((r) => [r.key, r]));
  const old = new Map(prev.view.rows.map((r) => [r.key, r]));
  const left = prev.view.rows.flatMap((r): Gone[] => {
    const part = seen(r);
    const next = now.get(r.key);
    if (!part || (next && partOf(next, p.filters) === part)) return [];
    const why = !next ? view.left[r.key] ?? "It isn't in the latest results" : next.section !== r.section ? `It's under "${SECTION_TEXT[next.section]}" now` : "It doesn't match your filters any more";
    return [{ key: r.key, name: r.name, why, report: r.report, part }];
  });
  const open = p.open !== null && seen(old.get(p.open)) !== null;
  const back = (g: Gone) => { const r = now.get(g.key); return !!r && partOf(r, p.filters) === g.part; };
  const gone = [...(open ? prev.gone.filter((g) => !back(g) && !left.some((x) => x.key === g.key)) : []), ...left];
  const fresh = view.rows.filter((r) => !old.has(r.key) && partOf(r, p.filters) === "main").length;
  const next = listOf(view, p.sort);
  const place = (part: Part) => (open ? held : withGone)(prev.order[part], next.order[part], new Set(gone.filter((g) => g.part === part).map((g) => g.key)));
  return {
    view,
    order: { main: place("main"), waiting: place("waiting") },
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
