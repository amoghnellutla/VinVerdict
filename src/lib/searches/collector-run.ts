/**
 * A PC collector run's report, as stored and shown on the Auto search page (Amogh, 2026-12-09: "needs to be automated
 * and easily shown to me automatically"): every search page it read (linked, with listings read / fit / new) and every
 * listing that fit (linked). The collector sends it; `cleanRun` keeps only well-formed fields (short plain text, https
 * links, whole numbers, capped lists), so nothing else can ride along. Pure.
 */

import { cleanDeepList, type DeepResult } from "./deep-result";
import { cleanLedger, type ListedEntry } from "./listed";
import { cleanReport } from "@/lib/buyer-report/clean";
import type { BuyerReport } from "@/lib/buyer-report/report";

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
export type CollectorRun = { at: string; pages: RunPage[]; fits: RunFit[]; deals: number; deep?: DeepResult[]; listed?: ListedEntry[]; reports?: BuyerReport[] };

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

export function cleanRun(raw: unknown, now = new Date()): CollectorRun | null {
  const r = raw as { pages?: unknown; fits?: unknown; deals?: unknown; deep?: unknown; listed?: unknown; reports?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.pages)) return null;
  const pages: RunPage[] = r.pages.slice(0, 150).flatMap((x) => {
    const p = x as Record<string, unknown>;
    const where = text(p?.where, 60);
    const error = text(p.error, 120);
    return where ? [{ search: text(p.search, 80), searchId: Number.isInteger(p.searchId) ? (p.searchId as number) : null, where, url: url(p.url), read: int(p.read), fit: int(p.fit), added: int(p.new ?? p.added), ...(error ? { error } : {}) }] : [];
  });
  const fits = cleanFits(r.fits);
  if (!pages.length) return null;
  const deep = cleanDeepList(r.deep);
  const listed = cleanLedger(r.listed);
  const run: CollectorRun = { at: now.toISOString(), pages, fits, deals: int(r.deals), ...(deep.length ? { deep } : {}), ...(listed.length ? { listed } : {}) };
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
  return reports.length ? { ...run, reports } : run;
}

/** Buyer reports a run report carries at most, and the characters the whole run report may come to with them. */
export const REPORTS_KEPT = 3;
const RUN_ROOM = 150_000;
