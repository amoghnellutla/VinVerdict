import { changeText, usdCents, type Ledger, type Requirement } from "@/lib/dealsheet/ledger";

const REQ: Record<Requirement, string> = {
  required: "Required",
  included: "In the price",
  optional: "Optional",
  unclear: "Ask if required",
  removed: "Removed (seller says)",
  declined: "Declined",
};
const CONF = { stated: "stated", seller: "seller-reported", read: "read from the paper", unknown: "not given" } as const;

/**
 * The price ledger (lib/dealsheet/ledger): one total per document (the ad, the seller's quote, the paperwork), kept
 * apart, with what's still to settle; every line, its source and what replaced it one click in. Plain text only.
 */
export function PriceLedger({ ledger }: { ledger: Ledger }) {
  const docOf = (id: string) => ledger.docs.find((d) => d.id === id);
  const replacedBy = (id: string | null) => {
    if (!id) return "";
    const line = ledger.lines.find((x) => x.id === id);
    return line ? `${docOf(line.doc)?.label ?? ""}: ${line.label}` : `${docOf(id)?.label ?? ""} (not on it)`;
  };
  return (
    <div className="rounded-md border border-border px-4 py-3 text-sm" aria-labelledby="price-ledger-title">
      <p id="price-ledger-title" className="font-semibold">The price, document by document</p>
      <ol className="mt-2 space-y-2">
        {ledger.scenarios.map((s, i) => {
          const change = changeText(s, ledger.scenarios[i - 1]);
          return (
            <li key={s.doc} className="[overflow-wrap:anywhere]">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">{s.label}{s.date ? <span className="font-normal text-muted"> ({s.date})</span> : null}</span>
                <span className="nums">
                  {s.beforeTax != null ? `${usdCents(s.beforeTax)} before tax and registration` : "Total unknown: an amount isn't given"}
                </span>
              </span>
              {change && <span className="block text-muted">{change}{s.kind === "seller" ? " (seller-reported until it's in writing)" : ""}.</span>}
              {(s.taxes != null || s.registration != null || s.deposit != null || s.tradeIn != null || s.financing != null || s.optional > 0) && (
                <span className="nums block text-muted">
                  {[
                    s.taxes != null ? `tax ${usdCents(s.taxes)}` : null,
                    s.registration != null ? `registration ${usdCents(s.registration)}` : null,
                    s.optional > 0 ? `optional products not counted ${usdCents(s.optional)}` : null,
                    s.deposit != null ? `down payment or deposit ${usdCents(s.deposit)} (paid toward it, not off it)` : null,
                    s.tradeIn != null ? `trade-in ${usdCents(s.tradeIn)}` : null,
                    s.financing != null ? `amount financed ${usdCents(s.financing)}` : null,
                  ].filter(Boolean).join("; ")}
                </span>
              )}
              {s.unresolved.map((u) => <span key={u} className="block font-semibold text-warn">{u}</span>)}
            </li>
          );
        })}
      </ol>
      <details className="mt-2">
        <summary className="cursor-pointer text-muted">Every line, its source and what replaced it</summary>
        <ul className="mt-2 divide-y divide-border">
          {ledger.lines.map((x) => (
            <li key={x.id} className={`py-1.5 [overflow-wrap:anywhere] ${x.supersededBy ? "text-muted" : ""}`}>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>{x.supersededBy ? <s>{x.label}</s> : x.label}</span>
                <span className="nums">{x.cents != null ? usdCents(x.cents) : "amount not given"}</span>
              </span>
              <span className="block text-xs text-muted">
                {docOf(x.doc)?.label}, {CONF[x.confidence]}; {REQ[x.requirement]}{x.charged ? "" : ", not counted"}
                {x.note ? `. ${x.note}` : ""}
                {x.supersededBy ? `. Replaced by ${replacedBy(x.supersededBy)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
