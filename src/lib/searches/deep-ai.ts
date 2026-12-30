import "server-only";

import { aiJson } from "@/lib/ai/client";
import { withVerdict, type BuyerReport } from "@/lib/buyer-report/report";
import { redact } from "@/lib/report/redact";
import { analystMessages, checkVerdict, parseFacts, type Verdict } from "@/lib/verdict/analyst";
import type { Fact } from "@/lib/verdict/evidence";
import { deepState } from "./deep-complete";
import type { DeepResult } from "./deep-result";

/** Under this much time left, the AI isn't asked (the request must finish inside the server's limit). */
export const AI_MIN_MS = 8_000;

/** The facts as they may leave for the AI: phone numbers and emails out, as on the page. */
export const aiFacts = (facts: Fact[]): Fact[] => facts.map((f) => ({ ...f, text: redact(f.text).text }));

/** The free AI analyst's verdict over the facts, each claim checked by code (`checkVerdict`), or null when it didn't answer. */
export async function aiVerdict(facts: Fact[], leftMs: number): Promise<Verdict | null> {
  if (leftMs <= AI_MIN_MS) return null;
  const ai = await aiJson({ messages: analystMessages(facts, null), validate: (raw) => checkVerdict(raw, facts, null), maxTokens: 1_400, deadlineMs: leftMs - 2_000 }).catch(() => null);
  return ai?.ok && ai.data.by === "ai" ? ai.data : null;
}

type Later = { result: DeepResult; report: BuyerReport; facts: unknown };

/** The facts a kept deep check can still be reviewed on; null when it never can: too old, against the car, or not this one's. */
export function reviewable({ result, report, facts: kept }: Later, now = new Date()): Fact[] | null {
  const facts = parseFacts(kept);
  if (!facts || result.by === "ai" || report.key !== result.key || report.at !== result.at) return null;
  // The kept facts must be about this answer's price: facts from an older, cheaper day made "A good deal at $12,400" of a
  // car now asking $13,100 (2026-12-26).
  const asked = facts.filter((f) => f.topic === "price").flatMap((f) => [...f.text.matchAll(/\basking \$([\d,]+)/gi)].map((m) => Number(m[1].replace(/,/g, ""))));
  if (asked.length && !asked.includes(result.price)) return null;
  return ["against", "outdated"].includes(deepState(result, result.price, now).state) ? null : facts;
}

/**
 * The AI review of a deep check that was made while the AI was busy, from the facts the PC kept: nothing is looked up
 * again, so it costs no paid call. The answer keeps the day its facts were read (`at`), and its price check with it. Null
 * when the AI still doesn't answer, or the check can't be reviewed any more (`reviewable`).
 */
export async function reviewLater(i: Later, leftMs: number, now = new Date()): Promise<{ result: DeepResult; report: BuyerReport } | null> {
  const { result, report } = i;
  const facts = reviewable(i, now);
  if (!facts) return null;
  const v = await aiVerdict(aiFacts(facts), leftMs);
  if (!v) return null;
  const made = withVerdict(report, result.reasons, v);
  return {
    result: {
      ...result, decision: v.decision, headline: v.headline, by: "ai", reasons: v.reasons.map((r) => r.text), changeMind: v.changeMind,
      ...(result.done ? { done: { ...result.done, ai: true } } : {}),
      // Not kept on the Deep checks page yet: the run's report carries it there.
      report: { call: made.call, ...(made.because && made.call === "not-as-listed" ? { because: made.because } : {}), ...(result.report?.url ? { url: result.report.url } : {}) },
    },
    report: made,
  };
}
