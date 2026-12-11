/**
 * The US model-year generations of the cars Amogh shops for (Camry Hybrid 2013+, Accord Hybrid 2014+), so each car is
 * judged against its own generation, not against a newer or older body. Pure.
 *
 * Checked 2026-12-10:
 * - Which model years had a hybrid: FuelEconomy.gov's own model lists per year (official). "Camry Hybrid" 2012-2024;
 *   from 2025 every Camry is a hybrid ("Camry HEV" only). "Accord Hybrid" 2014, 2015, then 2017 on (none for 2016).
 * - Where each generation starts and ends (US model years): the generation pages (REF.camryXV50 and the rest). The
 *   XV50's US refresh year isn't stated there, so 2012-2017 stays one generation; the XV70 and the 10th-generation
 *   Accord were refreshed for 2021, the 9th-generation Accord for 2016.
 */

import { REF, type SourceRef } from "@/lib/sources";

export type Generation = {
  make: string;
  model: string;
  /** "XV70", "10th generation". */
  name: string;
  from: number;
  /** Last model year; null while it's still sold. */
  to: number | null;
  /** The model year a mid-cycle refresh started, when the source states it. */
  refresh: number | null;
  /** Every car of the generation is a hybrid (2025+ Camry). */
  allHybrid?: boolean;
  /** Model years of the generation with no hybrid at all (2016 Accord). */
  noHybrid?: number[];
  source: SourceRef;
};

export const GENERATIONS: Generation[] = [
  { make: "Toyota", model: "Camry", name: "XV50", from: 2012, to: 2017, refresh: null, source: REF.camryXV50 },
  { make: "Toyota", model: "Camry", name: "XV70", from: 2018, to: 2024, refresh: 2021, source: REF.camryXV70 },
  { make: "Toyota", model: "Camry", name: "XV80", from: 2025, to: null, refresh: null, allHybrid: true, source: REF.camryXV80 },
  { make: "Honda", model: "Accord", name: "9th generation", from: 2013, to: 2017, refresh: 2016, noHybrid: [2013, 2016], source: REF.accord9 },
  { make: "Honda", model: "Accord", name: "10th generation", from: 2018, to: 2022, refresh: 2021, source: REF.accord10 },
  { make: "Honda", model: "Accord", name: "11th generation", from: 2023, to: null, refresh: null, source: REF.accord11 },
];

const same = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.toLowerCase();

/** The generation a car belongs to, or null when the table doesn't cover it. */
export function generationOf(make: string | null | undefined, model: string | null | undefined, year: number | null | undefined): Generation | null {
  if (!year) return null;
  return GENERATIONS.find((g) => same(make, g.make) && same(model, g.model) && year >= g.from && (g.to == null || year <= g.to)) ?? null;
}

/** "2018–2024 Camry Hybrid (XV70)", "2025 and newer Camry (XV80, all hybrid)". */
export function generationText(g: Generation, hybrid = true): string {
  const years = g.to == null ? `${g.from} and newer` : `${g.from}–${g.to}`;
  return `${years} ${g.model}${hybrid && !g.allHybrid ? " Hybrid" : ""} (${g.name}${g.allHybrid ? ", all hybrid" : ""})`;
}

/** Every car of this model year is a hybrid, whatever the ad says (2025+ Camry: FuelEconomy.gov lists only "Camry HEV"). */
export const alwaysHybrid = (make: string | null | undefined, model: string | null | undefined, year: number | null | undefined) => !!generationOf(make, model, year)?.allHybrid;

/** No hybrid was made that model year (a "2016 Accord Hybrid" is a gas Accord, or the year is wrong). */
export const noHybridThatYear = (make: string | null | undefined, model: string | null | undefined, year: number | null | undefined) =>
  !!year && !!generationOf(make, model, year)?.noHybrid?.includes(year);
