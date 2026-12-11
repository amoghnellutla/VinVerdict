"use client";

import { useEffect, useState } from "react";
import { researchVinAction, type ResearchState } from "@/app/actions/research";
import { ExternalLink } from "@/components/ExternalLink";
import { titleSearched } from "@/lib/searches/review";
import { vinAgreement } from "@/lib/verdict/outside";

/** The research's answer for the verdict: what it found, and on how many separate sites carrying the VIN. */
export type WebAnswer = { verdict: "problem" | "damage" | "none"; headline: string; sites: number; href: string | null };
const answerOf = (r: ResearchState): WebAnswer | null => (r.status === "ok" ? { verdict: r.stored.verdict, headline: r.stored.headline, ...vinAgreement(r.stored.result) } : null);

const OWNERS_ONLY = /owners only/i;

/**
 * "Online records for this VIN" on a car's check (owners with research on): the web research runs by itself when the
 * result opens, the way Amogh searched VINs by hand (2026-12-06). A salvage-auction, total-loss, theft, flood or brand
 * record turns it into a stop; nothing found is said to be no proof; a search that never saw the car is said to be no
 * check. Shows nothing to a login without research (or a visitor).
 */
export function AutoResearch({ vin, listing, onResult }: { vin: string; listing?: Record<string, unknown>; onResult?: (r: WebAnswer | null) => void }) {
  const [state, setState] = useState<ResearchState | null>(null);
  const [busy, setBusy] = useState(true);
  const run = (force: boolean) => {
    setBusy(true);
    researchVinAction({ vin, listing, force }).then((r) => {
      setState(r);
      setBusy(false);
      onResult?.(answerOf(r));
    });
  };
  useEffect(() => {
    let live = true;
    researchVinAction({ vin, listing }).then((r) => {
      if (!live) return;
      setState(r);
      setBusy(false);
      onResult?.(answerOf(r));
    });
    return () => {
      live = false;
    };
    // The listing's facts ride along once; a new VIN is a new search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vin]);

  if (state?.status === "error" && OWNERS_ONLY.test(state.message)) return null;
  const stored = state?.status === "ok" ? state.stored : null;
  const r = stored?.result;
  const seen = r ? r.sources.filter((s) => s.vinTied).length : 0;
  const checked = stored ? titleSearched({ research: { verdict: stored.verdict, headline: stored.headline, at: stored.searchedAt, seen } }) : false;
  const bad = stored?.verdict === "problem";
  const damage = stored?.verdict === "damage";
  return (
    <div className={`card mt-4 border-2 ${bad ? "border-bad" : damage ? "border-warn" : "border-border"}`} aria-live="polite">
      <h3 className={`font-semibold ${bad ? "text-bad" : damage ? "text-warn" : ""}`}>
        {busy && !stored
          ? "Searching the web for this VIN's auction and salvage records…"
          : bad
            ? "Stop: this VIN has an online record"
            : damage
              ? "Check: an online record of damage for this VIN"
              : stored && checked
                ? "Online records for this VIN: none found"
                : "Online records for this VIN: not checked yet"}
      </h3>
      {state?.status === "error" && <p className="mt-1 text-sm text-bad">{state.message}</p>}
      {stored && (
        <>
          <p className="mt-1 text-sm [overflow-wrap:anywhere]">
            {stored.headline}
            <span className="text-muted"> (searched {stored.searchedAt.slice(0, 10)})</span>
          </p>
          {!checked && stored.verdict === "none" && <p className="mt-1 text-sm text-warn">No page the search returned showed this VIN, so this isn&apos;t a check yet: it&apos;s searched again within hours. Until then, open the dealer&apos;s Carfax and run NICB VINCheck.</p>}
          {r && r.findings.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm">
              {r.findings.some((f) => !f.quote) && (
                <li className="text-bad [overflow-wrap:anywhere]">
                  Sale records on sites that keep Copart and IAA (insurance and salvage auction) sales:{" "}
                  {r.findings.filter((f) => !f.quote).map((f, i) => (
                    <span key={i}>{i ? ", " : ""}<ExternalLink href={f.source.url} className="link">{f.source.label}</ExternalLink></span>
                  ))}
                  . Open one for the damage and the title document.
                </li>
              )}
              {r.findings.filter((f) => f.quote).map((f, i) => (
                <li key={i} className={`[overflow-wrap:anywhere] ${f.level === "stop" ? "text-bad" : f.level === "check" ? "text-warn" : "text-muted"}`}>
                  &ldquo;{f.text}&rdquo; <ExternalLink href={f.source.url} className="link">{f.source.label}</ExternalLink>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm">
            <button type="button" className="link" disabled={busy} onClick={() => run(true)}>{busy ? "Searching the web…" : "Search again"}</button>
          </p>
        </>
      )}
    </div>
  );
}
