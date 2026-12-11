import type { ComplaintSummary, Recall, SafetyRating } from "@/lib/nhtsa/parse";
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
  /** NHTSA's overall crash rating for that year ("5-star", or "4–5-star" across body styles); null: not rated or not known. */
  stars: string | null;
};

export type YearNhtsa = { recalls: Recall[] | null; complaints: ComplaintSummary | null; ratings?: SafetyRating[] | null };

/** The overall star ratings NHTSA gave a model year's body styles, as one short label. */
export function starsLabel(ratings: SafetyRating[] | null | undefined): string | null {
  const all = [...new Set((ratings ?? []).map((r) => r.overall).filter((x): x is number => typeof x === "number" && x >= 1 && x <= 5))].sort();
  if (!all.length) return null;
  return all.length === 1 ? `${all[0]}-star` : `${all[0]}–${all[all.length - 1]}-star`;
}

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
      stars: starsLabel(n?.ratings),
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
  const worst = mostComplaints(rows);
  if (worst) {
    out.push(`${worst.row.year} has by far the most owner complaints (${worst.row.complaints!.toLocaleString("en-US")}, next ${worst.next.complaints!.toLocaleString("en-US")} for ${worst.next.year})${worst.row.topProblem ? `, most about ${worst.row.topProblem.toLowerCase()}` : ""}: read them before choosing that year.`);
  }
  return out;
}

/** The year with clearly the most complaints: 20 or more, and at least twice the next year's. */
function mostComplaints(rows: YearRow[]): { row: YearRow; next: YearRow } | null {
  const known = rows.filter((r) => r.complaints != null).sort((a, b) => b.complaints! - a.complaints!);
  return known.length >= 2 && known[0].complaints! >= 20 && known[0].complaints! >= 2 * known[1].complaints! ? { row: known[0], next: known[1] } : null;
}

/**
 * The same notes, short, for each car of a flagged year (shown on its card and in Top picks), so the warning is
 * where the choice is made. Same thresholds as `yearNotes`.
 */
export function yearWarnings(rows: YearRow[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const r of rows) if (r.parkIt) out.set(r.year, `${r.year} model year: a recall on some of these says to park it until fixed. Check this car's VIN for open recalls (NHTSA), or ask for proof it was done.`);
  const worst = mostComplaints(rows);
  if (worst) {
    const w = `${worst.row.year} has by far the most owner complaints of these years${worst.row.topProblem ? `, most about ${worst.row.topProblem.toLowerCase()}` : ""} (NHTSA)`;
    out.set(worst.row.year, out.has(worst.row.year) ? `${out.get(worst.row.year)} ${w}.` : `${w}.`);
  }
  return out;
}
