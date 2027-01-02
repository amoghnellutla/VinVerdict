/**
 * A PC collector run's report, as stored and shown on the Auto search page (Amogh, 2026-12-09: "needs to be automated
 * and easily shown to me automatically"): every search page it read (linked, with listings read / fit / new) and every
 * listing that fit (linked). The collector sends it; `cleanRun` keeps only well-formed fields (short plain text, https
 * links, whole numbers, capped lists), so nothing else can ride along. Pure.
 */

import { cleanDeepList, type DeepResult } from "./deep-result";
import { cleanLedger, type ListedEntry } from "./listed";
import { cleanRecoverRows, RECOVER_ROOM, type RecoverRow } from "./recover";
import { cleanCounts, type WorkCounts } from "./work";
import { cleanReport } from "@/lib/buyer-report/clean";
import type { BuyerReport } from "@/lib/buyer-report/report";
import { cleanCoverage, type RunCoverage } from "@/lib/profile/coverage";
import { cleanDays, fitDays, type ChoiceDay } from "@/lib/patient/history";
import { cleanLanes, type RunLanes } from "./run-lanes";

/** `error`: what went wrong reading the page (shown so a blocked or logged-out site is noticed), else absent. */
export type RunPage = { search: string; searchId: number | null; where: string; url: string | null; read: number; fit: number; added: number; error?: string };

/**
 * A Facebook page read while Facebook was logged out in the collector's browser (the collector's FB_LOGGED_OUT_PAGE):
 * it read, but only the first 24 listings, with a log-in box where more would load (Dec 15: every run's Facebook pages).
 */
export const loggedOutPage = (p: Pick<RunPage, "where" | "error">) => p.where.startsWith("Facebook") && !!p.error && /logged out/i.test(p.error);
export type RunFit = { url: string; label: string; where: string; search: string };
/**
 * `deep`: the deep checks the collector asked for during the run (lib/searches/deep-result), absent on older runs.
 * `listed`: the collector's ledger of listing pages it re-opened (lib/searches/listed), gone ones first, absent on older runs.
 */
export type CollectorRun = { at: string; pages: RunPage[]; fits: RunFit[]; deals: number; deep?: DeepResult[]; listed?: ListedEntry[]; /** What became of the cars held after an alert (./recover). */ recover?: RecoverRow[]; reports?: BuyerReport[]; /** What the nationwide search covered (lib/profile/coverage); absent when it's off. */ coverage?: RunCoverage; /** What each search covered, in counts (./run-lanes); absent from an older collector. */ lanes?: RunLanes; /** Pages sent past what a report holds (only said when there were). */ pagesLeft?: number; /** The work ledger's counts at the end of the run (lib/searches/work). */ work?: WorkCounts; /** What could really be bought each day (lib/patient/history), carried by the PC from run to run. */ choices?: ChoiceDay[]; /** "work": deep checks between two searches, no page searched. */ kind?: "work" };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(100_000, Math.floor(v)) : 0);
const url = (v: unknown) => {
  if (typeof v !== "string" || v.length > 1_000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

/** The run's listings that fit, as sent (also the deep check's request): linked, capped. */
export function cleanFits(raw: unknown): RunFit[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 400).flatMap((x) => {
    const f = x as Record<string, unknown>;
    const u = url(f?.url);
    return u ? [{ url: u, label: text(f.label, 140) || u, where: text(f.where, 60), search: text(f.search, 80) }] : [];
  });
}

/** `recover`: the held cars' records, from the work list that comes with the report. */
export function cleanRun(raw: unknown, now = new Date(), recover: RecoverRow[] | null = null): CollectorRun | null {
  const r = raw as { pages?: unknown; fits?: unknown; deals?: unknown; deep?: unknown; listed?: unknown; reports?: unknown; workCounts?: unknown; kind?: unknown; choices?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.pages)) return null;
  const pages: RunPage[] = r.pages.slice(0, PAGES_KEPT).flatMap((x) => {
    const p = x as Record<string, unknown>;
    const where = text(p?.where, 60);
    const error = text(p.error, 120);
    return where ? [{ search: text(p.search, 80), searchId: Number.isInteger(p.searchId) ? (p.searchId as number) : null, where, url: url(p.url), read: int(p.read), fit: int(p.fit), added: int(p.new ?? p.added), ...(error ? { error } : {}) }] : [];
  });
  const fits = cleanFits(r.fits);
  const coverage = cleanCoverage((r as { coverage?: unknown }).coverage, now);
  if (!pages.length) return null;
  let deep = cleanDeepList(r.deep);
  // The nationwide search opens far more listings: more of its ledger is kept, so a car taken down stays off.
  const listed = cleanLedger(r.listed, coverage ? 250 : 150);
  const work = cleanCounts(r.workCounts);
  // The oldest answers past the newest 10 go first when the report would come near the row's limit (see below).
  const room = RUN_ROOM - JSON.stringify([pages, fits, listed, ...(coverage ? [coverage] : [])]).length;
  while (deep.length > 10 && JSON.stringify(deep).length > room) deep = deep.slice(0, -1);
  const choices = fitDays(cleanDays(r.choices));
  const lanes = r.kind === "work" ? null : cleanLanes((r as { lanes?: unknown }).lanes, now);
  const run: CollectorRun = { at: now.toISOString(), pages, fits, deals: int(r.deals), ...(coverage ? { coverage } : {}), ...(lanes ? { lanes } : {}), ...(coverage && r.pages.length > PAGES_KEPT ? { pagesLeft: r.pages.length - PAGES_KEPT } : {}), ...(choices.length ? { choices } : {}), ...(deep.length ? { deep } : {}), ...(listed.length ? { listed } : {}),  ...(work ? { work } : {}), ...(r.kind === "work" ? { kind: "work" as const } : {}) };
  // The last few buyer reports (deep check v2), newest first, only while the whole report stays well inside the stored
  // row's 200 KB limit: a run report over it isn't saved at all, so a report never costs the run.
  const reports: BuyerReport[] = [];
  let size = JSON.stringify(run).length;
  for (const x of Array.isArray(r.reports) ? r.reports.slice(0, REPORTS_KEPT) : []) {
    const rep = cleanReport(x);
    if (!rep) continue;
    const n = JSON.stringify(rep).length;
    if (size + n > RUN_ROOM) break;
    reports.push(rep);
    size += n;
  }
  // The held cars' records come last, in their own small room: they never cost the run a deep check's answer or a report.
  const held = cleanRecoverRows(recover ?? []);
  while (held.length && (JSON.stringify(held).length > RECOVER_ROOM || size + JSON.stringify(held).length > RUN_ROOM + RECOVER_ROOM)) held.pop();
  // Kept when it is empty too: "nothing is held" is this run's answer, not an older run's.
  if (recover) run.recover = held;
  if (!reports.length) return run;
  // A deep check is complete only once its report is where he can read it (lib/searches/deep-complete): these are.
  const here = new Set(reports.map((x) => `${x.key} ${x.at} ${x.by}`));
  const kept = deep.map((d) => (d.report && here.has(`${d.key} ${d.at} ${d.by}`) ? { ...d, report: { ...d.report, saved: true } } : d));
  return { ...run, ...(kept.length ? { deep: kept } : {}), reports };
}

/** Buyer reports a run report carries at most (the collector sends the newest 3, and any the inbox doesn't have), and the characters the whole run report may come to with them. */
export const REPORTS_KEPT = 8;
const RUN_ROOM = 150_000;
/** Pages a stored run lists. The collector puts the nationwide search's many pages in `coverage` and sends only a line per source. */
export const PAGES_KEPT = 150;
