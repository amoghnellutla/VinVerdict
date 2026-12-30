/**
 * Test-only: a second, separately written answer to "may this car be recommended?", from plain facts. It shares no code
 * with ./gates.ts or lib/searches/eligibility, so a mistake in one shows as a difference (parity.audit.test.ts). It says
 * only the outcome, never why, and no page or alert reads it. Below it, the
 * same for the money: rates typed in again, whole cents, one rounding rule (disprove.audit.test.ts).
 */
export type RawReport = {
  /** Its own date, in days before now; null: undated. */
  days: number | null;
  title?: "clean" | "branded";
  loan?: "owed" | "released" | "none";
  accidents?: number;
  /** It says "no damage" too, not only "no accidents". */
  damageFree?: boolean;
  previousOwners?: number;
  totalOwners?: number;
  use?: "personal" | "rental" | "fleet" | "rideshare" | "government" | "taxi" | "commercial";
  /** The whole report, with its dated rows, not a summary. */
  whole?: boolean;
  auction?: "listed" | "sold";
  service?: "every-item" | "some" | "declined";
  battery?: { result: "excellent" | "good" | "poor"; days: number; proven: boolean };
  openRecalls?: number;
};
export type RawCar = {
  year: number;
  vinYear: number;
  body: "sedan" | "hatchback" | "unknown";
  gearbox: "automatic" | "manual" | "unknown";
  mpg: [low: number, high: number] | null;
  hybrid: boolean | "unknown";
  miles: number | null;
  adSays: ("manual" | "damage" | "accident")[];
  reports: RawReport[];
  seller: "dealer" | "private";
  hoursSinceSeen: number;
  feesKnown: boolean;
  value: "saves" | "costs-more" | "too-few" | null;
  deepCheck: boolean;
};
export type RawLimits = { firstYear: number; mpg: number; previousOwners: number };

export function referenceOutcome(c: RawCar, max: RawLimits): "excluded" | "review" | "checking" | "best" {
  const recent = (days: number | null, limit: number) => days !== null && days >= 0 && days < limit;
  const any = (f: (r: RawReport) => unknown) => c.reports.some((r) => !!f(r));
  let out = false, split = false, missing = false;

  // The car itself.
  if (c.year !== c.vinYear) split = true;
  else if (c.year < max.firstYear) out = true;
  if (c.body === "hatchback") out = true;
  if (c.body === "unknown") missing = true;
  const adManual = c.adSays.includes("manual");
  if (c.gearbox === "manual" || (c.gearbox === "unknown" && adManual)) out = true;
  if (c.gearbox === "automatic" && adManual) split = true;
  if (c.gearbox === "unknown") missing = true;
  if (c.mpg && c.mpg[1] < max.mpg) out = true;
  if (!c.mpg || c.mpg[0] < max.mpg) missing = true;

  // Its title.
  if (any((r) => r.title === "branded")) out = true;
  if (!any((r) => r.title === "clean" && recent(r.days, 90))) missing = true;
  const loans = c.reports.filter((r) => r.loan).sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9));
  if (loans.length ? loans[0].loan === "owed" : !any((r) => r.whole && recent(r.days, 90))) missing = true;
  if (c.seller === "private") missing = true;

  // Accidents and damage. Only the ad's word against a dated report is a disagreement.
  const zero = any((r) => r.accidents === 0);
  if (any((r) => (r.accidents ?? 0) > 0)) out = true;
  else if (c.adSays.includes("accident")) { if (zero) split = true; else out = true; }
  else if (c.adSays.includes("damage")) split = true;
  if (!any((r) => r.accidents === 0 && r.damageFree && recent(r.days, 30))) missing = true;

  // Owners before today's. One of a total may be today's.
  const over = any((r) => (r.previousOwners ?? 0) > max.previousOwners || (r.totalOwners ?? 0) > max.previousOwners + 1);
  const under = any((r) => r.previousOwners !== undefined && r.previousOwners <= max.previousOwners && recent(r.days, 90));
  if (over) { if (under) split = true; else out = true; }
  const unclear = any((r) => r.totalOwners === max.previousOwners + 1);
  if (!under && (unclear || !any((r) => r.totalOwners !== undefined && r.totalOwners <= max.previousOwners && recent(r.days, 90)))) missing = true;

  // Use.
  if (any((r) => r.use && ["rental", "fleet", "rideshare", "government", "taxi"].includes(r.use))) out = true;
  if (any((r) => r.use === "commercial")) { missing = true; if (any((r) => r.use === "personal")) split = true; }
  if (!any((r) => r.use === "personal" && recent(r.days, 90))) missing = true;

  // Auctions: a sale puts it out, a listing is a question, and only a whole report can show there was none.
  if (any((r) => r.auction === "sold")) out = true;
  if (any((r) => r.auction === "listed") || !any((r) => r.whole && recent(r.days, 90))) missing = true;

  // Service, battery, recalls.
  if (any((r) => r.service === "declined")) out = true;
  if (!any((r) => r.service === "every-item")) missing = true;
  if (c.hybrid === "unknown") missing = true;
  if (c.hybrid === true) {
    const tests = c.reports.flatMap((r) => (r.battery ? [r.battery] : []));
    const poor = tests.filter((t) => t.result === "poor").map((t) => t.days);
    const top = Math.min(...tests.filter((t) => t.result === "excellent").map((t) => t.days));
    if (poor.length) { if (top < Math.min(...poor)) split = true; else out = true; }
    if (!tests.some((t) => t.result === "excellent" && t.proven && t.days === top) || !recent(top, 90)) missing = true;
    if (tests.some((t) => t.result === "good" && t.days < top)) missing = true;
  }
  if (any((r) => (r.openRecalls ?? 0) > 0) || !any((r) => r.openRecalls === 0 && recent(r.days, 30))) missing = true;

  // The offer and its price.
  if (c.miles === null || c.miles < 100 || !c.feesKnown || c.hoursSinceSeen >= 24) missing = true;
  if (c.value === "costs-more") out = true;
  if (c.value !== "saves") missing = true;
  if (!c.deepCheck) missing = true;

  return out ? "excluded" : split ? "review" : missing ? "checking" : "best";
}

