/**
 * Where a found car stands on every page that isn't Best so far (the owner, 2026-12-26: no page praises a car the
 * shared decision hasn't cleared). Nothing is decided here: each standing is the board's own decision
 * (lib/searches/eligibility `decide`, read by app/searches/load.ts). A page that has read more than the board (a
 * dealer's page, a new web search) runs the same `decide` on its own rows, which can only hold a car back. Pure.
 */
import { held, withPolicy } from "@/lib/profile/decide";
import type { BuyerPolicy } from "@/lib/profile/policy";
import { decideAll, type BoardContext, type DeepOf, type Grouped } from "./best";
import type { BoardItem, BoardView } from "./board-view";
import { listingKeys } from "./deep-lookup";
import type { Decision, Outcome } from "./eligibility";
import { cleanTitleFrom, VIN_MATCH_TEXT, type Reviewed } from "./review";
import { listingKey } from "./run-view";

export type Standing = {
  best: boolean;
  /** Its place on Best so far, 0 first; null when it isn't there. */
  rank: number | null;
  /** "Waiting on a check", "Needs review"... */
  status: string;
  /** The first thing that holds it (a pick: its dated history and title). */
  reason: string;
  /** The title and who says so, as the decision words it; null when it wasn't decided. */
  title: string | null;
  accident: string | null;
  next: string | null;
};

export type Board = { items: BoardItem[]; deepOf: DeepOf; now: Date; rules: BoardContext["rules"]; view: BoardView; policy?: BuyerPolicy | null };

const STATUS: Record<Outcome, string> = { best: "On Best so far", review: "Needs review", checking: "Waiting on a check", excluded: "Excluded", unavailable: "May be gone" };
/** The board's order for one car's several rows (lib/searches/best `boardGroups`). */
const RANK: Record<Outcome, number> = { best: 0, review: 1, checking: 2, excluded: 3, unavailable: 4 };
/** The worse of two readings of one row wins. */
const SEVERITY: Record<Outcome, number> = { best: 0, checking: 1, review: 2, excluded: 3, unavailable: 3 };

const from = (d: Decision, rank: number | null = null): Standing => ({ best: d.outcome === "best", rank, status: STATUS[d.outcome], reason: d.reason, title: d.title.text, accident: d.accident.text, next: d.action });
const notChecked = (reason: string): Standing => ({ best: false, rank: null, status: "Not checked", reason, title: null, accident: null, next: null });
export const BOARD_UNREAD = "Best so far couldn't be read just now";

function standingOf(x: Grouped, view: BoardView): Standing {
  if (x.decision.outcome !== "best") return from(x.decision);
  const vin = (x.r.vin ?? x.r.car.vin ?? listingKey(x.r.url)).toUpperCase();
  const at = view.picks.findIndex((p) => p.key === vin);
  return from(x.decision, at < 0 ? view.picks.length : at);
}

/** One search's page: every row's standing, by its id. `board`: null when it couldn't be read. */
export function standingsFor(o: { board: Board | null; search: { id: number; name: string; active: boolean }; rows: Reviewed[] }): Record<number, Standing> {
  const { board, search, rows } = o;
  if (!board) return Object.fromEntries(rows.map((r) => [r.id, notChecked(BOARD_UNREAD)]));
  const every = board.view.groups.every;
  const covered = board.items.some((i) => i.search.id === search.id);
  const none = notChecked(!search.active ? "This search is paused, so Best so far doesn't check its cars" : covered ? "Best so far hasn't checked this listing yet" : "Best so far didn't read this search (it reads your first five active ones)");
  const byId = new Map<number, Grouped[]>();
  const byKey = new Map<string, Grouped[]>();
  for (const x of every) {
    byId.set(x.r.id, [...(byId.get(x.r.id) ?? []), x]);
    for (const k of listingKeys(x.r)) byKey.set(k, [...(byKey.get(k) ?? []), x]);
  }
  // This search's own decision first (his limits differ by search), else as the board picks one of a car's rows.
  const pick = (xs: Grouped[]) => xs.find((x) => x.search.id === search.id) ?? [...xs].sort((a, b) => RANK[a.decision.outcome] - RANK[b.decision.outcome])[0];
  // Under the buyer policy a car's cost at home is worked out against every search's cars, on the board alone: this page's row
  // of the same listing at the same price is judged with that figure, not held back for lacking one.
  const costs = new Map(every.flatMap((x) => (x.r.buyer?.money ? [[`${listingKey(x.r.url)} ${x.r.price}`, x.r.buyer] as const] : [])));
  const priced = rows.map((r) => {
    const its = r.buyer && !r.buyer.money ? costs.get(`${listingKey(r.url)} ${r.price}`) : undefined;
    return its ? { ...r, buyer: { ...r.buyer!, money: its.money, yearly: its.yearly } } : r;
  });
  // The same decision on this page's own rows, beside the board's (so the car's other listings still count).
  const here = decideAll([...board.items, { search: { id: -1, name: search.name }, reviewed: priced }], board.deepOf, withPolicy(board.policy, { now: board.now, rules: board.rules })).slice(-rows.length || Infinity);
  return Object.fromEntries(
    rows.map((r, i) => {
      const x = pick(byId.get(r.id) ?? listingKeys(r).flatMap((k) => byKey.get(k) ?? []));
      const mine = held(board.policy, here[i].decision);
      if (!x) return [r.id, mine.outcome === "best" ? none : from(mine)];
      return [r.id, SEVERITY[mine.outcome] > SEVERITY[x.decision.outcome] ? from(mine) : standingOf(x, board.view)];
    }),
  );
}

