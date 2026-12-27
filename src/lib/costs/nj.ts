/**
 * New Jersey MVC fees (PLAN.md feature A): title and registration. NJ is the
 * one state with a full fee breakdown; other states get an editable fee line
 * (see outTheDoor.ts). NJ sales tax is in stateTax.ts with the other states.
 *
 * Rates checked on 2026-11-08 against official NJ sources (links below).
 * Re-check them yearly. MVC says to confirm with its fee calculator.
 */

export const NJ_RATES = {
  asOf: "2026-11-08",
  /** On the purchase price of a new or used vehicle, since 2018-01-01. Private sales pay it at the MVC. */
  salesTaxRate: 0.06625,
  titleFee: 60,
  titleFeeOneLien: 85,
  /** Passenger "weight class 7/8" basic registration, per year. Plates are included. */
  registration: {
    light: { recent: 59, older: 46.5 },
    heavy: { recent: 84, older: 71.5 },
  },
  /** Moving plates from another car, plus any prorated weight-class difference (MVC fee page, checked 2026-12-24). */
  transferFee: 4.5,
  /** MVC splits weight classes at 3,500 lb (shipping weight). */
  weightSplitLb: 3500,
  inspection: { low: 100, high: 250 },
  sources: {
    salesTax: "https://www.nj.gov/treasury/taxation/moveqa.shtml",
    fees: "https://www.nj.gov/mvc/vehicles/regfees.htm",
    privateSale: "https://www.nj.gov/mvc/vehicles/preowntitle.htm",
  },
} as const;

export type WeightClass = "light" | "heavy";

export type CostLine = { label: string; amount: number; note?: string };

/**
 * "Within 2 years" on the MVC table: this model year or last year's (or next
 * year's). Older cars pay the lower rate.
 */
export function isRecentModel(modelYear: number | null, now = new Date()): boolean {
  return modelYear != null && modelYear >= now.getFullYear() - 1;
}

/** Weight class from curb weight if known, otherwise a body-type guess. */
export function guessWeightClass(curbWeightLb: number | null, body: string | null): { value: WeightClass; estimated: boolean } {
  if (curbWeightLb && curbWeightLb > 0) {
    return { value: curbWeightLb > NJ_RATES.weightSplitLb ? "heavy" : "light", estimated: false };
  }
  const heavyBody = /sport utility|suv|crossover|minivan|van|pickup|truck|wagon/i.test(body ?? "");
  return { value: heavyBody ? "heavy" : "light", estimated: true };
}

/**
 * What the title and registration lines assume, with what each would cost otherwise. Checked on the MVC's fee page on
 * 2026-12-24: title $60, or $85 with a lien; registration by the maker's shipping weight and the car's age; moving
 * plates from another car costs $4.50 plus any difference between weight classes.
 */
export function njAssumed(i: { modelYear: number | null; weightClass: WeightClass; financed: boolean; now?: Date }): string {
  const age = isRecentModel(i.modelYear, i.now) ? "recent" : "older";
  const reg = NJ_RATES.registration;
  const lines = njFeeLines(i);
  const usd = (n: number) => `$${n.toFixed(2)}`;
  const other = i.weightClass === "light" ? "heavy" : "light";
  return `The ${usd(lines.reduce((s, l) => s + l.amount, 0))} in New Jersey fees is ${lines.map((l) => `${usd(l.amount)} ${l.label.toLowerCase()}`).join(" and ")}. Assumed: ${i.financed ? "a loan" : "a cash purchase"} (${i.financed ? `${usd(NJ_RATES.titleFee)} without a lien` : `${usd(NJ_RATES.titleFeeOneLien)} title with a loan`}), a shipping weight ${i.weightClass === "light" ? "under" : "over"} 3,500 lb (${usd(reg[other][age])} registration ${other === "heavy" ? "over" : "under"} it), and new plates (moving yours is $${NJ_RATES.transferFee.toFixed(2)} plus any weight-class difference).`;
}

/** NJ MVC title + one year of registration. Sales tax lives in stateTax.ts. */
export function njFeeLines(i: { modelYear: number | null; weightClass: WeightClass; financed: boolean; now?: Date }): CostLine[] {
  const reg = NJ_RATES.registration[i.weightClass][isRecentModel(i.modelYear, i.now) ? "recent" : "older"];
  return [
    { label: i.financed ? "Title (with a lien)" : "Title", amount: i.financed ? NJ_RATES.titleFeeOneLien : NJ_RATES.titleFee },
    { label: "Registration, 1 year (plates included)", amount: reg, note: `${i.weightClass === "heavy" ? "Over" : "Under"} 3,500 lb` },
  ];
}
