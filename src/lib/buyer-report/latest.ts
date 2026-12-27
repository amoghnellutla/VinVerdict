/**
 * Which stored buyer's reports the Deep checks page (/reports) shows, from every copy it could read: the inbox's and
 * the ones riding in the collector's run reports (audit Deep Check risk 5). Pure.
 *
 * - Newest first by when the check ran (`at`), whatever order the copies arrived in (a delayed older write never wins);
 *   on a tie, the more cautious call first, so two sources at once can't pick the rosier one.
 * - One report per car per listing: a listing checked again keeps its newest report. A listing address reused by
 *   another vehicle (both reports name a VIN, and they differ) is two cars: both stay, each with its own anchor.
 * - A missing source never erases bad news: when an earlier report on the same car (the same listing, or the same VIN
 *   at another address) said Skip it, the newest carries that as `earlier`, shown on the page, and can't be "Buy it".
 */

import { goneText, listedKey, type Ledger } from "@/lib/searches/listed";
import { CALL_TEXT, reportAnchor, type BuyerReport, type Call } from "./report";

/** An earlier Skip on this car; `elsewhere`: whose listing it was when it wasn't this one (another seller's), else null. */
export type Earlier = { at: string; call: Call; why: string[]; url: string; elsewhere: string | null };
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
};
export type ShownReport = { report: BuyerReport; anchor: string; at: string; earlier: Earlier | null; gone: string | null };

const CAUTION: Record<Call, number> = { skip: 0, "not-as-listed": 1, "buy-if": 2, buy: 3 };
const vinOf = (r: BuyerReport) => r.vin?.toUpperCase() ?? null;
/** The same car, as far as the reports can tell: the same VIN, or the same listing with no VIN to tell them apart. */
const sameCar = (a: BuyerReport, b: BuyerReport) => {
  const va = vinOf(a), vb = vinOf(b);
  if (va && vb) return va === vb;
  return a.key === b.key;
};
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/**
 * `ledger`: the collector's ledger of re-opened listing pages (lib/searches/listed). A report whose listing's own page
 * said it's gone says so (`gone`), as on the Auto search page; no ledger, or no entry, says nothing.
 */
export function latestReports(found: BuyerReport[], ledger?: Ledger): ShownReport[] {
  // One check's report from before and after its AI review (the AI was busy, lib/searches/deep-ai): the reviewed one.
  const reviewed = new Set(found.filter((r) => r.by === "ai").map((r) => `${r.key} ${r.at}`));
  const all = found.filter((r) => r.by === "ai" || !reviewed.has(`${r.key} ${r.at}`)).sort((x, y) => y.at.localeCompare(x.at) || CAUTION[x.call] - CAUTION[y.call]);
  const shown: ShownReport[] = [];
  const anchors = new Set<string>();
  for (const report of all) {
    // An older copy of a car already shown for this listing: folded into it.
    if (shown.some((s) => s.report.key === report.key && sameCar(s.report, report))) continue;
    let anchor = reportAnchor(report.key);
    if (anchors.has(anchor)) anchor = `${anchor}-${(vinOf(report) ?? String(shown.length)).slice(-6).toLowerCase()}`;
    anchors.add(anchor);
    // The most recent earlier Skip on this car, from any listing of it.
    const prior = all.find((o) => o !== report && o.at < report.at && o.call === "skip" && sameCar(o, report));
    // From another listing of the VIN (R06: another seller), it says whose listing: the car's history carries over, that
    // seller's own terms (a price, how to pay) are his, not this seller's.
    const elsewhere = prior && prior.key !== report.key ? (prior.seller[0]?.text.replace(/[.]$/, "") || hostOf(prior.url) || "another listing") : null;
    const earlier: Earlier | null = prior && report.call !== "skip" ? { at: prior.at, call: prior.call, why: prior.why.slice(0, 3), url: prior.url, elsewhere } : null;
    const settle = earlier ? `Settle what the deep check on ${shortDay(earlier.at)}${elsewhere ? ` of this VIN at another listing (${elsewhere})` : ""} found (${CALL_TEXT[earlier.call]}): a newer check that didn't find it doesn't clear it` : null;
    const held: BuyerReport =
      settle && report.call === "buy"
        ? { ...report, call: "buy-if", conditions: [settle, ...report.conditions].slice(0, 6) }
        : settle && report.call !== "skip"
          ? { ...report, conditions: [settle, ...report.conditions.filter((c) => c !== settle)].slice(0, 6) }
          : report;
    const g = report.url ? ledger?.get(listedKey(report.url)) : undefined;
    const gone = g?.state === "gone" ? goneText({ url: g.url, at: g.goneAt ?? g.at, signal: g.signal ?? "its page said so" }) : null;
    shown.push({ report: held, anchor, at: report.at, earlier, gone });
  }
  return shown;
}
