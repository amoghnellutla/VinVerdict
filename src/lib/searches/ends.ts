/**
 * What became of each listing the collector sent, said back to it one by one (2027-01-01): every item of a request gets
 * exactly one code, in the order it was sent, so the PC's coverage report (tools/coverage.py) can prove none was dropped in
 * silence. Codes only, never a word of the ad. Extra fields of the answers: a collector that doesn't know them ignores them.
 *
 *   new, known, saved   saved; "saved" when which of the two it is couldn't be read
 *   near:<why>          kept beside the cars that fit, just outside one limit
 *   out:<why>           ruled out by what it says
 *   room, held, cap     not saved, and nothing against it: no room this run, its older copy couldn't be read, or too many in one request
 *   unread              not a listing, or no price or year on it
 *   same                the same address earlier in this request
 */
import { COLLECT_MAX } from "@/lib/deal/collect";
import { sentCards } from "@/lib/deal/cards";
import type { Reviewed } from "./review";
import { listingKey } from "./run-view";

/** Cards one request is read for (lib/deal/cards `sentCards`). */
const MOST = COLLECT_MAX + 20;

/** "perYear" as "per-year": the PC's codes are lower case. */
export const codeOf = (why: string) => why.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `fate`: the code of each address, as the save worked it out. An address it never reached couldn't be read as a car. */
export function cardEnds(raw: unknown, fate: ReadonlyMap<string, string>): string[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).map((x, k) => {
    if (k >= MOST) return "cap";
    const u = sentCards([x])[0]?.u;
    if (!u) return "unread";
    if (seen.has(u)) return "same";
    seen.add(u);
    return fate.get(u) ?? "unread";
  });
}

/** Why a listing has no typical price to compare with. */
function unpriced(r: Reviewed): string {
  if (r.gone) return "gone";
  if (r.car.miles == null) return "no-miles";
  if (r.car.year == null) return "no-year";
  return "few-similar";
}

/**
 * Whether each listing of a run's report has its price comparison: "compared", "unavailable:<why>", or "failed:not-read" when
 * the review has no row for it. In the order of the report's `fits`, those past what a report holds included.
 */
export function fitEnds(rawFits: unknown, reviewed: Reviewed[], most = 400): string[] {
  const by = new Map<string, Reviewed>();
  const put = (k: string, r: Reviewed) => {
    const had = by.get(k);
    if (!had || (had.typical == null && r.typical != null)) by.set(k, r);
  };
  for (const r of reviewed) for (const u of [r.url, ...r.alsoOn.map((a) => a.url)]) put(listingKey(u), r);
  return (Array.isArray(rawFits) ? rawFits : []).map((f, k) => {
    if (k >= most) return "waiting:left-out-of-report";
    const url = (f as { url?: unknown } | null)?.url;
    const r = typeof url === "string" ? by.get(listingKey(url)) : undefined;
    return !r ? "failed:not-read" : r.typical != null ? "compared" : `unavailable:${unpriced(r)}`;
  });
}

/** The run's listings that are on Best so far now, by the address the run has. */
export function onBoard(fits: { url: string }[], best: Reviewed[]): string[] {
  const keys = new Set(best.flatMap((r) => [r.url, ...r.alsoOn.map((a) => a.url)].map(listingKey)));
  return fits.filter((f) => keys.has(listingKey(f.url))).map((f) => f.url);
}
