import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { BuyerReportView } from "@/components/reports/BuyerReportView";
import { ScrollToHash } from "@/components/ScrollToHash";
import type { ShownReport } from "@/lib/buyer-report/latest";
import { CALL_TEXT, favours, type Call } from "@/lib/buyer-report/report";
import { listingKey } from "@/lib/searches/run-view";
import { heldAt } from "@/lib/searches/standing";
import { listSearches } from "@/lib/searches/store";
import { deepLinks } from "../searches/board-data";
import { boardOrNull } from "../searches/load";
import { keptReports } from "./kept";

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
  const [{ inbox, runs, reports }, links] = await Promise.all([keptReports(), deepLinks()]);
  if (!inbox.ok && !runs.ok) return <p className="text-bad">Couldn&apos;t load your deep checks just now. Reload to try again.</p>;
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
        No deep checks yet. After each of the collector&apos;s runs, the cars that lack only that get a full deep check, then others it found, and each report lands here.{" "}
        <Link href="/searches" className="link">See Auto search</Link>.
      </p>
      </>
    );
  }
  const now = new Date();
  // Each car's deep check: its own page when the answer is still kept, else its report here.
  const deep = { ...Object.fromEntries(reports.map((x) => [listingKey(x.report.url), { href: `#${x.anchor}`, note: "earlier check" }])), ...links };
  // A kept "Buy it" or "Buy only if" is shown as the call only while the board's own decision still clears the car.
  const all = reports.some((x) => favours(x.report.call)) ? await listSearches().catch(() => null) : null;
  const board = await boardOrNull(all?.ok ? all.value : null);
  const held = new Map(reports.flatMap((x) => (favours(x.report.call) ? [[x.anchor, heldAt(board, x.report.url)] as const] : [])));
  const days: { label: string; items: ShownReport[] }[] = [];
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
                    <span className={`text-[0.95rem] font-semibold ${held.get(anchor) ? "text-warn" : CALL_COLOR[report.call]}`}>{held.get(anchor) ? "Not on Best so far now" : CALL_TEXT[report.call]}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-8 space-y-14">
            {g.items.map(({ report, anchor, earlier, gone }) => (
              <BuyerReportView key={anchor} report={report} id={anchor} earlier={earlier} gone={gone} deep={deep} held={held.get(anchor)} />
            ))}
          </div>
        </section>
      ))}
      <ScrollToHash />
    </div>
  );
}
