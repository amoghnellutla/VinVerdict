"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { analyzeCarAction } from "@/app/actions/ai";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { STATE_LABEL, type EvidenceRequest, type RequestState } from "@/lib/evidence/requests";
import type { Decision as Report, Level } from "@/lib/decision";
import { codeVerdict, type Decision, type Verdict } from "@/lib/verdict/analyst";
import { TRUST_TEXT, type Fact } from "@/lib/verdict/evidence";

// The report's one decision is the rules' level (deterministic, the authority); the analyst explains it.
const TONE: Record<Level, { box: string; title: string }> = {
  stop: { box: "border-l-bad bg-bad-soft", title: "text-bad" },
  verify: { box: "border-l-warn bg-warn-soft", title: "text-warn" },
  investigate: { box: "border-l-border-strong bg-surface", title: "text-foreground" },
  thin: { box: "border-l-border-strong bg-surface", title: "text-foreground" },
};
/** The analyst's call agrees with the rules' level: only then does its one-line headline lead the decision. */
const AGREES: Record<Level, Decision[]> = { stop: ["skip"], verify: ["closer-look"], thin: ["closer-look"], investigate: ["closer-look", "strong"] };
const MAX_REASONS = 3;
const STATE_TONE: Record<RequestState, string> = {
  requested: "bg-surface-muted text-foreground",
  received: "bg-surface-muted text-foreground",
  reviewed: "bg-warn-soft text-warn",
  conflicting: "bg-bad-soft text-bad",
  resolved: "bg-good-soft text-good",
};
/**
 * A reason's line when closed: short ones whole, long ones to their first sentence without its aside ("Hybrid battery
 * warranty: past Toyota's 8-year/100,000-mile term"). The full text is the first thing inside.
 */
export function headOf(text: string): string {
  if (text.length <= 110) return text;
  const end = /[.!?](?=\s)/.exec(text);
  const first = end ? text.slice(0, end.index) : text;
  const plain = first.replace(/\s*\([^()]*\)\s*$/, "").trim();
  return plain.length >= 4 && plain.length <= 140 ? plain : text;
}
/** Wait this long for the lookups to settle before asking the AI, and ask by itself at most this often per page. */
const SETTLE_MS = 6_000;
const AUTO_RUNS = 3;

/**
 * The final verdict, on top of every check: the decision, the reasons worst first (each opens to the facts it rests
 * on, with how far each can be trusted), and what would change it. Built by code from the evidence straight away; for
 * the owner, a free AI analyst then writes it from the same evidence, fact-checked by code (lib/verdict/analyst.ts).
 */
