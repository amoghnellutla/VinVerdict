/**
 * Three ways a sentence built only from true numbers is still false (all three seen in the live answers of
 * 2026-12-31): a price said to be below a range it's inside, an inspection's result foretold, and one thing blamed on
 * another that no fact ties to it. Pure; ./claims runs it on every sentence, ./ask on general advice too.
 */
import type { Fact } from "@/lib/verdict/evidence";

export type ReasonProblem = "range" | "outcome" | "cause";

const value = (s: string) => Number(s.replace(/,/g, ""));
const PAIR = /\$\s?(\d[\d,]*)\s*(?:–|-|to|and)\s*\$?\s?(\d[\d,]*)/;
const SIDE = /\b(above|over|higher than|more than|exceeds?|below|under|beneath|lower than|less than|cheaper than|within|inside)\b/gi;
const priceFact = (facts: Fact[]) => facts.find((f) => f.id === "price")?.text ?? "";

/** The fair range the price fact gives, or null. */
function fairRange(facts: Fact[]): [number, number] | null {
  const m = /\brange\s+\$(\d[\d,]*)\s*(?:–|-|to)\s*\$(\d[\d,]*)/i.exec(priceFact(facts));
  return m ? [value(m[1]), value(m[2])] : null;
}

/** Advice about where to stop ("don't go above $9,995") places nothing. */
const ADVICE = /\b(?:walk away|walk-away|(?:don't|do not|never|not|to|you) (?:go|pay|offer|bid|settle)|stay|anything|come|limit|rules?|offers?)\b[^$]{0,14}$/i;

/**
 * "$9,995 is below the fair range of $9,800 to $13,200": above, below and inside hold by arithmetic or the sentence
 * goes. The amount placed is the last one before the word, or the asking price when the sentence is about "it".
 */
function rangeWrong(clause: string, facts: Fact[]): boolean {
  const asking = /\basking \$(\d[\d,]*)/i.exec(priceFact(facts))?.[1];
  for (const m of clause.matchAll(SIDE)) {
    const before = clause.slice(0, m.index);
    const at = m.index + m[0].length;
    const after = clause.slice(at, at + 90).split(/;|,\s(?!\d)|\b(?:but|while|with|before|so)\b/)[0];
    if (ADVICE.test(before)) continue;
    const pair = PAIR.exec(after);
    const single = pair ? null : /\$\s?(\d[\d,]*\d)/.exec(after);
    const range = /\brange\b/i.test(after);
    const bounds: [number, number] | null = pair ? [value(pair[1]), value(pair[2])] : single && !range ? [value(single[1]), value(single[1])] : range ? fairRange(facts) : null;
    if (!bounds) continue;
    let amounts = [...before.matchAll(/\$\s?(\d[\d,]*\d)/g)];
    // "$300 below the range": the gap, not the amount being placed.
    const last = amounts.at(-1);
    const gap = last && !before.slice(last.index + last[0].length).trim() ? value(last[1]) : null;
    if (gap != null) amounts = amounts.slice(0, -1);
    const aboutIt = /\b(?:asking|price|priced|it|it's|this|car|paying)\b/i.test(before) && !/\bmiles?\b/i.test(before);
    const subject = amounts.length ? value(amounts.at(-1)![1]) : aboutIt && asking ? value(asking) : null;
    if (subject == null) continue;
    let [lo, hi] = bounds;
    if (/^\s*(?:the |its )?(?:top|high(?:er)? end|upper end)\b/i.test(after)) lo = hi;
    if (/^\s*(?:the |its )?(?:bottom|low(?:er)? end)\b/i.test(after)) hi = lo;
    const side = /above|over|higher|more|exceed/i.test(m[1]) ? "above" : /within|inside/i.test(m[1]) ? "in" : "below";
    const holds = side === "above" ? subject > hi : side === "below" ? subject < lo : subject >= lo && subject <= hi;
    const not = /(?:\bnot|n't|\bnever|\bno longer)\b[^$]{0,12}$/i.test(before);
    if (holds === not) return true;
    if (gap != null && !not && side !== "in" && Math.abs((side === "above" ? subject - hi : lo - subject) - gap) > 1) return true;
  }
  return false;
}

/** What only an inspection can say ("it won't pass New Jersey inspection"). */
const OUTCOME = [
  /\b(?:pass(?:es|ed)?|fail(?:s|ed)?|meets?|clears?)\b[^.;]{0,40}\b(?:inspection|emissions?|smog|roadworth\w*|safety standards?)\b/i,
  /\b(?:inspection|emissions?|smog)\b[^.;]{0,24}\b(?:will|would|won't|wouldn't|likely)\b[^.;]{0,16}\b(?:pass|fail|reject)\w*/i,
];
/** Said as unknown, asked about, or conditional: nothing is foretold. */
const NOT_SAID = /\b(?:whether|if|unless|until|once|not known|unknown|nobody|no one|no record|nothing here|(?:can't|cannot) (?:say|tell|know)|no way to|ask|not (?:yet )?inspected)\b/i;

/** Things one could blame for another; a causal sentence needs one fact (or code's own first sentence) that has both. */
const TIED: [string, RegExp][] = [
  ["price", /\bpric(?:e|es|ed|ing)\b|\bcheap\w*\b|\basking\b|\bdiscount\w*\b/i],
  ["accident", /\baccidents?\b|\bcrash\w*\b|\bdamaged?\b/i],
  ["battery", /\bbattery\b|\bwarranty\b/i],
  ["miles", /\bmiles\b|\bmileage\b/i],
  ["resold", /\bfor sale\b|\brelisted\b|\bresold\b|\bchang\w* hands\b|\bsellers?\b|\bdealers?\b/i],
  ["title", /\btitle\b|\bsalvage\b|\bbranded\b/i],
  ["recall", /\brecalls?\b/i],
  ["fee", /\bfees?\b/i],
  ["inspection", /\binspect\w*\b|\bemissions?\b/i],
];
const BECAUSE = /\b(?:because(?: of)?|due to|caused by|a result of|thanks to|owing to|explain(?:s|ed by)?|which is why|that's why|is why|leads? to|led to|causes?)\b/i;
const tiedIn = (t: string) => TIED.filter(([, re]) => re.test(t)).map(([k]) => k);

function causeUntied(clause: string, facts: Fact[]): boolean {
  const m = BECAUSE.exec(clause);
  if (!m || NOT_SAID.test(clause.slice(0, m.index))) return false;
  const a = tiedIn(clause.slice(0, m.index));
  const b = tiedIn(clause.slice(m.index + m[0].length));
  if (!a.length || !b.length || a.some((k) => b.includes(k))) return false;
  // One sentence of a fact has to tie the two; "could explain" ties nothing said for certain.
  const hedged = /\b(?:could|may|might|can)\b/i;
  return !facts.some((f) => !/^Not known\b/.test(f.text) && f.text.split(/(?<=[.!?])\s+(?=[A-Z0-9"$])/).some((s) => {
    const has = tiedIn(s);
    return a.some((k) => has.includes(k)) && b.some((k) => has.includes(k)) && (!hedged.test(s) || hedged.test(clause));
  }));
}

export function reasonProblems(text: string, facts: Fact[]): ReasonProblem[] {
  const out = new Set<ReasonProblem>();
  for (const c of text.split(/(?<=[.!?])\s+(?=[A-Z0-9"$])|;\s*/)) {
    if (rangeWrong(c, facts)) out.add("range");
    if (OUTCOME.some((re) => re.test(c)) && !NOT_SAID.test(c)) out.add("outcome");
    if (causeUntied(c, facts)) out.add("cause");
  }
  return [...out];
}
