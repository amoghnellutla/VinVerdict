"use client";

import { useEffect, useState, useTransition } from "react";
import { myRulesAction, savePatientAction } from "@/app/actions/rules";
import { LOCAL_MILES, parsePrefs, type PatientPrefs, type Range } from "@/lib/patient/prefs";

type Draft = Record<"maxHome" | "reserve" | "minSavings" | "localMiles" | "mileLow" | "mileHigh" | "fixedLow" | "fixedHigh" | "lookLow" | "lookHigh" | "keepYears" | "milesPerYear" | "values", string>;

const text = (n: number | null | undefined) => (n == null ? "" : String(n));
const perMile = (cents: number | undefined) => (cents == null ? "" : (cents / 100).toFixed(2));
const toDraft = (p: PatientPrefs): Draft => ({
  maxHome: text(p.maxHome), reserve: text(p.reserve), minSavings: text(p.minSavings), localMiles: text(p.localMiles),
  mileLow: perMile(p.perMile?.low), mileHigh: perMile(p.perMile?.high), fixedLow: text(p.tripFixed?.low), fixedHigh: text(p.tripFixed?.high),
  lookLow: text(p.inspection?.low), lookHigh: text(p.inspection?.high), keepYears: text(p.keepYears), milesPerYear: text(p.milesPerYear), values: p.values.join(", "),
});
const cents = (v: string) => (v.trim() ? Math.round(Number(v.replace(/[$,\s]/g, "")) * 100) : null);
const pair = (low: unknown, high: unknown) => ({ low, high }) as Range;
const fromDraft = (d: Draft) =>
  parsePrefs({
    ...d, perMile: pair(cents(d.mileLow), cents(d.mileHigh)), tripFixed: pair(d.fixedLow, d.fixedHigh), inspection: pair(d.lookLow, d.lookHigh),
    values: d.values.split(",").map((x) => x.trim()).filter(Boolean),
  });

/** Settings → My rules: what getting a car home may cost. Every field is optional; an empty one is said as not known, never guessed. */
export function PatientSetting() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    myRulesAction()
      .then((r) => { if (live && r) setDraft(toDraft(r.patient)); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  if (!draft) return null;

  const field = (key: keyof Draft, label: string, placeholder = "", wide = false) => (
    <label className={wide ? "sm:col-span-2" : undefined}>
      <span className="text-sm font-semibold">{label}</span>
      <input
        className="field mt-1 w-full" autoComplete="off" inputMode={key === "values" ? "text" : "decimal"} placeholder={placeholder} value={draft[key]}
        onChange={(e) => { setDraft({ ...draft, [key]: e.target.value }); setStatus(null); }}
      />
    </label>
  );

  return (
    <details className="mt-6">
      <summary className="cursor-pointer font-semibold">Costs to get a car home</summary>
      <form
        className="mt-3 max-w-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          const p = fromDraft(draft);
          if (!p) return setStatus("One of the amounts isn't valid: check that each low is under its high.");
          start(async () => {
            const r = await savePatientAction(p).catch(() => null);
            setStatus(!r ? "Couldn't save just now. Try again." : r.ok ? "Saved. Best so far uses it the next time it loads." : r.message);
          });
        }}
      >
        <p className="text-sm text-muted">All optional. An empty cost is shown as not known. The most you&apos;d pay the seller stays in your search; it&apos;s a different amount from these.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {field("maxHome", "Most to spend getting it home, all in ($)", "e.g. 17000")}
          {field("reserve", "Cash to keep afterwards ($)", "e.g. 1500")}
          {field("minSavings", "A farther car must save at least ($)", "e.g. 300")}
          {field("localMiles", "Near enough to fetch yourself (miles)", `${LOCAL_MILES} if empty`)}
          {field("mileLow", "Bringing it home, $ a mile: low", "from a quote")}
          {field("mileHigh", "Bringing it home, $ a mile: high", "from a quote")}
          {field("fixedLow", "Ticket, night, tolls: low ($)")}
          {field("fixedHigh", "Ticket, night, tolls: high ($)")}
          {field("lookLow", "Inspection near you: low ($)")}
          {field("lookHigh", "Inspection near you: high ($)")}
          {field("keepYears", "Years you'll keep it")}
          {field("milesPerYear", "Miles you drive a year")}
          {field("values", "Features you'd pay more for, with commas", "e.g. heated seats", true)}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : "Save costs"}</button>
          <p role="status" className="text-sm text-muted">{status}</p>
        </div>
      </form>
    </details>
  );
}