export function VerdictSummary({ facts, ai, d, action, rulesBelow = false, requests = [], draft = null }: {
  facts: Fact[];
  ai: boolean;
  d: Report;
  action?: ReactNode;
  rulesBelow?: boolean;
  /** What would settle each open finding, and its state (lib/evidence/requests). */
  requests?: EvidenceRequest[];
  /** A short message to the seller from the open requests: copied by the buyer, never sent. */
  draft?: string | null;
}) {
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

  const current = got?.key === key;
  const v = current ? got!.verdict : code;
  const byId = new Map(facts.map((f) => [f.id, f]));
  // Found on one website only and not already a reason: shown with its link, never weighed.
  const cited = new Set(v.reasons.flatMap((r) => r.cites));
  const elsewhere = facts.filter((f) => f.trust === "outside" && !cited.has(f.id));
  const tone = TONE[d.level];
  // The AI analyst's own one-line call leads when it agrees with the rules; the code's summary line ("Worth a closer look:
  // 4 things…") would only be a second headline, so the rules' sentence stands in for it.
  const lead = current && AGREES[d.level].includes(v.decision) ? v.headline : d.text;
  // With the buyer's rules box right below, a rule that's only "not known yet" is already listed there: the numbered
  // reasons keep their room for what decides (a rule NOT met, a blocker, the next step).
  const listed = rulesBelow ? v.reasons.filter((r) => !(r.cites.length > 0 && r.cites.every((c) => c.startsWith("rule:") && byId.get(c)?.weight === "warn"))) : v.reasons;
  const reasons = facts.length ? listed.slice(0, MAX_REASONS) : [];
  // Every serious warning is named here, even past the top three reasons and with every row closed.
  const said = reasons.map((r) => r.text.toLowerCase()).join(" ");
  const blockers = [...new Set(d.findings.filter((f) => f.severity === "stop").map((f) => f.title))].filter((t) => !said.includes(t.toLowerCase()));
  // The rest by name, without the serious ones already named above.
  const named = new Set(blockers.map((b) => b.toLowerCase()));
  const more = facts.length ? listed.slice(MAX_REASONS).map((r) => r.text.split(/[.:]/)[0]).filter((t) => !named.has(t.toLowerCase())) : [];

  return (
    <section id="final-verdict" aria-labelledby="verdict-title" className={`rise d1 rounded-lg border-l-4 px-5 py-5 ${tone.box}`}>
      <h2 id="verdict-title" className={`text-[1.9rem] font-extrabold leading-tight tracking-tight sm:text-[2.4rem] ${tone.title}`}>{d.title}</h2>
      <p className="mt-1.5 max-w-2xl text-[1.05rem] [overflow-wrap:anywhere]">{lead}</p>
      {facts.length > 0 && v.corrected && <p className="mt-2 text-sm font-semibold">{v.corrected}</p>}
      {blockers.length > 0 && (
        <p className="mt-3 font-semibold text-bad">
          <span aria-hidden>! </span>Serious: {blockers.join("; ")}
        </p>
      )}
      {reasons.length > 0 && (
      <ol className="mt-3 space-y-2" aria-label="Why">
        {reasons.map((r, i) => (
          <li key={`${i}-${r.cites.join()}`} className="flex gap-3">
            <span className="nums w-5 shrink-0 font-bold" aria-hidden>{i + 1}.</span>
            <details className="min-w-0 grow">
              <summary className="cursor-pointer font-semibold [overflow-wrap:anywhere]">{headOf(r.text)}</summary>
              {headOf(r.text) !== r.text && <p className="mt-1 [overflow-wrap:anywhere]">{r.text}</p>}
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
      )}
      {more.length > 0 && (
        <p className="mt-2 text-sm text-muted">
          {more.length} more in the rows below: {more.join("; ")}.
        </p>
      )}
      {action && <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">{action}</div>}
      {facts.length > 0 && (v.changeMind.length > 0 || requests.length > 0) && (
        <details className="mt-3">
          <summary className="cursor-pointer font-semibold">What would change this</summary>
          {v.changeMind.length > 0 && (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
              {v.changeMind.map((c) => <li key={c}>{c}</li>)}
            </ul>
          )}
          {requests.length > 0 && (
            <ul className="mt-2 space-y-2 text-sm" aria-label="What to get, and what settles it">
              {requests.map((r) => (
                <li key={r.id} className="border-l border-border pl-3 [overflow-wrap:anywhere]">
                  <span className={`mr-2 inline-block rounded px-2 py-0.5 text-xs font-semibold ${STATE_TONE[r.state]}`}>{STATE_LABEL[r.state]}</span>
                  <span className="font-semibold">{r.ask}</span>
                  <span className="mt-0.5 block"><span className="text-muted">Settled when:</span> {r.resolvesWhen}</span>
                  <span className="block"><span className="text-muted">Not enough:</span> {r.notEnough}</span>
                  {r.notes.map((n) => <span key={n} className="block text-muted">{n}</span>)}
                </li>
              ))}
            </ul>
          )}
          {draft && (
            <div className="mt-3 print:hidden">
              <p className="text-sm font-semibold">Short message to the seller</p>
              <p className="mt-1 whitespace-pre-wrap rounded-md border border-border px-3 py-2 text-sm">{draft}</p>
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <CopyButton text={draft} label="Copy message" className="btn btn-secondary" />
                <span className="text-muted">Only copied: VinVerdict never sends it.</span>
              </p>
            </div>
          )}
        </details>
      )}
      {facts.length > 0 && elsewhere.length > 0 && (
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
      {facts.length > 0 && <p className="mt-3 text-sm text-muted" role="status">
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
      </p>}
    </section>
  );
}
