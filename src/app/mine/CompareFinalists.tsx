"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { evidenceStatus } from "@/lib/cars/evidence-status";
import type { CarFacts } from "@/lib/cars/store";
import { FactCell } from "@/components/cars/EvidenceLines";
import { dealSummaryText } from "@/lib/deal/summary";
import { AREA_LABEL, type AreaStatus, type Level } from "@/lib/decision";
import { usd } from "@/lib/format";
import { MAX_LISTING_CHARS } from "@/lib/listing/parse";
import { compareFinalists, knownCosts, MAX_FINALISTS, milesCell, missingInputs, pastedCar, savedCar, SCOPE_LABEL, type CompareCar } from "@/lib/workspace/compare";
import type { SavedCar } from "@/lib/workspace/local";

export const LEVEL_TAG: Record<Level, string> = {
  stop: "bg-bad-soft text-bad",
  verify: "bg-warn-soft text-warn",
  investigate: "bg-surface-muted text-foreground",
  thin: "bg-surface-muted text-muted",
};
const STATUS: Record<AreaStatus, { word: string; text: string }> = {
  stop: { word: "Warning", text: "text-bad" },
  verify: { word: "Check", text: "text-warn" },
  ok: { word: "OK so far", text: "text-good" },
  unchecked: { word: "Not checked", text: "text-muted" },
};

/** The confirmed details in the shape My cars uses, so both read the same. */
export const factsOf = (c: SavedCar): CarFacts => ({ mpg: c.details?.mpg ?? null, powertrain: c.details?.powertrain ?? null, title: c.details?.titleStatus, accident: c.details?.accident });
/** One status per fact (who can sell it, lien, title, accidents, inspection) with its sources: the card and the comparison read the same. */
export const evidenceOf = (c: SavedCar) =>
  evidenceStatus({ warnings: c.warnings, titleStatus: c.details?.titleStatus, titleFrom: c.details?.titleFrom, accident: c.details?.accident, accidentFrom: c.details?.accidentFrom });

/**
 * Compare finalists: the ticked cars from My list plus any listing pasted here (read on this device, not saved), up to
 * three. Each price is shown with what it covers, unknown costs stay unknown, a disputed mileage stays disputed, and
 * the order never rewards a car for what isn't known about it (lib/workspace/compare.ts).
 */
