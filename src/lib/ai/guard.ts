/**
 * Checks on what an AI model says, against what it was given (PLAN.md "AI mode":
 * accuracy over completeness). Pure. A claim the source text can't back is dropped,
 * and an answer that invents numbers or links is rejected outright, so the person
 * never sees it.
 */

const squash = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** A short quote that appears in the source, give or take spacing and case. Quotes under 6 characters prove nothing. */
export function quoteIn(quote: string, source: string): boolean {
  const q = squash(quote).replace(/^["'“]|["'”]$/g, "");
  return q.length >= 6 && squash(source).includes(q);
}

/** The numbers that matter in a text: any $ amount, and any figure with 3+ digits (prices, miles, years, VIN digits aside). */
export function numbersIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)|(?<![\w.])(\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?(?![\w])/g)) {
    const raw = (m[1] ?? m[2]).replace(/,/g, "").replace(/\.0+$/, "");
    out.add(raw);
  }
  return [...out];
}

/** Numbers in `answer` that `source` doesn't contain (the source's own numbers, with or without commas and cents). */
export function inventedNumbers(answer: string, source: string): string[] {
  const known = new Set(numbersIn(source).flatMap((n) => [n, n.replace(/\.\d+$/, "")]));
  return numbersIn(answer).filter((n) => !known.has(n) && !known.has(n.replace(/\.\d+$/, "")));
}

/** Links in `answer` that aren't https or aren't in `source`. */
export function foreignLinks(answer: string, source: string): string[] {
  const links = answer.match(/\bhttps?:\/\/[^\s)\]"'<>]+/gi) ?? [];
  return links.filter((l) => !l.toLowerCase().startsWith("https://") || !source.includes(l.replace(/[.,;:]+$/, "")));
}

/**
 * Claims stronger than a fact can carry, each with the words a source must have to back it. Seen live (Dec 13): with
 * "1 safety recall on record for this model; check open ones for this VIN", the analyst wrote "There's an unresolved
 * safety recall": only a recall lookup for the VIN ("2 open recalls on this car") can say one is open.
 */
const STRONG_CLAIMS: { what: string; claim: RegExp[]; backedBy: RegExp }[] = [
  {
    what: "an open recall on this car",
    claim: [
      /\b(?:unresolved|outstanding|unrepaired|unfixed|unremedied)\s+(?:safety\s+)?recalls?\b/i,
      /\b(?:there(?:'s| is| are)|it has|car has|has|have|with)\s+(?:an?\s+|one\s+|\d+\s+)?open\s+(?:safety\s+)?recalls?\b/i,
      /\brecalls?\b[^.]{0,40}\b(?:hasn't|has not|haven't|have not|wasn't|was not|weren't|were not)\s+(?:been\s+)?(?:fixed|repaired|done|completed|remedied)\b/i,
    ],
    backedBy: /\b[1-9]\d*\s+open\s+recalls?\b/i,
  },
];

/** The strong claims in `answer` that `source` doesn't back (see STRONG_CLAIMS). */
export function overclaims(answer: string, source: string): string[] {
  return STRONG_CLAIMS.filter((c) => c.claim.some((re) => re.test(answer)) && !c.backedBy.test(source)).map((c) => c.what);
}

/** Plain text for the page: no markup, no control characters, bounded. */
export function plain(s: unknown, max: number): string {
  if (typeof s !== "string") return "";
  // Tags out until none are left ("<scr<script>ipt>" rebuilds one), then any stray "<" or ">".
  let t = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  for (let prev = ""; prev !== t; ) { prev = t; t = t.replace(/<[^>]*>/g, ""); }
  return t.replace(/[<>]/g, "").trim().slice(0, max);
}
