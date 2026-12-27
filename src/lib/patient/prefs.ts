/**
 * What a patient buyer can add to their rules (Settings, "Waiting for the right car"). Every field is optional and starts
 * empty: nothing here has a hidden default, and a cost nobody entered stays unknown. Kept in the account's settings, like
 * the rules (no table, no SQL). Three amounts stay apart and are never turned into one another:
 *  - the most to pay the seller, mandatory dealer charges included: the search's own price limit, not here;
 *  - `maxHome`: the most cash to spend getting the car home, everything included;
 *  - `reserve`: cash to still have afterwards. It's added to neither.
 * Whole dollars. Pure.
 */
export type Range = { low: number; high: number };

export type PatientPrefs = {
  maxHome: number | null;
  reserve: number | null;
  /** How much a farther car must save over a local one to be worth the trip. */
  minSavings: number | null;
  /** The farthest he'd pick a car up himself, in miles: a car inside it is local. */
  localMiles: number | null;
  /** A quote for bringing a car home, in cents a mile (shipping, or a one-way trip and the drive back). Never both. */
  perMile: Range | null;
  /** The part of that trip that doesn't grow with the miles: a one-way ticket, a night, tolls. */
  tripFixed: Range | null;
  /** A local mechanic's inspection. Empty: the usual range is used and said. */
  inspection: Range | null;
  keepYears: number | null;
  milesPerYear: number | null;
  /** What he'd really pay more for. Anything else (leather, a higher trim, a newer year) earns a car nothing. */
  values: string[];
};

export const NO_PREFS: PatientPrefs = { maxHome: null, reserve: null, minSavings: null, localMiles: null, perMile: null, tripFixed: null, inspection: null, keepYears: null, milesPerYear: null, values: [] };

/** Used, and said, when nothing is saved: a car this near is one he'd fetch himself. */
export const LOCAL_MILES = 100;

const whole = (v: unknown, min: number, max: number): number | null | undefined => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : undefined;
};
const range = (v: unknown, max: number): Range | null | undefined => {
  if (v == null) return null;
  const x = v as { low?: unknown; high?: unknown };
  const [low, high] = [whole(x.low, 0, max), whole(x.high, 0, max)];
  if (low === undefined || high === undefined || typeof v !== "object") return undefined;
  if (low == null && high == null) return null;
  const [a, b] = [low ?? high!, high ?? low!];
  return a <= b ? { low: a, high: b } : undefined;
};

/** Settings as they come back from the browser or the account; null when any field can't be right. */
export function parsePrefs(raw: unknown): PatientPrefs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const p = {
    maxHome: whole(r.maxHome, 500, 500_000), reserve: whole(r.reserve, 0, 1_000_000), minSavings: whole(r.minSavings, 0, 50_000), localMiles: whole(r.localMiles, 1, 3_000),
    perMile: range(r.perMile, 2_000), tripFixed: range(r.tripFixed, 20_000), inspection: range(r.inspection, 5_000),
    keepYears: whole(r.keepYears, 1, 30), milesPerYear: whole(r.milesPerYear, 500, 100_000),
  };
  if (Object.values(p).some((v) => v === undefined)) return null;
  const values = (Array.isArray(r.values) ? r.values : []).filter((v): v is string => typeof v === "string").map((v) => v.replace(/[^A-Za-z0-9 .&'/-]/g, "").trim().slice(0, 40)).filter(Boolean).slice(0, 6);
  return { ...(p as Omit<PatientPrefs, "values">), values };
}
