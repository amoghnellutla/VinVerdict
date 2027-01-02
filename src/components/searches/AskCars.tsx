"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import type { AskCarsState } from "@/app/actions/ask-cars";
import { ExternalLink } from "@/components/ExternalLink";
import type { CarsQuery, CarsRow } from "@/lib/assistant/cars";
import { TARGET } from "./LookCar";

type Ask = (input: { question: string; was: CarsQuery | null }) => Promise<AskCarsState>;
type Shown = { question: string; state: AskCarsState };
/** The server action's own limit (lib/assistant/cars `CARS_QUESTION`); kept here so the page doesn't load the reader. */
const MAX = 200;
const WRAP = "min-w-0 [overflow-wrap:anywhere]";
/** Reading every car takes a few seconds: after this it says it's still going. */
const SLOW_MS = 6_000;

function Row({ c }: { c: CarsRow }) {
  const which = <span className="sr-only">: {c.name}, {c.money}</span>;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h4 className={`${WRAP} font-semibold`}>{c.name}</h4>
        <p className={`nums ${WRAP} font-semibold`}>{c.money}</p>
      </div>
      <p className={`nums mt-0.5 text-sm text-muted ${WRAP}`}>{c.facts.join(" · ")}</p>
      <p className={`nums mt-0.5 max-w-[70ch] text-[0.95rem] ${WRAP}`}><span className="font-semibold">{c.status}.</span> {c.why}</p>
      {c.next && <p className={`mt-0.5 max-w-[70ch] text-[0.95rem] ${WRAP}`}><span className="font-semibold">Next:</span> {c.next}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-6 text-[0.95rem]">
        <ExternalLink href={c.url} className={`link ${TARGET} ${WRAP}`}><span>Open listing on {c.site}{which}</span></ExternalLink>
        <Link href={c.report} prefetch={false} className={`link ${TARGET}`}><span>Full report{which}</span></Link>
        {c.free && <ExternalLink href={c.free.url} className={`link ${TARGET}`}><span>Open its {c.free.label}{which}</span></ExternalLink>}
      </div>
    </li>
  );
}

/**
 * "Ask about your cars" (2026-12-31): one question about everything Auto search found. The answer comes from the server's
 * own reading of the board (app/actions/ask-cars); this only shows it. One line under the cars until he uses it: the
 * example questions come when he taps it. One answer at a time: the next question can lean
 * on the last one ("and in Texas?"), and a list of old answers would show cars as they were.
 */
export function AskCars({ starters, onAsk, start = null }: { starters: string[]; onAsk: Ask; /** Tests start from an answer. */ start?: Shown | null }) {
  const id = useId();
  const [input, setInput] = useState("");
  const [shown, setShown] = useState<Shown | null>(start);
  const [busy, setBusy] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [used, setUsed] = useState(!!start);
  const was = useRef<CarsQuery | null>(null);

  const ask = async (question: string) => {
    if (busy || question.trim().length < 3) return;
    setBusy(question);
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    const state = await onAsk({ question, was: was.current }).catch((): AskCarsState => ({ status: "error", message: "That didn't go through. Check your connection and ask again." }));
    clearTimeout(timer);
    if (state.status === "ok") {
      was.current = state.query;
      setInput("");
    }
    setShown({ question, state });
    setBusy(null);
  };
  const a = shown?.state.status === "ok" ? shown.state : null;

  return (
    <section className="card" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="sr-only">Ask about your cars</h2>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
        <label htmlFor={`${id}-q`} className="sr-only">Your question about the cars found</label>
        <input id={`${id}-q`} className="field min-h-11 min-w-0 flex-1 text-base" value={input} onFocus={() => setUsed(true)} maxLength={MAX} autoComplete="off" enterKeyHint="search" placeholder="Ask about your cars" onChange={(e) => setInput(e.target.value)} />
        <button type="submit" className="btn btn-primary min-h-11 shrink-0" aria-disabled={!!busy || input.trim().length < 3}>{busy ? "Looking…" : "Ask"}</button>
      </form>
      {used && starters.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-5 text-[0.95rem]">
          {starters.map((s) => <button key={s} type="button" className={`link ${TARGET} text-left`} aria-disabled={!!busy} onClick={() => void ask(s)}>{s}</button>)}
        </div>
      )}
      <div role="status" className="text-[0.95rem]">
        {busy && <p className={`mt-3 text-muted ${WRAP}`}>{slow ? "Still reading every car found…" : `Looking up “${busy}”…`}</p>}
        {shown && !busy && (
          <div className="mt-4 border-t border-border pt-3">
            <p className={`text-sm text-muted ${WRAP}`}>You asked: {shown.question}</p>
            <p className={`nums mt-1 max-w-[70ch] text-base ${WRAP}`}>{shown.state.status === "ok" ? shown.state.answer.text : shown.state.message}</p>
            {a && a.answer.points.length > 0 && <ul className="nums mt-2 max-w-[70ch] list-disc space-y-0.5 pl-5">{a.answer.points.map((p) => <li key={p} className={WRAP}>{p}</li>)}</ul>}
            {a && a.unread.length > 0 && <p className={`mt-2 max-w-[70ch] text-warn ${WRAP}`}>Not part of this answer: {a.unread.map((t) => `“${t}”`).join(", ")}. VinVerdict couldn&apos;t use that part.</p>}
          </div>
        )}
      </div>
      {a && !busy && a.answer.rows.length > 0 && (
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {a.answer.rows.map((c) => <Row key={c.key} c={c} />)}
        </ul>
      )}
      {a && !busy && (a.answer.more > 0 || a.answer.meaning) && (
        <p className={`nums mt-2 max-w-[70ch] text-sm text-muted ${WRAP}`}>
          {a.answer.more > 0 && `${a.answer.more.toLocaleString("en-US")} more match. Add a price, a place or a year to narrow them. `}
          {a.answer.meaning && `Looked up by: ${a.answer.meaning}.`}
        </p>
      )}
    </section>
  );
}