// ---------- the money, in whole cents ----------

/** New Jersey, typed in from the state's own pages (treasury/taxation/moveqa, mvc/vehicles/regfees) and not from lib/costs, so a slip there shows. */
const NJ = { taxPer100k: 6_625, title: 60_00, plateLight: 46_50, plateHeavy: 71_50 };
/** One rounding rule: tax to the nearest cent, half a cent up. Everything else is exact. */
const taxOn = (cents: number) => Math.floor((cents * NJ.taxPer100k + 50_000) / 100_000);

/** An older car from a dealer, registered in New Jersey: what it costs before anyone travels, in cents. `extras`: every required charge. */
export function referenceCost(c: { ask: number; fee: number; extras: number[] }): { cash: number; low: number; high: number } {
  const cash = c.ask + c.fee + c.extras.reduce((a, b) => a + b, 0);
  const paid = cash + taxOn(cash) + NJ.title;
  return { cash, low: paid + NJ.plateLight, high: paid + NJ.plateHeavy };
}

/**
 * Whether a saving may be claimed for a car among others of its year, miles, trim and town, each with one price that holds
 * its fees: the trip is the same for all, so only the asks, the tax on them and this car's unknown weight class are left.
 * The lower quarter by hand: the place a quarter of the way along the sorted list, between two cars in proportion. In cents.
 */
export function referenceSaving(ask: number, others: number[]): number | null {
  if (others.length < 5) return null;
  const sorted = [...others].sort((a, b) => a - b);
  const quarters = sorted.length - 1, before = Math.floor(quarters / 4), rest = quarters % 4;
  const at = rest ? (sorted[before] * (4 - rest) + sorted[before + 1] * rest) / 4 : sorted[before];
  return Math.round(at) + taxOn(Math.round(at)) - (ask + taxOn(ask)) - (NJ.plateHeavy - NJ.plateLight);
}
