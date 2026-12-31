/**
 * One question, or two in one message, answered from the page with no AI: code's direct answer (./direct), else the
 * page's own section (./answers), else what's serious on record, else null (not known, or the free AI). The component
 * and the tests both answer through here. Pure.
 */

import { answerIntent, type PageContext, type Reply } from "./answers";
import { asReply, directAnswer, leadWithSerious, settleFirst, unknownAnswer, warning, type Direct } from "./direct";
import { intentOf, questionsIn, type Intent } from "./route";
import { plainAsk } from "./wording";

/** Page sections that say to go on with the car, whatever the words of the question were. */
const GOES_ON = new Set<Intent>(["overview", "price", "offer", "visit", "next", "auction"]);

export function answerFrom(question: string, intent: Intent | null, c: PageContext, before: readonly string[] = [], disputed = false): { direct: Direct | null; page: Reply | null } {
  const direct = directAnswer(question, c, before, disputed);
  if (direct || c.sell) return { direct, page: null };
  if (!intent) return { direct: settleFirst(question, c), page: null };
  const page = answerIntent(intent, c, plainAsk(question));
  return { direct: null, page: { ...page, text: leadWithSerious(page.text, question, c, GOES_ON.has(intent)) } };
}

/** What a free AI wrote on its own, as shown: the car's serious warning first, by code, on any question (null `c.sell` aside). */
export function aiReply(why: readonly string[], question: string, c: PageContext): { text: string; why?: string } {
  const first = warning(c, question);
  return first ? { text: first, why: why.join(" ") } : { text: why[0], why: why.slice(1).join(" ") || undefined };
}

const named = (r: Reply, q: string): Reply => ({ ...r, text: r.text.replace("Not known from this check.", `Not known from this check: "${q.replace(/\?+$/, "")}".`) });

/** Two or three questions in one message: each answered, or named as not known. Null when it's one question. */
export function answerEach(text: string, c: PageContext, before: readonly string[] = []): Reply[] | null {
  const parts = c.sell ? [] : questionsIn(plainAsk(text));
  if (parts.length < 2) return null;
  const out: Reply[] = [];
  for (const q of parts) {
    const { direct, page } = answerFrom(q, intentOf(q), c, before);
    const r = direct ? asReply(direct) : page ?? named(unknownAnswer(c, false, q), q);
    // The same warning is said once, in the first answer.
    const first = warning(c, q), told = first != null && out.some((x) => x.text.toLowerCase().includes(first.slice(0, -1).toLowerCase()));
    const shown = told && r.text.startsWith(`${first} `) ? { ...r, text: r.text.slice(first.length + 1) } : r;
    if (!out.some((x) => x.text === shown.text)) out.push(shown);
  }
  return out;
}
