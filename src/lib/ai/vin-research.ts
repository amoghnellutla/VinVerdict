/**
 * "Research this VIN online": what web pages about this exact VIN say (salvage and insurance auctions, total loss,
 * theft, flood, title brands, damage, odometer readings, other listings), the way Amogh found three branded Accords by
 * searching their VINs (2026-12-06). A web search returns pages; this file decides, by fixed rules, what they show.
 * Pure: the request lives in `vin-research-call.ts`.
 *
 * Why not an AI with search: Google's free search grounding was only on Gemini 2.5 Flash-Lite, which Google closed
 * to new users (its API, 2026-12-06: "no longer available to new users"); on newer Gemini models it isn't free, and
 * Groq's search models were shut down (2026-09-21). A search API returns the pages themselves, so every finding is
 * the page's own words, checked here, with no AI summary to trust.
 *
 * Trust rules:
 * - A page counts only when it carries this exact VIN (in its address, title or text): a neighbouring VIN or a page
 *   about the model in general is never this car.
 * - A finding is the page's own sentence, never a paraphrase.
 * - Finding nothing is never "clean": a search can miss a record (one of the three branded Accords didn't turn up in
 *   another search engine at all).
 */

export type Level = "stop" | "check" | "info";
export type Page = { title: string; url: string; text: string };
export type Source = { label: string; url: string; title: string; vinTied: boolean };
export type Finding = { text: string; level: Level; kind: string; source: Source };
export type VinResearch = {
  vin: string;
  at: string;
  /** Which search answered ("Tavily"). */
  engine: string;
  query: string;
  sources: Source[];
  findings: Finding[];
  /**
   * problem: a salvage, total-loss, theft, flood or brand record on a page carrying this VIN; damage: a damage or
   * accident record on one; none: nothing on pages carrying this VIN (not proof of anything).
   */
  verdict: "problem" | "damage" | "none";
};

/** The search: the exact VIN, in quotes. */
export const researchQuery = (vin: string) => `"${vin}"`;

const STOP = /\b(copart|iaai?|insurance auto auctions?|salvage|rebuilt|reconstructed|junk|total[- ]?loss|totall?ed|non[- ]?repairable|certificate of destruction|flood|fire damage|burn damage|biohazard|theft|stolen|recovered theft|insurance (?:company|auction|claim)|lemon|buy ?back)\b/i;
const CHECK = /\b(damage|damaged|accident|collision|crash|hail|airbags? deployed|frame damage|primary damage|secondary damage)\b/i;
const KIND: [RegExp, string][] = [
  [/\b(copart|iaai?|insurance auto auctions?)\b/i, "salvage auction"],
  [/\b(theft|stolen)\b/i, "theft"],
  [/\b(flood)\b/i, "flood"],
  [/\b(salvage|rebuilt|reconstructed|junk|non[- ]?repairable|certificate of destruction)\b/i, "title brand"],
  [/\b(total[- ]?loss|totall?ed)\b/i, "total loss"],
  [/\b(damage|accident|collision|crash|hail|airbag|frame)\b/i, "damage"],
  [/\b(auction|lot)\b/i, "auction"],
  [/\$\s?\d|\b(listed|for sale|asking|price)\b/i, "listing"],
  [/\b(odometer|miles|mileage)\b/i, "miles"],
];
// "No salvage record", "never in an accident", "clean title": not findings against the car.
const NEGATED = /\b(no|not|never|without|none|zero|0)\b[^.;]{0,40}\b(salvage|rebuilt|total|theft|stolen|flood|damage|accident|auction|brand|records?)\b/i;

/** A page is about this VIN when its address, title or text carries the VIN (any case). */
export const carriesVin = (vin: string, ...texts: (string | null | undefined)[]) => texts.some((t) => !!t && t.toUpperCase().includes(vin.toUpperCase()));

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
};

/** A page's text as sentences (search snippets run fields together with " | ", "·" or new lines). */
function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])|\s[|·•]\s|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12 && s.length <= 400);
}

export function levelOf(sentence: string): Level {
  if (NEGATED.test(sentence) || (/\bclean title\b/i.test(sentence) && !STOP.test(sentence.replace(/clean title/gi, "")))) return "info";
  return STOP.test(sentence) ? "stop" : CHECK.test(sentence) ? "check" : "info";
}

/**
 * The findings: from each page that carries this VIN, its sentences that report a problem (salvage, total loss,
 * theft, flood, a title brand, damage), at most 3 a page, 12 in all. Pages without the VIN give none.
 */
export function findingsFrom(vin: string, pages: Page[]): { sources: Source[]; findings: Finding[] } {
  const sources: Source[] = [];
  const findings: Finding[] = [];
  for (const p of pages.slice(0, 15)) {
    const source: Source = { label: host(p.url), url: p.url, title: p.title.slice(0, 160), vinTied: carriesVin(vin, p.url, p.title, p.text) };
    sources.push(source);
    if (!source.vinTied) continue;
    // A page title like "2021 Honda Accord, Hybrid Ex | 1HGCV3F48MA020931 - Primary damage: Rear" reads as a sentence too.
    const said = [...new Set([p.title, ...sentences(p.text)].map((s) => s.trim()).filter(Boolean))];
    let n = 0;
    for (const s of said) {
      const level = levelOf(s);
      if (level === "info" || n >= 3) continue;
      findings.push({ text: s, level, kind: KIND.find(([re]) => re.test(s))?.[1] ?? "other", source });
      n++;
    }
  }
  return { sources, findings: findings.slice(0, 12) };
}

export function verdictOf(findings: Finding[]): VinResearch["verdict"] {
  if (findings.some((f) => f.level === "stop")) return "problem";
  if (findings.some((f) => f.level === "check")) return "damage";
  return "none";
}

/** VinVerdict's one-line reading of the research, for a card or a flag. */
export function researchHeadline(r: Pick<VinResearch, "verdict" | "findings" | "sources">): string {
  const first = (level: Level) => r.findings.find((f) => f.level === level);
  if (r.verdict === "problem") {
    const f = first("stop")!;
    return `Online record for this VIN (${f.source.label}): ${f.text}`;
  }
  if (r.verdict === "damage") {
    const f = first("check")!;
    return `Online record of damage for this VIN (${f.source.label}): ${f.text}`;
  }
  const tied = r.sources.filter((s) => s.vinTied).length;
  return `No auction, salvage or damage record found online for this VIN (${tied} page${tied === 1 ? "" : "s"} showing it checked). That isn't proof it's clean: a search can miss records`;
}
