"use client";

import { useState, useTransition } from "react";
import { researchVinAction, type ResearchState } from "@/app/actions/research";
import { ExternalLink } from "@/components/ExternalLink";
import type { ResearchNote } from "@/lib/searches/review";

const TONE = { problem: "text-bad", damage: "text-warn", none: "text-muted" } as const;
const LEVEL = { stop: "text-bad", check: "text-warn", info: "text-muted" } as const;

/**
 * "Research this VIN online" (owners only): a free web search for the exact VIN, read by VinVerdict's fixed rules.
 * Shows VinVerdict's one-line reading, then each finding in the page's own words with its link. Finding nothing is
 * said to be no proof.
 */
export function ResearchPanel({ vin, listing, note, onDone, compact = false }: { vin: string; listing?: Record<string, unknown>; note?: ResearchNote | null; onDone?: () => void; compact?: boolean }) {
  const [state, setState] = useState<ResearchState | null>(null);
  const [busy, start] = useTransition();
  const run = (force: boolean) =>
    start(async () => {
      const r = await researchVinAction({ vin, listing, force });
      setState(r);
      if (r.status === "ok" && r.fresh) onDone?.();
    });
  const shown = state?.status === "ok" ? state.stored : null;
  const verdict = shown?.verdict ?? note?.verdict ?? null;
  const headline = shown?.headline ?? note?.headline ?? null;
  return (
    <div className="text-sm">
      {headline && verdict && !(compact && verdict !== "none" && !shown) ? (
        <p className={`[overflow-wrap:anywhere] ${TONE[verdict]} ${verdict === "problem" ? "font-semibold" : ""}`}>
          <span className="font-semibold">Web search:</span> {headline}
          {shown || note ? <span className="text-muted"> ({(shown?.searchedAt ?? note!.at).slice(0, 10)})</span> : null}
        </p>
      ) : null}
      {!shown && note?.source && (
        <p className="mt-1">
          The record: <ExternalLink href={note.source.url} className="link">{note.source.label}</ExternalLink>
        </p>
      )}
      {shown && shown.result.findings.length > 0 && (
        <ul className="mt-1 space-y-1">
          {/* Auction-record sites on one line (VinVerdict's statement, not a quote); the pages' own words in quotes. */}
          {shown.result.findings.some((f) => !f.quote) && (
            <li className="text-bad [overflow-wrap:anywhere]">
              Sale records for this VIN on sites that keep Copart and IAA (insurance and salvage auction) sales:{" "}
              {shown.result.findings.filter((f) => !f.quote).map((f, i) => (
                <span key={i}>{i ? ", " : ""}<ExternalLink href={f.source.url} className="link">{f.source.label}</ExternalLink></span>
              ))}
              . Open one for the damage and the title document.
            </li>
          )}
          {shown.result.findings.filter((f) => f.quote).map((f, i) => (
            <li key={i} className={`[overflow-wrap:anywhere] ${LEVEL[f.level]}`}>
              &ldquo;{f.text}&rdquo; <ExternalLink href={f.source.url} className="link">{f.source.label}</ExternalLink>
            </li>
          ))}
        </ul>
      )}
      {shown && !compact && shown.result.sources.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted hover:text-foreground">Pages the search returned ({shown.result.sources.length}; {shown.result.sources.filter((s) => s.vinTied).length} show this VIN)</summary>
          <ul className="mt-1 space-y-0.5">
            {shown.result.sources.map((s, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {s.vinTied ? "Shows this VIN: " : "Doesn't show this VIN (ignored): "}
                <ExternalLink href={s.url} className="link">{s.title || s.label}</ExternalLink>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-1 flex flex-wrap items-center gap-x-3">
        <button type="button" className="link" disabled={busy} onClick={() => run(!!(shown || note))}>
          {busy ? "Searching the web…" : shown || note ? "Search again" : "Research this VIN online"}
        </button>
        {state?.status === "ok" && state.fresh && <span className="text-muted">Saved. Reload to update its deal label.</span>}
        {state?.status === "error" && <span role="status" className="text-bad [overflow-wrap:anywhere]">{state.message}</span>}
      </p>
    </div>
  );
}
