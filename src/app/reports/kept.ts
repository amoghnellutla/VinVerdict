import "server-only";
import { cache } from "react";
import { cleanReport, storedReport } from "@/lib/buyer-report/clean";
import { latestReports } from "@/lib/buyer-report/latest";
import { listInbox } from "@/lib/push/store";
import { cleanLedger, ledgerOf } from "@/lib/searches/listed";
import { listCollectorRuns } from "@/lib/searches/store";

/**
 * The full buyer's reports the Deep checks page shows, read once a request. A car's own report page links to one only
 * when it's in this list, so the link never lands on nothing.
 *
 * Each report is kept in his inbox (push_inbox) and the newest few also ride in the collector's run reports, so they
 * are here even before the inbox table exists.
 */
export const keptReports = cache(async () => {
  const [inbox, runs] = await Promise.all([listInbox(), listCollectorRuns(8)]);
  const found = [
    ...(inbox.ok ? inbox.value.flatMap((n) => {
      const report = storedReport(n.detail);
      return report ? [report] : [];
    }) : []),
    ...(runs.ok ? runs.value.flatMap((x) => (Array.isArray(x.report.reports) ? x.report.reports : []).flatMap((raw) => {
      const report = cleanReport(raw);
      return report ? [report] : [];
    })) : []),
  ];
  // Newest first; a car checked again keeps its newest report, and an earlier Skip on it stays shown (lib/buyer-report/latest).
  // The collector's ledger of re-opened listing pages, from its run reports: a report on a listing since taken down says so.
  return { inbox, runs, reports: latestReports(found, ledgerOf(runs.ok ? runs.value.map((x) => cleanLedger(x.report.listed)) : [])) };
});
