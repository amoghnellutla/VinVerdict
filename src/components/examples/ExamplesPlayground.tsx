"use client";

import { useId, useMemo, useState } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { CASES, runCase, whyChanged, type CaseDef, type CaseId, type CaseView } from "@/lib/demo/cases";

/**
 * The public examples: each case runs the real parser and rules in this browser. Nothing is looked up, saved or
 * counted, and nothing carries over from (or into) a real check: the state lives in this component only.
 */
type CaseState = { option: boolean; sent: string[]; before: CaseView | null };
const fresh = (): Record<CaseId, CaseState> =>
  Object.fromEntries(CASES.map((c) => [c.id, { option: true, sent: [], before: null }])) as unknown as Record<CaseId, CaseState>;

const LEVEL_TONE: Record<string, string> = { stop: "text-bad", verify: "text-warn", investigate: "text-good", thin: "text-muted" };

export function ExamplesPlayground() {
  const [tab, setTab] = useState<CaseId>("civic");
  const [states, setStates] = useState(fresh);
  const id = useId();
  return (
    <div>
      <div role="tablist" aria-label="Examples" className="flex flex-wrap gap-2">
        {CASES.map((c) => (
          <button
            key={c.id}
            id={`${id}-tab-${c.id}`}
            role="tab"
            type="button"
            aria-selected={tab === c.id}
            aria-controls={`${id}-panel`}
            className={tab === c.id ? "btn btn-primary min-h-10 px-3 py-1 text-sm" : "btn btn-secondary min-h-10 px-3 py-1 text-sm"}
            onClick={() => setTab(c.id)}
          >
            {c.title}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="mt-6">
        <Case
          key={tab}
          def={CASES.find((c) => c.id === tab)!}
          state={states[tab]}
          set={(next) => setStates((s) => ({ ...s, [tab]: next }))}
        />
      </div>
    </div>
  );
}

function Case({ def, state, set }: { def: CaseDef; state: CaseState; set: (s: CaseState) => void }) {
  const view = useMemo(() => runCase(def, state.option, state.sent), [def, state.option, state.sent]);
  const [draft, setDraft] = useState("");
  const base = useMemo(() => runCase(def, true, []), [def]);
  const why = state.before ? whyChanged(state.before, view) : [];
  const next = def.messages?.find((m, i) => state.sent[i] !== m && !state.sent.includes(m));
  const change = (s: Partial<CaseState>) => set({ ...state, ...s, before: view });
  const changedLine = (label: string, counted: boolean) => !!state.before?.lines.some((l, i) => l.counted !== counted && i === view.lines.findIndex((x) => x.label === label));

  return (
    <article className="space-y-6">
      <header>
        <h2 className="text-2xl">{def.title}</h2>
        <p className="mt-1 text-muted">{def.try}</p>
      </header>

      <details className="rounded-lg border border-border bg-surface px-4 py-3">
        <summary className="cursor-pointer font-semibold">The example ad (fictional)</summary>
        <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm">{def.ad}</pre>
      </details>

      <div className="space-y-3">
        {def.toggle && (
          <div role="group" aria-label={def.toggle.label} className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{def.toggle.label}:</span>
            {[true, false].map((on) => (
              <button key={String(on)} type="button" aria-pressed={state.option === on} className={state.option === on ? "btn btn-primary min-h-10 px-3 py-1 text-sm" : "btn btn-secondary min-h-10 px-3 py-1 text-sm"} onClick={() => state.option !== on && change({ option: on })}>
                {on ? def.toggle!.on : def.toggle!.off}
              </button>
            ))}
          </div>
        )}
        {def.messages && (
          <div className="space-y-2">
            {next && (
              <button type="button" className="btn btn-primary text-left" onClick={() => change({ sent: [...state.sent, next] })}>
                Send: &ldquo;{next}&rdquo;
              </button>
            )}
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const t = draft.trim().slice(0, 400);
                if (t) change({ sent: [...state.sent, t] });
                setDraft("");
              }}
            >
              <label className="sr-only" htmlFor={`own-${def.id}`}>Or write your own message</label>
              <input id={`own-${def.id}`} className="min-h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3" placeholder="Or write your own message, e.g. Seller said: …" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={400} />
              <button type="submit" className="btn btn-secondary min-h-10 px-3 py-1 text-sm">Send</button>
            </form>
            {state.sent.length > 0 && (
              <ol className="space-y-1 text-sm" aria-label="Messages sent">
                {state.sent.map((m, i) => (
                  <li key={`${i}-${m}`} className="flex flex-wrap items-baseline gap-x-3">
                    <span>{i + 1}. &ldquo;{m}&rdquo;</span>
                    <button type="button" className="link" onClick={() => change({ sent: state.sent.filter((_, k) => k !== i) })}>Undo</button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
        <button type="button" className="link text-sm" onClick={() => set({ option: true, sent: [], before: null })} disabled={state.option && !state.sent.length}>
          Reset this example
        </button>
      </div>

      <section aria-live="polite" className="rounded-lg border border-border bg-surface px-4 py-4">
        <p className={`text-2xl font-semibold ${LEVEL_TONE[view.level] ?? ""}`}>{view.levelTitle}</p>
        <p className="mt-2 text-sm text-muted">{view.headline.label}</p>
        <p className="nums text-lg font-semibold">{view.headline.value}</p>
        {view.lines.length > 0 && (
          <table className="nums mt-3 w-full text-sm">
            <caption className="sr-only">Charges in the ad</caption>
            <tbody>
              {view.lines.map((l) => (
                <tr key={l.label} className={changedLine(l.label, l.counted) ? "bg-accent-soft" : undefined}>
                  <th scope="row" className={`py-1 pr-3 text-left font-normal ${l.counted ? "" : "text-muted"}`}>{l.label}</th>
                  <td className={`py-1 text-right ${l.counted ? "" : "text-muted line-through"}`}>{l.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3 className="text-lg font-semibold">Why did this change?</h3>
        {why.length ? (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{why.map((w) => <li key={w}>{w}</li>)}</ul>
        ) : (
          <p className="mt-2 text-sm text-muted">{state.before ? "Nothing the verdict depends on changed." : "Change something above to see what moves and why."}</p>
        )}
      </section>

      <section>
        <h3 className="text-lg font-semibold">What the rules found</h3>
        {view.findings.length ? (
          <ul className="mt-2 space-y-3 text-sm">
            {view.findings.map((f) => (
              <li key={f.id}>
                <p className="font-semibold">{f.title}</p>
                <p className="text-muted">{f.reason}</p>
                {f.quote && <p className="mt-1">From: &ldquo;{f.quote}&rdquo;</p>}
                {f.source && <ExternalLink href={f.source.href} className="link">{f.source.name}</ExternalLink>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">No findings.</p>
        )}
      </section>

      <details className="rounded-lg border border-border px-4 py-3 text-sm">
        <summary className="cursor-pointer font-semibold">Developer view</summary>
        <dl className="mt-3 space-y-3">
          <div>
            <dt className="font-semibold">Claims read (from the fictional ad and messages)</dt>
            <dd><ul className="list-disc pl-5">{view.claims.length ? view.claims.map((c) => <li key={c}>{c}</li>) : <li>None</li>}</ul></dd>
          </div>
          <div>
            <dt className="font-semibold">Rule ids applied</dt>
            <dd className="break-words">{view.findings.map((f) => f.id).join(", ") || "None"}</dd>
          </div>
          <div>
            <dt className="font-semibold">Tests that pin this case</dt>
            <dd><ul className="list-disc pl-5">{def.tests.map((t) => <li key={t.href + t.name}><ExternalLink href={t.href} className="link">{t.name}</ExternalLink></li>)}</ul></dd>
          </div>
          <div>
            <dt className="font-semibold">Starting state</dt>
            <dd>{base.levelTitle}; {base.headline.value}</dd>
          </div>
        </dl>
      </details>
    </article>
  );
}
