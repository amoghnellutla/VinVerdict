"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { pasteHref } from "@/lib/listing/paste";
import type { PickRow } from "@/lib/searches/board-view";
import { ACTION_TEXT } from "@/lib/patient/policy";
import { TOP_BEST } from "@/lib/searches/look-types";
import { agoWords } from "@/lib/searches/until";
import { useMinute } from "./useMinute";

const TARGET = "relative inline-flex min-h-6 items-center pointer-coarse:min-h-10";

/** What it costs at home, what would change the answer, and what that rests on. The costs and the evidence stay folded. */
function Patient({ a, reason }: { a: NonNullable<PickRow["patient"]>; reason: string }) {
  return (
    <>
      <p className="nums">{a.facts}</p>
      <p><span className="font-semibold">What would change this?</span> {a.change}</p>
      {a.question && <Question text={a.question} />}
      <details>
        <summary className="cursor-pointer py-1 text-sm font-semibold">Compare costs</summary>
        <table className="nums w-full text-sm">
          <tbody>
            {a.costs.map((c) => (
              <tr key={c.label} className="border-t border-border align-top">
                <th scope="row" className="py-1.5 pr-4 text-left font-normal">{c.label}<span className="block text-muted">{c.from}</span></th>
                <td className="py-1.5 text-right">{c.amount}</td>
              </tr>
            ))}
            <tr className="border-t border-border-strong align-top font-semibold"><th scope="row" className="py-1.5 pr-4 text-left">Home, in all</th><td className="py-1.5 text-right">{a.total}</td></tr>
          </tbody>
        </table>
      </details>
      <details>
        <summary className="cursor-pointer py-1 text-sm font-semibold">Review evidence</summary>
        <div className="nums space-y-1 text-sm">
          <p>{reason} {a.market}</p>
          {a.history && <p>{a.history}</p>}
          {a.other && <p>{a.other}</p>}
          {a.later && <p>{a.later}</p>}
          <p><span className="font-semibold">Against it</span> · {a.against}</p>
        </div>
      </details>
    </>
  );
}

/** The question for the seller: his to change, copy and send. */
function Question({ text }: { text: string }) {
  const [words, setWords] = useState(text);
  const id = useId();
  return (
    <div className="py-1">
      <label htmlFor={id} className="text-sm font-semibold">Ask the seller (edit it first; VinVerdict never sends it)</label>
      <textarea id={id} className="field mt-1 w-full" rows={4} value={words} onChange={(e) => setWords(e.target.value)} />
      <CopyButton text={words} label="Copy question" className="btn btn-secondary mt-1 text-sm" />
    </div>
  );
}

/**
 * The picks, in the board's order. Each closed row is the car, its labelled price, its facts and one reason; its one
 * "Deep Check" button opens three lines that are already on the page, so opening asks the server for nothing (the links
 * inside aren't prefetched either). One row is open at a time. `open`: the row to start open.
 * A page can stay open for days, or be read offline: each pick leaves when its own checks are too old to count (`until`).
 */
export function PickList({ picks: loaded, updatedAt, builtAt, coverage = [], open: first = null }: { picks: PickRow[]; updatedAt: string | null; builtAt: string; coverage?: string[]; open?: string | null }) {
  const [open, setOpen] = useState(first);
  const id = useId();
  const minute = useMinute();
  const now = minute && minute.getTime() > Date.parse(builtAt) ? minute : new Date(builtAt);
  const picks = loaded.filter((p) => !minute || now.getTime() < Date.parse(p.until));
  const n = picks.length;
  // Three to read first; the rest are one press away, and an open one is always there.
  const [all, setAll] = useState(false);
  const shown = all || picks.findIndex((p) => p.key === open) >= TOP_BEST ? picks : picks.slice(0, TOP_BEST);
  const left = loaded.length - n;
  return (
    <>
    {n > 0 && (
      <p className="nums mt-1 text-sm text-muted">
        {n} pick{n === 1 ? " meets" : "s meet"} your rules{updatedAt ? ` · Updated ${agoWords(updatedAt, now)}` : ""}
      </p>
    )}
    {coverage.length > 0 && <p className="mt-1 max-w-[70ch] text-sm text-warn">{coverage.join(" ")}</p>}
    {left > 0 && (
      <div role="status" className="mt-2 max-w-[70ch]">
        <p className={n ? "text-sm text-warn" : "font-semibold"}>
          {n ? `${left} car${left === 1 ? "" : "s"} left this list since the page loaded: ${left === 1 ? "its last check is" : "their last checks are"} now too old to count.` : "These picks are out of date."}
        </p>
        {!n && <p className="mt-1 text-sm text-muted">They met your rules when this page loaded. Their last checks are now too old to count.</p>}
        <button type="button" className="btn btn-secondary mt-2 text-sm" onClick={() => location.reload()}>Check again</button>
      </div>
    )}
    <ol className="mt-3">
      {shown.map((p, i) => {
        const on = open === p.key;
        const panel = `${id}-${i}`;
        return (
          <li key={p.key} className="border-t border-border py-3 first:border-t-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <p className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                <span className="nums mr-2 text-muted">{i + 1}.</span>
                {p.name}
              </p>
              <p className="nums font-semibold">
                <span className="whitespace-nowrap">{p.money}</span> <span className="text-sm font-normal text-muted">{p.moneyNote}</span>
              </p>
            </div>
            <p className="nums mt-0.5 text-sm text-muted">{p.facts ? `${p.facts} · ` : ""}Checked {agoWords(p.checkedAt, now)}</p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
              <p className="nums min-w-0 max-w-[70ch] text-[0.95rem]">{p.patient ? <><span className="font-semibold">{ACTION_TEXT[p.patient.action]}.</span> {p.patient.headline}</> : p.reason}</p>
              <button type="button" aria-expanded={on} aria-controls={panel} onClick={() => setOpen(on ? null : p.key)} className={`${TARGET} gap-1.5 text-[0.95rem] font-semibold hover:underline`}>
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={`motion-safe:transition-transform motion-safe:duration-150 ${on ? "rotate-180" : ""}`}>
                  <path d="M3.5 6l4.5 4.5L12.5 6" />
                </svg>
                <span>Deep Check<span className="sr-only">: {p.name}</span></span>
              </button>
            </div>
            <div id={panel} hidden={!on} className="mt-2 max-w-[70ch] space-y-1 text-[0.95rem]">
              {p.patient && <Patient a={p.patient} reason={p.reason} />}
              {p.lines.filter((l) => !left || !l.label.startsWith("Why it ranks")).map((l) => (
                <p key={l.label} className="[overflow-wrap:anywhere]"><span className="font-semibold">{l.label}</span> · {l.text}</p>
              ))}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-sm">
                {!p.patient?.question && <CopyButton text={p.message} label={p.asks} className="btn btn-secondary" />}
                <Link href={p.report} prefetch={false} className={`link ${TARGET}`}>Full report</Link>
                <Link href={p.pdf} prefetch={false} className={`link ${TARGET}`}>PDF</Link>
                <ExternalLink href={p.url} className={`link ${TARGET}`}>Open the listing</ExternalLink>
                <a href={pasteHref(p.fill)} className={`link ${TARGET}`}>Paste in VinVerdict</a>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
    {shown.length < n && <button type="button" className="btn btn-secondary min-h-11 text-sm" onClick={() => setAll(true)}>Show all {n}</button>}
    </>
  );
}
