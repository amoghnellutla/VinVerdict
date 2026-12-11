"use client";

import { useEffect, useState, useTransition } from "react";
import { myRulesAction, saveRulesAction } from "@/app/actions/rules";
import { parsePriceLimits, parseYearRanges, priceLimitsText, yearRangesText, type BuyerRules } from "@/lib/rules/rules";

type Row = { make: string; model: string; hybrid: boolean; minYear: string; prefer: string; limits: string };
type Draft = { maxAsking: string; cleanTitle: boolean; noAccidents: boolean; rows: Row[]; preferColor: string };

const toDraft = (r: BuyerRules): Draft => ({
  maxAsking: r.maxAsking == null ? "" : String(r.maxAsking),
  cleanTitle: r.cleanTitle,
  noAccidents: r.noAccidents,
  rows: r.models.map((m) => ({ make: m.make, model: m.model, hybrid: m.hybrid, minYear: String(m.minYear), prefer: yearRangesText(m.prefer), limits: priceLimitsText(m.limits ?? []) })),
  preferColor: r.preferColor ?? "",
});

/** The draft as rules, or what's wrong with it. */
function fromDraft(d: Draft): BuyerRules | string {
  const max = d.maxAsking.replace(/[$,\s]/g, "");
  if (max && !(Number(max) >= 500 && Number(max) <= 500_000)) return "The most to pay should be between $500 and $500,000, or empty for no limit.";
  const models = [];
  for (const r of d.rows) {
    if (!r.make.trim() && !r.model.trim()) continue;
    const minYear = Number(r.minYear);
    if (!r.make.trim() || !r.model.trim() || !Number.isInteger(minYear) || minYear < 1990 || minYear > 2100) return "Each car needs a make, a model and a first model year.";
    const prefer = r.prefer.trim() ? parseYearRanges(r.prefer) : [];
    if (!prefer) return `Preferred years for the ${r.model} should look like "2015–2017, 2021".`;
    const limits = r.limits.trim() ? parsePriceLimits(r.limits) : [];
    if (!limits) return `Price limits for the ${r.model} should look like "2015–2017: $15,000; 2021+: $20,000", with no years in two limits.`;
    models.push({ make: r.make.trim(), model: r.model.trim(), hybrid: r.hybrid, minYear, prefer, ...(limits.length ? { limits } : {}) });
  }
  return { maxAsking: max ? Math.round(Number(max)) : null, cleanTitle: d.cleanTitle, noAccidents: d.noAccidents, models, preferColor: d.preferColor.trim().toLowerCase() || null };
}

/**
 * Settings → My rules: what a car must be for him to buy it. Every check is measured against them (met, not met or not
 * known yet), and a car that breaks one is never called a strong candidate. Kept in his account.
 */
export function RulesSetting() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    myRulesAction()
      .then((r) => {
        if (!live) return;
        if (!r) return setFailed(true);
        setDraft(toDraft(r.rules));
        setSaved(r.saved);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  if (failed) return <p className="text-muted">Your rules couldn&apos;t load just now. Reload the page to try again.</p>;
  if (!draft) return <p className="text-muted">Loading your rules…</p>;
  const set = (p: Partial<Draft>) => {
    setDraft({ ...draft, ...p });
    setStatus(null);
  };
  const setRow = (i: number, p: Partial<Row>) => set({ rows: draft.rows.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  return (
    <form
      className="max-w-3xl space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const rules = fromDraft(draft);
        if (typeof rules === "string") return setStatus(rules);
        start(async () => {
          const r = await saveRulesAction(rules);
          if (!r.ok) return setStatus(r.message);
          setDraft(toDraft(r.rules));
          setSaved(true);
          setStatus("Saved. Every car you check is measured against these.");
        });
      }}
    >
      <p className="text-muted">
        What a car must be for you to buy it. Every check says whether each rule is met, not met or not known yet, and where that came from.
        {saved ? "" : " These start from your car goal; change them any time."}
      </p>
      <label className="block">
        <span className="block text-sm font-semibold">Most you&apos;ll pay (asking price, before fees; a car&apos;s own price limits by year come first)</span>
        <input className="field mt-1 w-44" inputMode="numeric" value={draft.maxAsking} onChange={(e) => set({ maxAsking: e.target.value })} placeholder="No limit" />
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">History</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.cleanTitle} onChange={(e) => set({ cleanTitle: e.target.checked })} /> Clean title only
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.noAccidents} onChange={(e) => set({ noAccidents: e.target.checked })} /> No accidents (only a history report you&apos;ve read can confirm it)
        </label>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold">Cars you&apos;d buy</legend>
        <p className="text-sm text-muted">Empty means any car. Preferred years are a tie-breaker, not a rule.</p>
        <div className="mt-2 space-y-3">
          {draft.rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-end gap-x-3 gap-y-2 rounded-md border border-border p-3">
              <label>
                <span className="block text-xs text-muted">Make</span>
                <input className="field mt-1 w-28" value={r.make} onChange={(e) => setRow(i, { make: e.target.value })} placeholder="Toyota" />
              </label>
              <label>
                <span className="block text-xs text-muted">Model</span>
                <input className="field mt-1 w-28" value={r.model} onChange={(e) => setRow(i, { model: e.target.value })} placeholder="Camry" />
              </label>
              <label className="flex items-center gap-2 pb-2">
                <input type="checkbox" checked={r.hybrid} onChange={(e) => setRow(i, { hybrid: e.target.checked })} /> Hybrid
              </label>
              <label>
                <span className="block text-xs text-muted">From year</span>
                <input className="field mt-1 w-24" inputMode="numeric" value={r.minYear} onChange={(e) => setRow(i, { minYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder="2013" />
              </label>
              <label>
                <span className="block text-xs text-muted">Preferred years</span>
                <input className="field mt-1 w-48" value={r.prefer} onChange={(e) => setRow(i, { prefer: e.target.value })} placeholder="e.g. 2018–2020" />
              </label>
              <label className="w-full sm:w-auto">
                <span className="block text-xs text-muted">Price limits by year (instead of the most you&apos;ll pay)</span>
                <input className="field mt-1 w-full sm:w-80" value={r.limits} onChange={(e) => setRow(i, { limits: e.target.value })} placeholder="e.g. 2015–2017: $15,000; 2021+: $20,000" />
              </label>
              <button type="button" className="btn btn-secondary" onClick={() => set({ rows: draft.rows.filter((_, j) => j !== i) })} aria-label={`Remove ${r.model || "this car"}`}>
                Remove
              </button>
            </div>
          ))}
        </div>
        {draft.rows.length < 8 && (
          <button type="button" className="btn btn-secondary mt-3" onClick={() => set({ rows: [...draft.rows, { make: "", model: "", hybrid: false, minYear: "", prefer: "", limits: "" }] })}>
            Add a car
          </button>
        )}
      </fieldset>
      <label className="block">
        <span className="block text-sm font-semibold">Preferred color (a tie-breaker)</span>
        <input className="field mt-1 w-44" value={draft.preferColor} onChange={(e) => set({ preferColor: e.target.value })} placeholder="Any" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : "Save my rules"}</button>
        <p role="status" className="text-sm text-muted">{status}</p>
      </div>
    </form>
  );
}
