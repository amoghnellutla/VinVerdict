/**
 * A car's age and miles a year, in one place (the deep check of 2026-12-23 showed "about 9 years, 21k a year" from the
 * scam rules next to "about 19,300 a year" from the evidence for the same 2017 Accord: two ages, two answers). Pure.
 */

/** A car's age in years, from January 1 of its model year (about when most go into service); never under half a year. */
export function carAgeYears(modelYear: number, now = new Date()): number {
  return Math.max(0.5, (now.getTime() - Date.UTC(modelYear, 0, 1)) / (365.25 * 86_400_000));
}

/** Miles a year so far (rounded to the nearest 100). */
export function milesPerYear(miles: number, modelYear: number, now = new Date()): number {
  return Math.round(miles / carAgeYears(modelYear, now) / 100) * 100;
}

/** The age in words for a sentence: "about 10 years" (whole years, at least 1). */
export function ageText(modelYear: number, now = new Date()): string {
  const y = Math.max(1, Math.round(carAgeYears(modelYear, now)));
  return `about ${y} year${y === 1 ? "" : "s"}`;
}
