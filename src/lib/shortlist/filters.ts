/**
 * The Shortlist's search form (budget, ZIP, type), read from the page's URL. Pure.
 *
 * What was typed (the draft) is kept apart from what's applied to the search links. A value that can't be read is an
 * error shown next to its box, never dropped quietly: while any field has an error nothing is applied, so the links
 * can't search wider than the buyer asked. Empty means no limit, and the page says so.
 */

export type ShortlistField = "budget" | "zip" | "body";
export type ShortlistBody = "" | "Sedan" | "SUV";
export type FieldError = { field: ShortlistField; message: string };
export type AppliedFilters = { budget: number | null; zip: string | null; body: ShortlistBody };
export type ParsedFilters = {
  draft: Record<ShortlistField, string>;
  /** null while any field has an error. */
  applied: AppliedFilters | null;
  /** In the form's order, so the first one gets focus. */
  errors: FieldError[];
};

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

export const MAX_BUDGET = 1_000_000;
const NOT_ASCII = /[^\x00-\x7f]/;

/** Whole dollars; "$15,000", spaces and cents are fine (cents are dropped: it's a ceiling). */
export function parseBudget(raw: string): Parsed<number | null> {
  const s = raw.trim();
  if (!s) return { ok: true, value: null };
  if (NOT_ASCII.test(s)) return { ok: false, message: "Use the digits 0–9 for the budget." };
  if (/^\$?\s*-/.test(s)) return { ok: false, message: "Budget must be more than $0. Leave it empty for no limit." };
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.exec(s);
  if (!m) return { ok: false, message: "Enter a whole-dollar amount like 15000 or $15,000." };
  const digits = m[1].replace(/,/g, "");
  const value = digits.replace(/^0+/, "").length > 7 ? Infinity : Number(digits);
  if (value <= 0) return { ok: false, message: "Budget must be more than $0. Leave it empty for no limit." };
  if (value > MAX_BUDGET) return { ok: false, message: `Budget can be at most $${MAX_BUDGET.toLocaleString("en-US")}.` };
  return { ok: true, value };
}

/** A 5-digit US ZIP, leading zeros kept; ZIP+4 is read as its first five digits. Syntax only: it isn't looked up. */
export function parseZip(raw: string): Parsed<string | null> {
  const s = raw.trim();
  if (!s) return { ok: true, value: null };
  if (NOT_ASCII.test(s)) return { ok: false, message: "Use the digits 0–9 for the ZIP." };
  if (/^\d{1,4}$/.test(s)) return { ok: false, message: "Enter all 5 digits of the ZIP (for example 08540)." };
  const m = /^(\d{5})(?:-\d{4})?$/.exec(s);
  if (!m) return { ok: false, message: "Enter a 5-digit ZIP like 08540." };
  if (m[1] === "00000") return { ok: false, message: "00000 isn't a US ZIP code." };
  return { ok: true, value: m[1] };
}

function parseBody(raw: string): Parsed<ShortlistBody> {
  return raw === "" || raw === "Sedan" || raw === "SUV" ? { ok: true, value: raw } : { ok: false, message: "Choose Any, Sedan or SUV." };
}

const LABEL: Record<ShortlistField, string> = { budget: "budget", zip: "ZIP", body: "type" };

export function parseShortlistFilters(sp: Record<string, string | string[] | undefined>): ParsedFilters {
  const errors: FieldError[] = [];
  const draft = { budget: "", zip: "", body: "" } as Record<ShortlistField, string>;
  const read = <T,>(field: ShortlistField, parse: (s: string) => Parsed<T>): T | undefined => {
    const v = sp[field];
    if (Array.isArray(v)) {
      draft[field] = v[0] ?? "";
      errors.push({ field, message: `Only one ${LABEL[field]}, please.` });
      return undefined;
    }
    draft[field] = v ?? "";
    const r = parse(draft[field]);
    if (!r.ok) {
      errors.push({ field, message: r.message });
      return undefined;
    }
    return r.value;
  };
  // Form order: budget, ZIP, type.
  const budget = read("budget", parseBudget);
  const zip = read("zip", parseZip);
  const body = read("body", parseBody);
  const applied = errors.length ? null : { budget: budget ?? null, zip: zip ?? null, body: body ?? "" };
  return { draft, applied, errors };
}

/** "Sedan · under $15,000 · near 08540", or what no limit means. */
export function describeApplied(a: AppliedFilters): string {
  return [
    a.body || "Any type",
    a.budget ? `under $${a.budget.toLocaleString("en-US")}` : "no budget limit",
    a.zip ? `near ${a.zip}` : "any location",
  ].join(" · ");
}
