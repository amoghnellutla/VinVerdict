/**
 * Spreadsheet-safe text for any CSV or TSV VinVerdict writes (formula injection, OWASP "CSV Injection"). A listing's
 * words are someone else's: "=HYPERLINK(...)", "+cmd|...", "@SUM(...)" or a leading tab or carriage return would run
 * as a formula when the file is opened in Excel, Sheets or LibreOffice. Such a value gets a leading apostrophe, which
 * the spreadsheet shows as plain text. Numbers stay numbers (a negative amount isn't text that starts with "-").
 * The .xlsx writer (lib/xlsx.ts) never writes formulas and marks such text with Excel's own quote prefix instead.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/** The text, neutralised if a spreadsheet would read it as a formula. */
export function safeCell(v: string | number | null | undefined): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  return FORMULA_START.test(v) ? `'${v}` : v;
}

/** One CSV field: neutralised, then quoted when it holds a comma, quote or line break (RFC 4180). */
export function csvField(v: string | number | null | undefined): string {
  const s = safeCell(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole CSV file (CRLF lines, as Excel expects). */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n");
}