export function CompareFinalists({ saved, listed }: { saved: SavedCar[]; /** My list has cars to tick. */ listed: boolean }) {
  const id = useId();
  const [pasted, setPasted] = useState<{ id: string; text: string }[]>([]);
  const [draft, setDraft] = useState("");
  const [n, setN] = useState(0);
  // Open to start with when there's little to tick; then it stays as the buyer leaves it.
  const [pasteOpen, setPasteOpen] = useState(saved.length < 2);
  const room = MAX_FINALISTS - saved.length - pasted.length;

  const cars = useMemo(() => [...saved.map(savedCar), ...pasted.map((p) => pastedCar(p.text, p.id))].slice(0, MAX_FINALISTS), [saved, pasted]);
  const r = useMemo(() => compareFinalists(cars), [cars]);
  const byId = new Map(saved.map((c) => [c.id, c]));

  function add() {
    const text = draft.trim().slice(0, MAX_LISTING_CHARS);
    if (!text || room <= 0) return;
    setPasted((p) => [...p, { id: `paste-${n}`, text }]);
    setN((x) => x + 1);
    setDraft("");
  }

  return (
    <section className="mt-8" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="section-title">Compare finalists</h2>
      <p className="max-w-2xl text-sm text-muted">
        {listed ? `Tick up to ${MAX_FINALISTS} cars below, or paste a listing you haven't saved.` : `Paste up to ${MAX_FINALISTS} listings to set them side by side.`} A pasted listing is read on this device with the ad&apos;s own words only
        (no VIN decode or price check) and isn&apos;t saved.
      </p>

      <details className="mt-3 max-w-2xl rounded-lg border border-border bg-surface" open={pasteOpen} onToggle={(e) => setPasteOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer px-4 py-3 font-semibold">Paste a listing to compare</summary>
        <div className="space-y-2 px-4 pb-4">
          <label htmlFor={`${id}-paste`} className="block text-sm">The listing&apos;s text (title, price, miles, description)</label>
          <textarea
            id={`${id}-paste`}
            rows={4}
            className="field w-full text-[0.95rem]"
            value={draft}
            maxLength={MAX_LISTING_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            disabled={room <= 0}
            aria-describedby={`${id}-room`}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-secondary" onClick={add} disabled={!draft.trim() || room <= 0}>Add to the comparison</button>
            <span id={`${id}-room`} className="text-sm text-muted">{room > 0 ? `Room for ${room} more.` : `${MAX_FINALISTS} cars is the most at once: untick one or remove a pasted listing.`}</span>
          </div>
        </div>
      </details>

      {cars.length < 2 ? (
        <p className="mt-4 text-sm text-muted">Add {cars.length === 0 ? "two or three cars" : "one more car"} to compare them side by side.</p>
      ) : (
        <>
          <div className="mt-5 max-w-3xl space-y-3" role="status">
            {r.lead ? <p className="font-semibold">{r.lead.why}</p> : <p className="font-semibold">{r.noLead}</p>}
            {r.scopeNote && <p className="rounded-md bg-warn-soft px-4 py-3 text-sm">{r.scopeNote}</p>}
          </div>
          {/* Focusable so keyboard users can scroll it sideways on small screens. */}
          <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Finalists compared (scrolls sideways on small screens)">
            <table className="w-full min-w-[40rem] text-left align-top">
              <thead>
                <tr className="border-b border-border-strong">
                  <th className="w-40 py-2 pr-4"><span className="sr-only">Fact</span></th>
                  {r.order.map((c, i) => (
                    <th key={c.id} scope="col" className="py-2 pr-4 align-bottom font-semibold">
                      <span className="block text-xs font-normal text-muted">{i + 1}{c.from === "pasted" ? " · pasted, not saved" : ""}</span>
                      {c.title}
                      {c.from === "pasted" && (
                        <button type="button" className="link ml-2 text-sm font-normal" onClick={() => setPasted((p) => p.filter((x) => x.id !== c.id))} aria-label={`Remove ${c.title} from the comparison`}>
                          Remove
                        </button>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows(r.lowest, byId, r.order).map((row) => (
                  <tr key={row.label} className="align-top">
                    <th scope="row" className="py-2.5 pr-4 text-sm font-medium text-muted">{row.label}</th>
                    {r.order.map((c) => <td key={c.id} className="nums py-2.5 pr-4">{row.cell(c)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 max-w-3xl text-sm text-muted">
            Order: no serious warning first, then the most checked, then the fewest open questions, then the lower figure of the same kind. A car is never put
            ahead because something about it is unknown, and an unknown cost is never counted as $0.
          </p>
        </>
      )}
    </section>
  );
}

const List = ({ items, empty, tone = "" }: { items: string[]; empty: string; tone?: string }) =>
  items.length ? <ul className={`space-y-1 text-sm ${tone}`}>{items.map((x) => <li key={x}>{x}</li>)}</ul> : <span className="text-sm text-muted">{empty}</span>;

function rows(lowest: Partial<Record<string, string>>, byId: Map<string, SavedCar>, cars: CompareCar[]): { label: string; cell: (c: CompareCar) => ReactNode }[] {
  const s = (c: CompareCar) => byId.get(c.id);
  const anySeller = cars.some((c) => c.snap.price.sellerTotal != null);
  const anySaved = cars.some((c) => s(c));
  return [
    {
      label: "Price figure",
      cell: (c) => {
        const p = c.snap.price;
        if (p.scope === "none") return <><span className="font-semibold text-warn">No usable price</span><span className="block text-sm text-muted">{p.gap}</span></>;
        const low = lowest[p.scope] === c.id;
        return (
          <>
            <span className={`font-semibold ${low ? "text-good" : ""}`}>{usd(p.subtotal)}</span>
            <span className="tag ml-2 bg-surface-muted text-foreground">{SCOPE_LABEL[p.scope]}</span>
            {low && <span className="block text-sm text-good">Lowest of the {SCOPE_LABEL[p.scope].toLowerCase()} figures</span>}
            <span className="block text-sm text-muted">{p.what}</span>
          </>
        );
      },
    },
    ...(anySeller
      ? [{ label: "Seller-reported total", cell: (c: CompareCar) => (c.snap.price.sellerTotal != null ? <><span>{usd(c.snap.price.sellerTotal)}</span><span className="block text-sm text-muted">What the seller said, not the ad: get it in writing</span></> : <span className="text-muted">–</span>) }]
      : []),
    {
      label: "Miles",
      cell: (c) => {
        const m = milesCell(c);
        return <><span className={`font-semibold ${c.snap.miles.disputed ? "text-warn" : ""}`}>{m.text}</span>{m.note && <span className="block text-sm text-muted">{m.note}</span>}</>;
      },
    },
    { label: "Serious warnings", cell: (c) => <List items={c.snap.concerns.filter((x) => x.severity === "stop").map((x) => x.title)} empty="None found so far" tone="text-bad" /> },
    { label: "Open questions", cell: (c) => <List items={c.snap.concerns.filter((x) => x.severity === "verify").map((x) => x.title)} empty="None found so far" /> },
    { label: "Fuel and upkeep a year", cell: (c) => (c.snap.running ? <>{usd(c.snap.running.perYear)} <span className="text-sm text-muted">estimate, {c.snap.running.label}</span></> : <span className="text-muted">Unknown (not $0): needs the full check&apos;s EPA match</span>) },
    { label: "Known costs so far", cell: (c) => <span className="text-sm">{knownCosts(c).text}</span> },
    { label: "Still missing", cell: (c) => <List items={missingInputs(c)} empty="Nothing on this list" tone="text-muted" /> },
    { label: "Next step", cell: (c) => <span className={`tag ${LEVEL_TAG[c.level]}`}>{c.verdict}</span> },
    ...(anySaved
      ? [
          { label: "Verify first", cell: (c: CompareCar) => { const sc = s(c); const lead = sc ? evidenceOf(sc).lead : null; return lead ? <span className="font-semibold text-warn">{lead}</span> : sc ? "–" : "Not saved"; } },
          ...(["seller", "lien", "title", "accident", "inspection"] as const).map((key) => ({
            label: evidenceStatus({ warnings: [] }).facts.find((f) => f.key === key)!.label,
            cell: (c: CompareCar) => { const sc = s(c); const f = sc ? evidenceOf(sc).facts.find((x) => x.key === key) : null; return f ? <FactCell f={f} /> : "–"; },
          })),
          { label: "Deal finder", cell: (c: CompareCar) => (s(c)?.details?.deal ? dealSummaryText(s(c)!.details!.deal!) : s(c) ? "Not run" : "–") },
          ...(["listing", "car", "price", "deal"] as const).map((area) => ({
            label: AREA_LABEL[area],
            cell: (c: CompareCar) => {
              const a = s(c)?.areas.find((x) => x.area === area);
              return a ? <><span className={`font-semibold ${STATUS[a.status].text}`}>{STATUS[a.status].word}</span><span className="block text-sm text-muted">{a.line}</span></> : "–";
            },
          })),
          { label: "Your notes", cell: (c: CompareCar) => <span className="text-sm">{s(c)?.note || "–"}</span> },
        ]
      : []),
  ];
}