/** The board's row for a listing's address: his searches can hold it more than once, the best-placed one speaks. */
export function rowAt(board: Board, url: string): Grouped | null {
  const key = listingKey(url);
  return board.view.groups.every.filter((y) => listingKeys(y.r).includes(key)).sort((a, b) => RANK[a.decision.outcome] - RANK[b.decision.outcome])[0] ?? null;
}

/** A listing known only by its address (a phone note, a kept report): the board's decision on its car, or null when no search holds it now. */
export function standingAt(board: Board, url: string): Standing | null {
  const x = rowAt(board, url);
  return x ? standingOf(x, board.view) : null;
}

/** Why the car at an address isn't recommended now, or null when it's on Best so far. */
export function heldAt(board: Board | null, url: string): string | null {
  if (!board) return BOARD_UNREAD;
  const s = standingAt(board, url);
  return s ? (s.best ? null : s.reason) : "It's no longer among the cars your active searches have found";
}

/** Bad news the board knows about a listing's car now, or null: what a "To check" note already sent couldn't say yet. */
export function badNewsAt(board: Board | null, url: string): string | null {
  const s = board && standingAt(board, url);
  return s && (s.status === STATUS.review || s.status === STATUS.excluded) ? s.reason : null;
}

/** `level` "note": a fact with no verdict in it. */
export type ShownFlag = { level: "stop" | "check" | "good" | "note"; text: string };

/** A clean title as who says it: the decision's words, else by where the claim came from. */
export const titleSaid = (r: Reviewed, s: Standing): string =>
  s.title ?? { you: "Clean title: your own history check", carfax: "Clean title, by Carfax through the dealer feed", listing: "The seller says clean title, not on record", none: "Title not confirmed" }[cleanTitleFrom(r) ?? "none"];

/** A car's flags: the good ones are only facts until its decision is Best, and a clean title always names who says it. */
export function flagsShown(r: Reviewed, s: Standing): ShownFlag[] {
  const out = r.flags.map((f): ShownFlag => ({ level: f.level === "good" && !s.best ? "note" : f.level, text: f.text === "Clean title stated" ? titleSaid(r, s) : f.text }));
  return out.filter((f, i) => out.findIndex((x) => x.text === f.text) === i);
}

/** The page's own free check in words. "Nothing serious" is said only of a pick: for any other car, just what was read. */
export function checkShown(r: Reviewed, s: Standing): { level: "ok" | "ask" | "stop"; text: string } | null {
  if (!r.check) return null;
  if (s.best || r.check.level === "stop") return { level: r.check.level, text: r.check.text };
  const n = r.check.recalls;
  const recalls = n ? `${n} recall${n === 1 ? "" : "s"} for the ${r.car.year} model year: ask the dealer which are done, or check by VIN` : null;
  const vin = r.flags.some((f) => f.text === VIN_MATCH_TEXT) ? null : !(r.vin ?? r.car.vin) ? "Ask for the VIN to check its history" : r.check.level === "ask" ? "Its VIN couldn't be checked with NHTSA just now (reload later)" : null;
  const text = [vin, recalls].filter(Boolean).join(". ");
  return text ? { level: "ask", text } : null;
}
