import type { ReactNode } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { usd } from "@/lib/format";
import { headlineBody, type DeepShown } from "@/lib/searches/deep-result";
import { DECISION_TEXT, type Decision } from "@/lib/verdict/analyst";

/**
 * VinVerdict's answer for one deep-checked car (the run card's picks, and a listing shared from the iPhone in Alerts),
 * and the marks both use. Server-rendered; every word is plain text.
 */

export type Tone = "good" | "ask" | "bad" | "info";
const TONE_TEXT: Record<Tone, string> = { good: "text-good", ask: "text-warn", bad: "text-bad", info: "text-muted" };
const TONE_LABEL: Record<Tone, string> = { good: "Passed", ask: "To check", bad: "Problem", info: "For your information" };

/** One drawn mark per tone (same 1.75 stroke, 16px), with its meaning for screen readers: never color alone. */
export function Mark({ tone }: { tone: Tone }) {
  const path = {
    good: <path d="M3.5 8.5l3 3 6-7" />,
    ask: <><circle cx="8" cy="8" r="6" /><path d="M8 4.75v4M8 11.1v.15" /></>,
    bad: <><path d="M8 1.75l6.5 11.5h-13z" /><path d="M8 6.25v3.25M8 11.4v.1" /></>,
    info: <><circle cx="8" cy="8" r="6" /><path d="M8 7.5v3.75M8 4.9v.1" /></>,
  }[tone];
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={`mt-[3px] shrink-0 ${TONE_TEXT[tone]}`} role="img" aria-label={TONE_LABEL[tone]}>
      {path}
    </svg>
  );
}

export const Source = ({ href, children }: { href: string; children: ReactNode }) => (
  <>
    {" "}
    <ExternalLink href={href} className="link text-sm">{children}</ExternalLink>
  </>
);

export const DECISION_TONE: Record<Decision, Tone> = { strong: "good", "closer-look": "ask", skip: "bad" };

/**
 * VinVerdict's answer for a deep-checked car (Auto search plan, step 4): the decision and why, the money, then what is
 * confirmed (official records, records, bad news a feed reports) apart from what is assumed (the ad's words, estimates,
 * a feed's good news), each with its source or why it's only an assumption.
 * `held`: what keeps the car off Best so far now (lib/searches/standing). The deep check is one of the checks a pick
 * needs, not the decision: a held car's favorable answer is said as that check's, with the reason, never as the verdict.
 */
export function DeepAnswer({ d, asking, held = null }: { d: DeepShown; asking: number; held?: string | null }) {
  const m = d.money;
  const hold = held && d.decision !== "skip" ? held.replace(/\.$/, "") : null;
  return (
    <section aria-label="VinVerdict's answer" className="mt-4">
      <p className="flex items-start gap-2 text-lg font-semibold leading-snug">
        <Mark tone={hold ? "ask" : DECISION_TONE[d.decision]} />
        <span>{hold ? "Not on Best so far" : DECISION_TEXT[d.decision]}</span>
      </p>
      {hold && <p className="mt-1 max-w-[68ch] text-[0.95rem]">{hold}. The deep check on its own said &ldquo;{DECISION_TEXT[d.decision]}&rdquo;.</p>}
      {!hold && headlineBody(d) && <p className="mt-1 max-w-[68ch] text-[0.95rem]">{headlineBody(d)}</p>}
      {d.corrected && <p className="mt-1 text-sm text-muted">{d.corrected}</p>}
      {d.reasons.length > 0 && (
        <ul className="mt-2 max-w-[68ch] list-disc space-y-0.5 pl-5 text-[0.95rem]">
          {d.reasons.slice(0, 4).map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {d.changeMind.length > 0 && (
        <div className="mt-3">
          <p className="text-sm font-semibold">What would change this</p>
          <ul className="mt-1 max-w-[68ch] list-disc space-y-0.5 pl-5 text-[0.95rem]">
            {d.changeMind.map((x) => <li key={x}>{x}</li>)}
          </ul>
        </div>
      )}
      {m && (
        <div className="mt-3">
          <p className="text-sm font-semibold">Money</p>
          <p className="nums text-[0.95rem]">
            Fair range {usd(m.low)} to {usd(m.high)}, most likely {usd(m.likely)}.{m.label && !hold ? ` At ${usd(d.price)}: ${m.label.toLowerCase()}.` : ""}
            {m.open != null ? ` Open at ${usd(m.open)}` : ""}{m.walkAway != null ? `${m.open != null ? "," : ""} walk away above ${usd(m.walkAway)}` : ""}{m.open != null || m.walkAway != null ? "." : ""}
          </p>
          <p className="text-sm text-muted">From {m.basis}; {m.confidence} confidence.</p>
        </div>
      )}
      <div className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-2">
        <div>
          <p className="text-sm font-semibold">Confirmed</p>
          {d.confirmed.length ? (
            <ul className="mt-1 space-y-1 text-[0.95rem] leading-snug">
              {d.confirmed.slice(0, 8).map((x) => (
                <li key={x.text}>
                  {x.text}
                  {x.href ? <Source href={x.href}>{x.source}</Source> : <span className="text-sm text-muted"> ({x.source})</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[0.95rem] text-muted">Nothing beyond the VIN is confirmed by a record yet.</p>
          )}
        </div>
        <div>
          <p className="text-sm font-semibold">Assumptions</p>
          {d.assumptions.length ? (
            <ul className="mt-1 space-y-1 text-[0.95rem] leading-snug">
              {d.assumptions.slice(0, 8).map((x) => (
                <li key={x.text}>
                  {x.text} <span className="text-sm text-muted">({x.why})</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[0.95rem] text-muted">None.</p>
          )}
        </div>
      </div>
      <p className="mt-3 text-sm text-muted">
        Deep-checked {new Date(d.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}
        {d.price !== asking ? ` when it asked ${usd(d.price)}` : ""}.{" "}
        {d.by === "ai" ? "Written by a free AI model; every claim checked against the facts by code." : "Built by code from the facts (the free AI wasn't used this time)."}
        {d.note ? ` ${d.note}` : ""}
      </p>
    </section>
  );
}

