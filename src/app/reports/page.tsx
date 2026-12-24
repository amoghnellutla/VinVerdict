import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { BuyerReportView } from "@/components/reports/BuyerReportView";
import { cleanReport, storedReport } from "@/lib/buyer-report/clean";
import { CALL_TEXT, reportAnchor, type BuyerReport, type Call } from "@/lib/buyer-report/report";
import { listInbox } from "@/lib/push/store";
import { listCollectorRuns } from "@/lib/searches/store";

export const metadata: Metadata = { title: "Deep checks" };

const TZ = "America/New_York";
const CALL_COLOR: Record<Call, string> = { buy: "text-good", "buy-if": "text-warn", "not-as-listed": "text-bad", skip: "text-bad" };

export default function ReportsPage() {
  return (
    <>
      <div className="print-hidden">
        <OwnerHub
          active="/reports"
          description="The full buyer's report for every car Auto search deep-checked: the call, your rules, its life story, the money, and what to do before you buy."
        />
      </div>
      <Suspense fallback={<p className="text-muted">Loading your deep checks…</p>}>
        <Reports />
      </Suspense>
    </>
  );
}

const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** "Today", "Yesterday", else the date, all in New York time (where Auto search runs). */
function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  const k = dayKey(d);
  if (k === dayKey(now)) return "Today";
  if (k === dayKey(new Date(now.getTime() - 86_400_000))) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric", timeZone: TZ });
}

async function Reports() {
  // Request-time only: the login check reads the clock (Cache Components flags it while prerendering).
  await connection();
  // Each report is kept in his inbox (push_inbox) and the newest few also ride in the collector's run reports, so
  // the page has them even before the inbox table exists.
  const [inbox, runs] = await Promise.all([listInbox(), listCollectorRuns(8)]);
  if (!inbox.ok && !runs.ok) return <p className="text-bad">Couldn&apos;t load your deep checks just now. Reload to try again.</p>;
  const found = [
    ...(inbox.ok ? inbox.value.flatMap((n) => {
      const report = storedReport(n.detail);
      return report ? [report] : [];
    }) : []),
    ...(runs.ok ? runs.value.flatMap((x) => (Array.isArray(x.report.reports) ? x.report.reports : []).flatMap((raw) => {
      const report = cleanReport(raw);
      return report ? [report] : [];
    })) : []),
  ].sort((x, y) => y.at.localeCompare(x.at));
  // Newest first; a car checked again keeps only its newest report.
  const seen = new Set<string>();
  const reports = found.flatMap((report) => {
    const anchor = reportAnchor(report.key);
    if (seen.has(anchor)) return [];
    seen.add(anchor);
    return [{ report, anchor, at: report.at }];
  });
  const inboxNote = !inbox.ok && inbox.error === "not-set-up" ? (
    <p className="text-sm text-muted print-hidden">
      Until your inbox is set up, this page shows only the reports from the collector&apos;s last few runs. To keep every report (and get them on your phone), run{" "}
      <code className="[overflow-wrap:anywhere]">supabase/migrations/20261213_push.sql</code> and then{" "}
      <code className="[overflow-wrap:anywhere]">20261215_share.sql</code> in the Supabase SQL editor once.
    </p>
  ) : null;
  if (!reports.length) {
    return (
      <>
      {inboxNote}
      <p className="max-w-2xl text-lg">
        No deep checks yet. After each of the collector&apos;s runs, the best cars it found get a full deep check, and each report lands here.{" "}
        <Link href="/searches" className="link">See Auto search</Link>.
      </p>
      </>
    );
  }
  const now = new Date();
  const days: { label: string; items: { report: BuyerReport; anchor: string }[] }[] = [];
  for (const x of reports) {
    const label = dayLabel(x.at, now);
    const g = days.at(-1);
    if (g && g.label === label) g.items.push(x);
    else days.push({ label, items: [x] });
  }
  return (
    <div className="space-y-14">
      {inboxNote}
      {days.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h2 className="text-2xl">{g.label}</h2>
          <nav aria-label={`Deep checks, ${g.label}`} className="mt-3 print-hidden">
            <ul className="divide-y divide-border border-y border-border">
              {g.items.map(({ report, anchor }) => (
                <li key={anchor}>
                  <a href={`#${anchor}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 hover:bg-surface">
                    <span className="min-w-0 font-semibold underline decoration-border-strong underline-offset-4">{report.name}</span>
                    <span className={`text-[0.95rem] font-semibold ${CALL_COLOR[report.call]}`}>{CALL_TEXT[report.call]}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-8 space-y-14">
            {g.items.map(({ report, anchor }) => (
              <BuyerReportView key={anchor} report={report} id={anchor} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
