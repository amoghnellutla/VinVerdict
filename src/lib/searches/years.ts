import type { ComplaintSummary, Recall } from "@/lib/nhtsa/parse";
import type { Reviewed } from "./review";

/**
 * "Which year should I buy?" for one saved search: each model year in its range, with what the search found (how many
 * cars, the middle and the cheapest price plus fee) beside NHTSA's free record for that year (recalls, owner
 * complaints, crash or fire reports, the most-reported problem area, and whether a recall says to park it or park it
 * outside). Facts only: counts grow with how many were sold and how long they've been on the road, so the notes only
 * name the year with clearly the most complaints among years close together, and recalls that say not to drive it.
 */
export type YearRow = {
  year: number;
  cars: number;
  middle: number | null;
  cheapest: number | null;
  recalls: number | null;
  /** A recall for this year says to park it, or park it outside (fire risk), until fixed. */
  parkIt: boolean;
  complaints: number | null;
  crashOrFire: number | null;
  topProblem: string | null;
};

export type YearNhtsa = { recalls: Recall[] | null; complaints: ComplaintSummary | null };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const title = (s: string) => s.toLowerCase().replace(/(^|[\s/,:-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());

export function yearRows(minYear: number, maxYear: number, found: Reviewed[], nhtsa: Record<number, YearNhtsa>): YearRow[] {
  const rows: YearRow[] = [];
  for (let year = minYear; year <= maxYear; year++) {
    const mine = found.filter((r) => r.car.year === year && !r.stop && !r.car.miss);
    const n = nhtsa[year];
    const c = n?.complaints ?? null;
    rows.push({
      year,
      cars: mine.length,
      middle: median(mine.map((r) => r.cost)),
      cheapest: mine.length ? Math.min(...mine.map((r) => r.cost)) : null,
      recalls: n?.recalls ? n.recalls.length : null,
      parkIt: !!n?.recalls?.some((r) => r.parkIt || r.parkOutside),
      complaints: c ? c.total : null,
      crashOrFire: c ? (c.crashOrFire ?? c.crashes + c.fires) : null,
      topProblem: c?.topComponents[0] ? title(c.topComponents[0].component) : null,
    });
  }
  return rows;
}

/**
 * What the table says, in words. The most complaints is named only when it's at least twice the next-highest year
 * and that year has 20 or more (a small count tells little); park-it recalls are always named.
 */
export function yearNotes(rows: YearRow[]): string[] {
  const out: string[] = [];
  const park = rows.filter((r) => r.parkIt).map((r) => r.year);
  if (park.length) out.push(`${park.join(", ")}: a recall says to park it (or park it outside) until it's fixed. Ask for proof the recall work was done before you drive one.`);
  const known = rows.filter((r) => r.complaints != null).sort((a, b) => b.complaints! - a.complaints!);
  if (known.length >= 2 && known[0].complaints! >= 20 && known[0].complaints! >= 2 * known[1].complaints!) {
    out.push(`${known[0].year} has by far the most owner complaints (${known[0].complaints!.toLocaleString("en-US")}, next ${known[1].complaints!.toLocaleString("en-US")} for ${known[1].year})${known[0].topProblem ? `, most about ${known[0].topProblem.toLowerCase()}` : ""}: read them before choosing that year.`);
  }
  return out;
}
