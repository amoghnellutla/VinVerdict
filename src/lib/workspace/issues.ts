/**
 * One issue per underlying concern, for "Compare finalists" (VV-R1). Pure and browser-safe.
 *
 * A saved car keeps its concerns as lines of text: the same accident can arrive as "Accident or damage reported" (the
 * ad), "Accident reported" (an older save) and "History shows 1 accident" (listing data). Counting those lines made a
 * car with one accident look worse than a car with a title and lien problem. Here every line is read into a stable
 * code (from the finding's id when the save kept it, else from its words, so old guest records group too), and lines
 * with the same code become one issue that keeps every line as evidence. Nothing stored is rewritten.
 *
 * Distinct concerns stay distinct: who can sell the car and the loan on it are two issues. Accidents on separate dates
 * stay counted inside the accident issue ("2 accidents reported"); a count is the largest any source gives, never a sum.
 */

import { accidentWords, isAccident } from "@/lib/cars/evidence-status";
import type { Concern } from "./snapshot";

export type IssueCode =
  | "payment-pressure"
  | "identity-conflict"
  | "seller-authority"
  | "lien"
  | "title-brand"
  | "no-inspection"
  | "accident-history"
  | "title-moved"
  | "fleet"
  | "rushed"
  | `other:${string}`;

export type Issue = {
  code: IssueCode;
  severity: "stop" | "verify";
  /** Blocks an overall winner: title authority, lien, branded title, an identity conflict, payment pressure. */
  blocks: boolean;
  /** One line for the issue ("Accident reported", "Lien on the title"). */
  text: string;
  /** Every saved line behind it, once each, sorted (so the order things were saved in never matters). */
  evidence: string[];
};

/** Finding ids (lib/scam/rules.ts, lib/live/merge.ts) that map to an issue code. */
const BY_ID: Record<string, IssueCode> = {
  curbstoning: "seller-authority",
  lien: "lien",
  "title-brand": "title-brand",
  "accident-reported": "accident-history",
  "live-accident": "accident-history",
  "pay-gift-card": "payment-pressure",
  "pay-wire": "payment-pressure",
  "pay-app-upfront": "payment-pressure",
  "deposit-first": "payment-pressure",
  "pay-third-party": "payment-pressure",
  "shipping-only": "payment-pressure",
  "vin-mismatch": "identity-conflict",
  "vin-invalid": "identity-conflict",
  "model-conflict": "identity-conflict",
  "live-cloned": "identity-conflict",
  "no-inspection": "no-inspection",
  "title-washing": "title-moved",
  fleet: "fleet",
  rushed: "rushed",
};

/** The same codes from a line's words, for saves that kept only the title. Order matters: first match wins. */
const BY_WORDS: [IssueCode, RegExp][] = [
  ["payment-pressure", /gift card|wire transfer|deposit before viewing|deposit upfront|shipping only|payment (?:is )?redirected|payable to (?:a |the )?(?:third party|relative|someone other)/i],
  ["identity-conflict", /vin doesn'?t match|vin is invalid|listed as an? .+, described as|\bcloned?\b/i],
  ["seller-authority", /title (is )?not in (the )?seller'?s name|title isn'?t in the seller'?s name|seller (is not|isn'?t) the (titled|registered|legal) owner|(open|jumped|floating) title/i],
  ["lien", /\blien\b|loan (is )?(still )?on (the )?(title|car)/i],
  ["title-brand", /^(?!.*reviews).*(\b(salvage|rebuilt|flood|lemon|branded)\b.*title|title.*\b(salvage|rebuilt|flood|branded)\b|total loss|lemon buyback)/i],
  ["no-inspection", /won'?t allow an inspection|inspection only after/i],
  ["title-moved", /title recently moved/i],
  ["fleet", /former (fleet|rental|commercial)|fleet or commercial|\brental car\b/i],
  ["rushed", /rushed sale/i],
];

const BLOCKING = new Set<IssueCode>(["payment-pressure", "identity-conflict", "seller-authority", "lien", "title-brand"]);
const RANK: IssueCode[] = ["payment-pressure", "identity-conflict", "seller-authority", "lien", "title-brand", "no-inspection", "accident-history", "title-moved", "fleet", "rushed"];
const rankOf = (code: IssueCode) => {
  const i = RANK.indexOf(code);
  return i < 0 ? RANK.length : i;
};

/** The words of a line with case, spacing and end punctuation ignored: "accident or damage reported " = "Accident or damage reported". */
export const lineKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[.!?;:,\s]+$/, "").trim();

