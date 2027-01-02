"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { markReadAction } from "@/app/actions/push";
import { CopyButton } from "@/components/CopyButton";
import { CarOptions } from "@/components/CarOptions";
import { LocalTime } from "@/components/LocalTime";
import { webUrl } from "@/lib/listing/paste";
import type { AlertState } from "@/lib/push/alert-state";
import { carOnly } from "@/lib/push/policy";
import type { InboxRow } from "@/lib/push/store";
import type { DeepOption } from "@/lib/searches/car-options";

/**
 * The phone notes, newest first, by day. A notification's tap lands on its note (#n<id>, highlighted). Opening the
 * page marks what was sent as read and clears the number on the app's icon; the notes that were new stay marked "New"
 * until he leaves. Every word is plain text from VinVerdict's own server.
 */

const noop = () => () => {};
const TAG: Record<string, string> = { "Strong candidate": "bg-good-soft text-good", "Great deal": "bg-good-soft text-good", "Passed every check": "bg-good-soft text-good", Correction: "bg-bad-soft text-bad", "Worth a closer look": "bg-warn-soft text-warn", "Skip it": "bg-bad-soft text-bad" };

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
 * `held`: notes whose car isn't on Best so far now (lib/searches/standing), with why: what the note said is then only what
 * it said, with no green tag and no price lines.
 * `states`: what such a car's state is now (lib/push/alert-state): it speaks first, and the alert's own story is one tap away.
 * `reports`: the Deep checks page address (/reports#…) of a note that carries a deep check's full buyer's report.
 * `deep`: where each note's car has its deep check, for the notes that have one. `places`: where each car is sold, when its listing says.
 */
export function AlertsInbox({ items, now, answers = {}, withdrawn = {}, held = {}, states = {}, reports = {}, deep = {}, places = {} }: { items: InboxRow[]; now: string; answers?: Record<number, ReactNode>; withdrawn?: Record<number, string>; held?: Record<number, string>; states?: Record<number, AlertState>; reports?: Record<number, string>; deep?: Record<number, DeepOption>; places?: Record<number, string> }) {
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
  const [only, setOnly] = useState<Filter>("all");
  const count = (f: Filter) => items.filter((i) => f === "all" || states[i.id]?.filter === f).length;
  // A tab whose last car has moved on shows everything again, never an empty page.
  const shown = only === "all" || !count(only) ? "all" : only;
  for (const r of items.filter((i) => shown === "all" || states[i.id]?.filter === shown)) {
    const label = live ? dayLabel(r.created_at, new Date()) : dayLabel(r.created_at, today);
    const g = groups.at(-1);
    if (g && g.label === label) g.rows.push(r);
    else groups.push({ label, rows: [r] });
  }

  return (
    <div className="space-y-8">
      {count("rechecking") + count("recovered") > 0 && (
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {FILTERS.filter(([f]) => f === "all" || count(f) > 0).map(([f, label]) => (
            <button key={f} type="button" aria-pressed={shown === f} onClick={() => setOnly(f)} className={`btn btn-secondary ${shown === f ? "border-accent font-semibold text-accent" : ""}`}>
              {label} <span className="nums font-normal">{count(f)}</span>
            </button>
          ))}
        </div>
      )}
      {groups.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h2 className="text-sm font-semibold text-muted" suppressHydrationWarning>{g.label}</h2>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {g.rows.map((r) => (
              <Note key={r.id} r={r} isNew={fresh.has(r.id)} now={now} answer={answers[r.id]} withdrawn={withdrawn[r.id]} held={held[r.id]} state={states[r.id] ?? null} report={reports[r.id]} deep={deep[r.id] ?? null} place={places[r.id] ?? null} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type Filter = "all" | "rechecking" | "recovered";
const FILTERS: [Filter, string][] = [["all", "All"], ["rechecking", "Rechecking"], ["recovered", "Recovered"]];
const TONE: Record<AlertState["tone"], string> = { good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", plain: "bg-surface-muted text-foreground" };
const AT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const;

function Note({ r, isNew, now, answer, withdrawn, held, state, report, deep, place }: { r: InboxRow; isNew: boolean; now: string; answer?: ReactNode; withdrawn?: string; held?: string; state: AlertState | null; report?: string; deep: DeepOption | null; place: string | null }) {
  const title = split(r.title);
  // A withdrawn note's own verdict ("Strong candidate") is no longer true: the tag says Withdrawn instead.
  const head = state ? state.tag : withdrawn ? "Withdrawn" : held ? "Not on Best so far now" : title.head;
  // What the note said after the car ("...: Buy only if these check out", "clean title (seller says)") goes with the tag.
  const rest = withdrawn || held ? carOnly(title.rest) : title.rest;
  const waiting = !r.sent_at && Date.parse(r.due_at) > Date.parse(now);
  return (
    <li id={`n${r.id}`} className="scroll-mt-24 py-4 target:-mx-3 target:bg-accent/5 target:px-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {head && <span className={`tag ${state ? TONE[state.tone] : withdrawn || held ? "bg-warn-soft text-warn" : (TAG[head] ?? "bg-surface-muted text-foreground")}`}>{head}</span>}
        <h3 className={`font-serif ${r.kind === "digest" ? "text-base" : "text-lg"} font-semibold`}>{rest}</h3>
        {isNew && <span className="text-sm font-semibold text-accent">New</span>}
      </div>
      {!withdrawn && !held && r.lines.length > 0 && (
        <ul className="nums mt-1.5 space-y-0.5 text-[0.95rem]">
          {r.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {state && !answer && <Now s={state} />}
      {held && !state && !answer && (
        <p className="mt-1.5 max-w-[68ch] text-[0.95rem]">
          {held.replace(/\.$/, "")}. <Link href="/searches/held" className="link">Why cars were held</Link>
        </p>
      )}
      {answer && <div id={`deep-n${r.id}`} className="scroll-mt-24">{answer}</div>}
      <p className="mt-1.5 text-sm text-muted">
        {r.kind === "shared" ? "You shared it; checked" : "Found"} <LocalTime iso={r.created_at} options={{ hour: "numeric", minute: "2-digit" }} />
        {state && (withdrawn || held) ? null : withdrawn ? (
          <>. Withdrawn: {withdrawn}</>
        ) : waiting ? (
          <>, comes to your phone at <LocalTime iso={r.due_at} options={{ hour: "numeric", minute: "2-digit" }} /></>
        ) : r.sent_at ? (
          <>, sent <LocalTime iso={r.sent_at} options={{ hour: "numeric", minute: "2-digit" }} /></>
        ) : (
          ", not sent: no phone was reachable"
        )}
      </p>
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        {report && (
          <Link href={report} className="btn btn-secondary">
            Open the full report
          </Link>
        )}
        {r.message && (state ? state.ask : !withdrawn) && <CopyButton text={r.message} label="Copy a message for the seller" />}
      </div>
      {state && !answer && (
        <details className="mt-1 text-[0.95rem]">
          <summary className="min-h-8 w-fit cursor-pointer py-1.5 text-sm font-semibold pointer-coarse:min-h-10 pointer-coarse:py-2.5">View checks<span className="sr-only">: {rest}</span></summary>
          {state.checks.length > 0 && (
            <dl className="mt-1 max-w-[68ch] divide-y divide-border border-y border-border">
              {state.checks.map((c) => (
                <div key={c.label} className="grid gap-x-4 py-1.5 sm:grid-cols-[7rem_1fr]">
                  <dt className="font-semibold">{c.label}</dt>
                  <dd className="[overflow-wrap:anywhere]"><span className={c.ok ? "" : "text-warn"}>{c.text}</span></dd>
                </div>
              ))}
            </dl>
          )}
          <ol className="nums mt-2 space-y-0.5 text-sm text-muted">
            <li>Alert made <LocalTime iso={r.created_at} options={AT} /></li>
            {(withdrawn || held || state.since || state.back) && <li>{state.since ? <>Originally withdrawn, first recorded <LocalTime iso={state.since} options={AT} /></> : "Originally withdrawn"}{withdrawn || held ? `: ${(withdrawn ?? held)!.replace(/\.$/, "")}` : ""}</li>}
            {state.last && <li>Last looked at <LocalTime iso={state.last} options={AT} /></li>}
            {state.back && <li>Back since <LocalTime iso={state.back} options={AT} /></li>}
          </ol>
        </details>
      )}
      {/* The note's own words give the car and its price; a bracketed fair range isn't the listing's, so it's left out. */}
      {r.url && <CarOptions car={rest} url={r.url} place={place} fill={webUrl(r.url) ? `${rest.replace(/\s*\([^)]*\)/g, "")}\n${r.url}` : undefined} deep={deep} />}
    </li>
  );
}

/** The car's state today: the reason, when it was last looked at, what comes next. */
function Now({ s }: { s: AlertState }) {
  return (
    <>
      <p className="nums mt-1.5 max-w-[68ch] text-[0.95rem]">{s.line}</p>
      {(s.last || s.next || s.retry) && (
        <p className="nums mt-0.5 text-sm text-muted">
          {s.last && <>Last looked at <LocalTime iso={s.last} options={AT} />. </>}
          {s.next && `${s.next}. `}
          {s.retry && <>The site can be asked again from <LocalTime iso={s.retry} options={AT} />.</>}
        </p>
      )}
    </>
  );
}
