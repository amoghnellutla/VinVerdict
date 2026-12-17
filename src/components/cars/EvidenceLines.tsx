import type { EvidenceStatus, Fact, FactState } from "@/lib/cars/evidence-status";

/** Each state in words and in color, so it never rests on color alone. */
const STATE: Record<FactState, { word: string; text: string }> = {
  bad: { word: "Reported", text: "text-bad" },
  check: { word: "Check", text: "text-warn" },
  claimed: { word: "Claim", text: "text-warn" },
  ok: { word: "On record", text: "text-good" },
  unchecked: { word: "Not checked", text: "text-muted" },
};

function Sources({ f }: { f: Fact }) {
  if (!f.sources.length) return null;
  return (
    <details className="text-sm text-muted">
      <summary className="cursor-pointer">{f.sources.length === 1 ? "Source" : `${f.sources.length} sources`}</summary>
      <ul className="mt-1 space-y-0.5 pl-4">
        {f.sources.map((s) => <li key={`${s.from}|${s.said}`}>{s.from}: {s.said}</li>)}
      </ul>
    </details>
  );
}

/**
 * A saved car's evidence on its card: the question to settle first, then one line per fact that has something on it
 * (nothing-checked-yet facts are left to the comparison), then the other warnings once each.
 */
export function EvidenceList({ e }: { e: EvidenceStatus }) {
  const shown = e.facts.filter((f) => f.state !== "unchecked");
  if (!e.lead && !shown.length && !e.rest.length) return null;
  return (
    <div className="mt-1 space-y-1 text-sm">
      {e.lead && <p className="font-semibold text-warn">{e.lead}</p>}
      {shown.length > 0 && (
        <ul className="space-y-1">
          {shown.map((f) => (
            <li key={f.key}>
              <span className={`font-semibold ${STATE[f.state].text}`}>{f.label}:</span> {f.text}
              <Sources f={f} />
            </li>
          ))}
        </ul>
      )}
      {e.rest.length > 0 && <p className="text-muted">{e.rest.slice(0, 3).join(" · ")}</p>}
    </div>
  );
}

/** One fact in the comparison: its state in words, the line, and its sources one click in. */
export function FactCell({ f }: { f: Fact }) {
  return (
    <>
      <span className={`font-semibold ${STATE[f.state].text}`}>{STATE[f.state].word}</span>
      <span className="block text-sm">{f.text}</span>
      <Sources f={f} />
    </>
  );
}