/** The code for one saved line. A stored id is used only when it's one we know; otherwise the words decide. */
export function codeOf(c: Pick<Concern, "title" | "code">): IssueCode {
  const byId = c.code ? BY_ID[c.code] : undefined;
  if (byId) return byId;
  if (isAccident(c.title)) return "accident-history";
  for (const [code, re] of BY_WORDS) if (re.test(c.title)) return code;
  return `other:${lineKey(c.title)}`;
}

/** The concerns grouped into issues, most decisive first, the same whatever order they were saved in. */
export function groupIssues(concerns: Pick<Concern, "title" | "severity" | "code">[]): Issue[] {
  const by = new Map<IssueCode, { severity: "stop" | "verify"; lines: Map<string, string> }>();
  for (const c of concerns) {
    const title = c.title.trim();
    if (!title) continue;
    const code = codeOf(c);
    const g = by.get(code) ?? { severity: "verify" as const, lines: new Map<string, string>() };
    if (c.severity === "stop") g.severity = "stop";
    const k = lineKey(title);
    const had = g.lines.get(k);
    // Of two spellings of the same line, the same one is kept whatever the order.
    if (had == null || title < had) g.lines.set(k, title);
    by.set(code, g);
  }
  const out: Issue[] = [];
  for (const [code, g] of by) {
    const evidence = [...g.lines.values()].sort((a, b) => lineKey(a).localeCompare(lineKey(b)) || a.localeCompare(b));
    const text = code === "accident-history" ? accidentWords(evidence) : evidence[0];
    out.push({ code, severity: g.severity, blocks: BLOCKING.has(code), text, evidence });
  }
  return out.sort((a, b) =>
    Number(b.severity === "stop") - Number(a.severity === "stop") || Number(b.blocks) - Number(a.blocks) || rankOf(a.code) - rankOf(b.code) || a.code.localeCompare(b.code));
}

/**
 * The one next step that would most change the decision on a car, naming it ("the Civic"), or null when nothing is
 * open. Payment pressure comes first (stop the payment; never a negotiation), then who can sell it and the lien.
 */
export function nextAction(issues: Issue[], name: string): string | null {
  const has = (c: IssueCode) => issues.some((i) => i.code === c);
  const the = `the ${name}`;
  if (has("payment-pressure")) return `Don't pay anything for ${the} before you've seen the car and the title in person.`;
  if (has("identity-conflict")) return `Confirm the VIN on ${the} and on its title matches the ad.`;
  if (has("seller-authority") && has("lien")) return `Verify who can sell ${the} and how the lien will be cleared.`;
  if (has("seller-authority")) return `Verify who can sell ${the}.`;
  if (has("lien")) return `Verify how the lien on ${the} will be cleared.`;
  if (has("title-brand")) return `Get ${the}'s title history and a body-shop inspection before going further.`;
  if (has("no-inspection")) return `Ask whether ${the} can have a pre-purchase inspection; don't buy without one.`;
  if (has("accident-history")) return `Ask for ${the}'s damage report and repair records.`;
  if (has("fleet")) return `Ask for ${the}'s maintenance records (it was a fleet or rental car).`;
  if (has("rushed")) return `Take your time with ${the}: a seller rushing the sale is a reason to slow down.`;
  const first = issues[0];
  return first ? `For ${the}, ask about: ${first.text}.` : null;
}
