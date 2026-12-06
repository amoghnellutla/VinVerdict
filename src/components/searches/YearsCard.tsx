import { ExternalLink } from "@/components/ExternalLink";
import { usd } from "@/lib/format";
import { REF } from "@/lib/sources";
import type { YearRow } from "@/lib/searches/years";
import { yearNotes } from "@/lib/searches/years";

/** "Which year?": each model year in the search, what was found beside NHTSA's record for it (free, cached). */
export function YearsCard({ rows, name }: { rows: YearRow[]; name: string }) {
  if (rows.length < 2 || rows.every((r) => r.complaints == null && r.recalls == null)) return null;
  const notes = yearNotes(rows);
  return (
    <details className="card" open={notes.length > 0}>
      <summary className="cursor-pointer font-semibold">Which year? Prices beside each year&apos;s recalls and complaints</summary>
      {notes.length > 0 && (
        <ul className="mt-2 space-y-1">
          {notes.map((n) => <li key={n} className="text-warn">{n}</li>)}
        </ul>
      )}
      <div className="mt-2 overflow-x-auto" tabIndex={0} role="region" aria-label={`${name} by model year`}>
        <table className="nums w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1.5 pr-3 font-medium">{name}</th>
              <th className="py-1.5 pr-3 font-medium">Found</th>
              <th className="py-1.5 pr-3 font-medium">Middle price</th>
              <th className="py-1.5 pr-3 font-medium">Cheapest</th>
              <th className="py-1.5 pr-3 font-medium">Recalls</th>
              <th className="py-1.5 pr-3 font-medium">Complaints</th>
              <th className="py-1.5 pr-3 font-medium">Crash or fire</th>
              <th className="py-1.5 pr-3 font-medium">Most reported</th>
              <th className="py-1.5 font-medium">Crash rating</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border border-y border-border">
            {rows.map((r) => (
              <tr key={r.year}>
                <th scope="row" className="py-1.5 pr-3 text-left font-semibold">{r.year}</th>
                <td className="py-1.5 pr-3">{r.cars}</td>
                <td className="py-1.5 pr-3">{r.middle != null ? usd(r.middle) : "–"}</td>
                <td className="py-1.5 pr-3">{r.cheapest != null ? usd(r.cheapest) : "–"}</td>
                <td className={`py-1.5 pr-3 ${r.parkIt ? "font-semibold text-bad" : ""}`}>{r.recalls ?? "–"}{r.parkIt ? " (park it)" : ""}</td>
                <td className="py-1.5 pr-3">{r.complaints?.toLocaleString("en-US") ?? "–"}</td>
                <td className="py-1.5 pr-3">{r.crashOrFire ?? "–"}</td>
                <td className="py-1.5 pr-3">{r.topProblem ?? "–"}</td>
                <td className="py-1.5">{r.stars ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-muted">
        Prices are price plus dealer fee among the cars this search found that fit (no serious warnings). Recalls, owner complaints and the overall crash rating (5 stars is best) are NHTSA&apos;s for each model year; counts grow with how many were sold and how long they&apos;ve been on the road, so compare years close together.{" "}
        <ExternalLink href={REF.nhtsaRecalls.href} className="link">{REF.nhtsaRecalls.name}</ExternalLink> (check a car&apos;s open recalls by its VIN).
      </p>
    </details>
  );
}
