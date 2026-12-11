"use client";

import { useEffect, useMemo, useState } from "react";
import { analyzeCarAction } from "@/app/actions/ai";
import { ExternalLink } from "@/components/ExternalLink";
import { codeVerdict, DECISION_TEXT, type Decision, type Verdict } from "@/lib/verdict/analyst";
import { TRUST_TEXT, type Fact } from "@/lib/verdict/evidence";

const TONE: Record<Decision, string> = {
  skip: "border-l-bad bg-bad-soft",
  "closer-look": "border-l-warn bg-warn-soft",
  strong: "border-l-good bg-good-soft",
};
const TAG: Record<Decision, string> = { skip: "text-bad", "closer-look": "text-warn", strong: "text-good" };
/** Wait this long for the lookups to settle before asking the AI, and ask by itself at most this often per page. */
const SETTLE_MS = 6_000;
const AUTO_RUNS = 3;

/**
 * The final verdict, on top of every check: the decision, the reasons worst first (each opens to the facts it rests
 * on, with how far each can be trusted), and what would change it. Built by code from the evidence straight away; for
 * the owner, a free AI analyst then writes it from the same evidence, fact-checked by code (lib/verdict/analyst.ts).
 */
export function VerdictSummary({ facts, ai }: { facts: Fact[]; ai: boolean }) {
  const key = useMemo(() => JSON.stringify(facts.map((f) => [f.id, f.weight, f.text])), [facts]);
  const code = useMemo(() => codeVerdict(facts), [facts]);
  const [got, setGot] = useState<{ key: string; verdict: Verdict; provider: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState(0);

  const run = async (k: string, f: Fact[]) => {
    setRuns((n) => n + 1);
    setBusy(true);
    const r = await analyzeCarAction({ facts: f, question: null, token: null }).catch(() => null);
    setBusy(false);
    if (!r || r.status === "error") return setNote(r?.message ?? "Couldn't reach the AI just now.");
    setNote(null);
    setGot({ key: k, verdict: r.verdict, provider: r.provider });
  };

  useEffect(() => {
    if (!ai || facts.length < 2 || runs >= AUTO_RUNS || got?.key === key) return;
    const t = setTimeout(() => void run(key, facts), SETTLE_MS);
    return () => clearTimeout(t);
    // run reads the latest facts it's given; only a change in them should restart the wait.
  }, [key, ai]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!facts.length) return null;
  const current = got?.key === key;
  const v = current ? got!.verdict : code;
  const byId = new Map(facts.map((f) => [f.id, f]));
  // Found on one website only and not already a reason: shown with its link, never weighed.
  const cited = new Set(v.reasons.flatMap((r) => r.cites));
  const elsewhere = facts.filter((f) => f.trust === "outside" && !cited.has(f.id));

  return (
    <section id="final-verdict" aria-labelledby="final-verdict-title" className={`rounded-lg border-l-4 px-5 py-5 ${TONE[v.decision]}`}>
      <p className={`text-sm font-bold ${TAG[v.decision]}`}>{DECISION_TEXT[v.decision]}</p>
      <h2 id="final-verdict-title" className="mt-1 text-xl font-semibold leading-snug">{v.headline}</h2>
      {v.corrected && <p className="mt-2 text-sm font-semibold">{v.corrected}</p>}
      <ol className="mt-3 space-y-2">
        {v.reasons.map((r, i) => (
          <li key={`${i}-${r.cites.join()}`} className="flex gap-3">
            <span className="nums w-5 shrink-0 font-bold" aria-hidden>{i + 1}.</span>
            <details className="min-w-0 grow">
              <summary className="cursor-pointer [overflow-wrap:anywhere]">{r.text}</summary>
              <ul className="mt-1 space-y-1 border-l border-border pl-3 text-sm">
                {r.cites.map((c) => byId.get(c)).filter((f): f is Fact => !!f).map((f) => (
                  <li key={f.id} className="[overflow-wrap:anywhere]">
                    <span className="text-muted">{f.source} ({TRUST_TEXT[f.trust]}):</span> {f.text}
                    {f.href && <> <ExternalLink href={f.href} className="link">source</ExternalLink></>}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
      {v.changeMind.length > 0 && (
        <div className="mt-3">
          <p className="font-semibold">What would change this</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {v.changeMind.map((c) => <li key={c}>{c}</li>)}
          </ul>
        </div>
      )}
      {elsewhere.length > 0 && (
        <div className="mt-3">
          <p className="font-semibold">Found elsewhere (not confirmed)</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {elsewhere.map((f) => (
              <li key={f.id} className="[overflow-wrap:anywhere]">
                {f.text} <span className="text-muted">({f.source})</span>
                {f.href && <> <ExternalLink href={f.href} className="link">source</ExternalLink></>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-sm text-muted" role="status">
        {current
          ? `Written by ${got!.provider} from the facts below; every number and source checked by VinVerdict${got!.verdict.dropped ? ` (${got!.verdict.dropped} sentence${got!.verdict.dropped === 1 ? "" : "s"} that didn't check out left out)` : ""}.`
          : busy
            ? "Built from the facts by VinVerdict. The free AI analyst is reading them now…"
            : `Built from the facts by VinVerdict.${note ? ` ${note}` : ""}`}{" "}
        {ai && !busy && !current && (got || note || runs >= AUTO_RUNS) && (
          <button type="button" className="link" onClick={() => void run(key, facts)}>
            {got ? "New facts since the AI's analysis: update it" : "Ask the AI analyst"}
          </button>
        )}
      </p>
    </section>
  );
}
