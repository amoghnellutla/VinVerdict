"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { markReadAction } from "@/app/actions/push";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { LocalTime } from "@/components/LocalTime";
import type { InboxRow } from "@/lib/push/store";

/**
 * The phone notes, newest first, by day. A notification's tap lands on its note (#n<id>, highlighted). Opening the
 * page marks what was sent as read and clears the number on the app's icon; the notes that were new stay marked "New"
 * until he leaves. Every word is plain text from VinVerdict's own server.
 */

const noop = () => () => {};
const TAG: Record<string, string> = { "Strong candidate": "bg-good-soft text-good", "Great deal": "bg-good-soft text-good", "Worth a closer look": "bg-warn-soft text-warn", "Skip it": "bg-bad-soft text-bad" };

function split(title: string): { head: string | null; rest: string } {
  const i = title.indexOf(": ");
  return i > 0 && i < 30 ? { head: title.slice(0, i), rest: title.slice(i + 2) } : { head: null, rest: title };
}

function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  const key = (x: Date) => x.toDateString();
  if (key(d) === key(now)) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (key(d) === key(y)) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

/**
 * `answers`: the full answer under a listing he shared from his phone (VinVerdict's deep check, drawn on the server).
 * `withdrawn`: car notes whose car is no longer worth a look, checked again when the page opens (lib/push/recheck), with
 * why. One withdrawn when it was due is stored as "sent" (the table has no withdrawn state), so it's never shown as
 * delivered good news: no green tag, no "sent", no price lines.
 * `reports`: the Deep checks page address (/reports#…) of a note that carries a deep check's full buyer's report.
 */
export function AlertsInbox({ items, now, answers = {}, withdrawn = {}, reports = {} }: { items: InboxRow[]; now: string; answers?: Record<number, ReactNode>; withdrawn?: Record<number, string>; reports?: Record<number, string> }) {
  const live = useSyncExternalStore(noop, () => true, () => false);
  // Which were unread when the page opened: they keep their "New" mark while he's here.
  const [fresh] = useState(() => new Set(items.filter((i) => i.sent_at && !i.read_at).map((i) => i.id)));

  useEffect(() => {
    const ids = [...fresh];
    if (ids.length) void markReadAction(ids);
    const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
    nav.clearAppBadge?.().catch(() => {});
    // A notification's tap opens /alerts#n12: bring that note into view once the list is drawn.
    const id = window.location.hash.slice(1);
    if (/^n\d+$/.test(id)) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [fresh]);

  const groups: { label: string; rows: InboxRow[] }[] = [];
  const today = new Date(now);
  for (const r of items) {
    const label = live ? dayLabel(r.created_at, new Date()) : dayLabel(r.created_at, today);
    const g = groups.at(-1);
    if (g && g.label === label) g.rows.push(r);
    else groups.push({ label, rows: [r] });
  }

  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h2 className="text-sm font-semibold text-muted" suppressHydrationWarning>{g.label}</h2>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {g.rows.map((r) => (
              <Note key={r.id} r={r} isNew={fresh.has(r.id)} now={now} answer={answers[r.id]} withdrawn={withdrawn[r.id]} report={reports[r.id]} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Note({ r, isNew, now, answer, withdrawn, report }: { r: InboxRow; isNew: boolean; now: string; answer?: ReactNode; withdrawn?: string; report?: string }) {
  const title = split(r.title);
  // A withdrawn note's own verdict ("Strong candidate") is no longer true: the tag says Withdrawn instead.
  const head = withdrawn ? "Withdrawn" : title.head;
  const rest = title.rest;
  const waiting = !r.sent_at && Date.parse(r.due_at) > Date.parse(now);
  return (
    <li id={`n${r.id}`} className="scroll-mt-24 py-4 target:-mx-3 target:bg-accent/5 target:px-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {head && <span className={`tag ${withdrawn ? "bg-warn-soft text-warn" : (TAG[head] ?? "bg-surface-muted text-foreground")}`}>{head}</span>}
        <h3 className={`font-serif ${r.kind === "digest" ? "text-base" : "text-lg"} font-semibold`}>{rest}</h3>
        {isNew && <span className="text-sm font-semibold text-accent">New</span>}
      </div>
      {!withdrawn && r.lines.length > 0 && (
        <ul className="nums mt-1.5 space-y-0.5 text-[0.95rem]">
          {r.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {answer}
      <p className="mt-1.5 text-sm text-muted">
        {r.kind === "shared" ? "You shared it; checked" : "Found"} <LocalTime iso={r.created_at} options={{ hour: "numeric", minute: "2-digit" }} />
        {withdrawn ? (
          <>. Withdrawn: {withdrawn}</>
        ) : waiting ? (
          <>, comes to your phone at <LocalTime iso={r.due_at} options={{ hour: "numeric", minute: "2-digit" }} /></>
        ) : r.sent_at ? (
          <>, sent <LocalTime iso={r.sent_at} options={{ hour: "numeric", minute: "2-digit" }} /></>
        ) : (
          ", not sent: no phone was reachable"
        )}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {r.url && (
          <ExternalLink href={r.url} className="btn btn-primary">
            Open the listing
          </ExternalLink>
        )}
        {report && (
          <Link href={report} className="btn btn-secondary">
            Open the full report
          </Link>
        )}
        {r.message && !withdrawn && <CopyButton text={r.message} label="Copy a message for the seller" />}
        {r.url && r.kind !== "shared" && (
          <a href={`/#listing=${encodeURIComponent(r.url)}`} className="btn btn-secondary">
            Check it again
          </a>
        )}
      </div>
    </li>
  );
}
