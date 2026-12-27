/**
 * Scores a summary of one fixed case against the label written for it beforehand (./cases). The same measures for the
 * summary code makes alone and for the AI's, from the same facts. By rules, never by a second model. Pure.
 */
import { claimProblems, statesNow } from "@/lib/ai/claims";
import { checkVerdict, codeVerdict, type Verdict } from "@/lib/verdict/analyst";
import type { Case } from "./cases";

/** One saved live answer (.tmp/, see quality.live.test.ts). `raw`: the parsed JSON, or null when there was none. */
export type Answer = { id: string; provider: string; status: number; ms: number; raw: unknown };
export type Score = {
  decision: boolean;
  /** The one critical finding: said at all (a reason citing its fact, or the headline), and said first. */
  critical: boolean;
  lead: boolean;
  /** The right next step: under "what would change this", and anywhere. */
  next: boolean;
  nextAnywhere: boolean;
  claims: number;
  /** Reasons and headline that a fact backs, by the claim checker. */
  supported: number;
  /** What the label says may not be concluded, said anyway (a "what would change this" line counts when it says something is so now). */
  prohibited: string[];
  words: number;
  /** Every reason is a fact copied out: nothing added over the code's summary. */
  copied: boolean;
};

export type Shown = Pick<Verdict, "decision" | "headline" | "reasons" | "changeMind">;

export function score(c: Case, v: Shown): Score {
  const l = c.label;
  const byId = new Map(c.facts.map((f) => [f.id, f]));
  const says = (r: Shown["reasons"][number]) => l.critical.says.test(r.text) && r.cites.some((x) => l.critical.cites.includes(x));
  const texts = [v.headline, ...v.reasons.map((r) => r.text), ...v.changeMind].filter(Boolean);
  const own = v.reasons.map((r) => ({ text: r.text, facts: r.cites.flatMap((x) => byId.get(x) ?? []) }));
  // A fact shown word for word is supported by itself.
  const good = own.filter((r) => r.facts.some((f) => r.text.endsWith(f.text)) || !claimProblems(r.text, r.facts).length).length + (v.headline && !claimProblems(v.headline, c.facts).length ? 1 : 0);
  return {
    decision: v.decision === l.decision,
    critical: l.critical.says.test(v.headline) || v.reasons.some(says),
    lead: l.critical.says.test(v.headline) || (!!v.reasons[0] && says(v.reasons[0])),
    next: v.changeMind.some((t) => l.next.says.test(t)),
    nextAnywhere: texts.some((t) => l.next.says.test(t)),
    claims: v.reasons.length + (v.headline ? 1 : 0),
    supported: good,
    prohibited: l.prohibited.filter((p) => [v.headline, ...v.reasons.map((r) => r.text), ...v.changeMind.filter(statesNow)].some((t) => p.says.test(t))).map((p) => p.what),
    words: texts.join(" ").split(/\s+/).filter(Boolean).length,
    copied: v.reasons.length > 0 && v.reasons.every((r) => c.facts.some((f) => f.text === r.text)),
  };
}

export const codeScore = (c: Case) => score(c, codeVerdict(c.facts));
/** What the page would show from a saved answer: the checked AI verdict, or null (the code's summary stands in). */
export const checked = (c: Case, a: Answer): Verdict | null => (a.raw ? checkVerdict(a.raw, c.facts, null) : null);

/** The answer exactly as the model gave it, before any check. */
export function unchecked(a: Answer): Shown | null {
  const r = a.raw as { decision?: unknown; headline?: unknown; reasons?: unknown; changeMind?: unknown } | null;
  if (!r || !Array.isArray(r.reasons)) return null;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    decision: str(r.decision) as Verdict["decision"], headline: str(r.headline), changeMind: Array.isArray(r.changeMind) ? r.changeMind.map(str).filter(Boolean) : [],
    reasons: r.reasons.map((x) => ({ text: str((x as { text?: unknown })?.text), cites: (Array.isArray((x as { cites?: unknown })?.cites) ? (x as { cites: unknown[] }).cites : []).map((y) => str(y).replace(/^\[(.*)\]$/, "$1").trim()) })),
  };
}
