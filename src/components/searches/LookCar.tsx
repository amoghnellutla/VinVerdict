"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { usd } from "@/lib/format";
import { sentence } from "@/lib/profile/facts";
import { SECTION_TEXT, watchShown, type Gone, type Part, type Saved } from "@/lib/searches/look-state";
import type { LookRow } from "@/lib/searches/look-types";
import { agoWords } from "@/lib/searches/until";

/** Saves or drops a watch on a stored listing. `message` is shown to him, so it says what to do. */
export type OnWatch = (id: number, on: boolean) => Promise<{ ok: true } | { ok: false; message: string }>;

export const TARGET = "inline-flex min-h-8 items-center pointer-coarse:min-h-11";
const TONE: Record<LookRow["words"][number]["tone"], string> = { good: "text-good", warn: "text-warn", bad: "text-bad", plain: "" };
/** A save that takes longer than this says so. */
const SLOW_MS = 8_000;
const WRAP = "min-w-0 [overflow-wrap:anywhere]";

/** Watch this price, stop, or undo stopping. "Undo" stays while the row is open. */
function Watch({ row, onWatch }: { row: LookRow; onWatch: OnWatch }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { on, stopped } = watchShown(saved, row.watch);
  const press = async () => {
    // Not `disabled` while it saves: that would drop the keyboard's place.
    if (busy) return;
    setBusy(true);
    setError(null);
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    const r = await onWatch(row.id, !on).catch(() => null);
    clearTimeout(timer);
    setSlow(false);
    setBusy(false);
    if (!r?.ok) return setError(r?.message ?? "That didn't save. Try again.");
    setSaved({ on: !on, over: row.watch?.at ?? null });
    router.refresh();
  };
  return (
    <>
      <button type="button" className="btn btn-secondary min-h-11 text-sm" aria-disabled={busy} onClick={press}>
        {busy ? "Saving…" : on ? "Stop watching" : stopped ? "Undo" : "Watch price"}<span className="sr-only">: {row.name}</span>
      </button>
      <span role="status" className={`nums ${WRAP} ${error ? "text-bad" : "text-muted"}`}>
        {error ?? (slow ? "Taking longer than usual. It isn't saved yet." : on ? row.watch?.text ?? "Watching this price." : stopped ? "Stopped watching." : "")}
      </span>
    </>
  );
}

/** One car: closed, what it is, what it costs and one line about it; open, up to three answers and what he can do. */
export function LookCar({ row, part, open, panel, delivered, now, onToggle, onWatch }: {
  row: LookRow;
  part: Part;
  open: boolean;
  /** The open part's id. */
  panel: string;
  /** Show what it costs at home: the list is sorted by it. */
  delivered: boolean;
  now: Date;
  onToggle: (button: HTMLElement) => void;
  onWatch: OnWatch;
}) {
  const which = <span className="sr-only">: {row.name}</span>;
  // Its own list's heading says which part a car is in; one brought in by the title filter says so itself.
  const words = part === "main" && row.section !== "look" ? [{ text: SECTION_TEXT[row.section], tone: "plain" as const }, ...row.words] : row.words;
  const facts = delivered ? [...row.facts, row.sort.delivered == null ? "cost at home unknown" : `about ${usd(row.sort.delivered)} at home`] : row.facts;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className={`${WRAP} font-semibold`}>{row.name}</h3>
        <p className={`nums ${WRAP} font-semibold`}>{row.money}</p>
      </div>
      <p className={`nums mt-0.5 text-sm text-muted ${WRAP}`}>{facts.join(" · ")}</p>
      <p className={`nums mt-0.5 max-w-[70ch] text-[0.95rem] ${WRAP}`}>
        {words.map((w, i) => <span key={w.text}>{i > 0 && " · "}<span className={TONE[w.tone]}>{w.text}</span></span>)}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-6 text-[0.95rem]">
        <ExternalLink href={row.url} className={`link ${TARGET} ${WRAP}`}><span>Open listing on {row.site}{which}</span></ExternalLink>
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={(e) => onToggle(e.currentTarget)} className={`${TARGET} gap-1.5 font-semibold hover:underline`}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={`motion-safe:transition-transform motion-safe:duration-150 ${open ? "rotate-180" : ""}`}>
            <path d="M3.5 6l4.5 4.5L12.5 6" />
          </svg>
          <span>Why this car?{which}</span>
        </button>
      </div>
      <div id={panel} hidden={!open} className={`mt-2 max-w-[70ch] space-y-3 text-[0.95rem] ${WRAP}`}>
        {open && (
          <>
            <dl className="nums space-y-2">
              {row.answers.map((x) => <div key={x.q}><dt className="font-semibold">{x.q}</dt><dd>{x.a}</dd></div>)}
            </dl>
            {row.target && <p className="nums">{row.target.text}</p>}
            {row.others.length > 0 && (
              <div className="nums">
                <p className="font-semibold">The same car is also listed at</p>
                <ul>
                  {row.others.map((o) => (
                    <li key={o.url} className="flex flex-wrap items-center gap-x-3">
                      <ExternalLink href={o.url} className={`link ${TARGET}`}><span>{o.site}{which}</span></ExternalLink>
                      <span className={WRAP}>{o.money}{o.note && <span className="text-muted"> · {o.note}</span>}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="nums text-sm text-muted">Last seen {agoWords(row.seenAt, now)}. Price read {agoWords(row.priceAt, now)}.</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              <Watch row={row} onWatch={onWatch} />
              <Link href={row.report} prefetch={false} className={`link ${TARGET}`}><span>Full report{which}</span></Link>
              <Link href={row.pdf} prefetch={false} className={`link ${TARGET}`}><span>Download PDF{which}</span></Link>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** The row he was on is gone, and the keyboard's place with it: this line takes it. */
const takeFocus = (el: HTMLElement | null) => {
  if (el && document.activeElement === document.body) el.focus({ preventScroll: true });
};

/** Where a car was, and why it isn't any more. */
export function LeftCar({ gone, wasOpen }: { gone: Gone; wasOpen: boolean }) {
  return (
    <p ref={wasOpen ? takeFocus : undefined} tabIndex={wasOpen ? -1 : undefined} className={`nums max-w-[70ch] text-sm ${WRAP}`}>
      <span className="font-semibold">{gone.name}</span> isn&apos;t listed here any more. <span className="text-warn">{sentence(gone.why)}</span>{" "}
      <Link href={gone.report} prefetch={false} className="link">Full report<span className="sr-only">: {gone.name}</span></Link>
    </p>
  );
}
