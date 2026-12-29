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
/** `quote`: the page's own words; otherwise VinVerdict's statement about what kind of site carries the VIN. */
export type Finding = { text: string; level: Level; kind: string; source: Source; quote: boolean };
/** Facts a page carrying the VIN gives: whether it's an auction-sale record, and the miles, date and title document. */
export type VinRecord = { site: string; url: string; auction: boolean; miles: number | null; date: string | null; doc: { state: string; kind: string } | null; price?: number | null };
export type VinResearch = {
  vin: string;
  at: string;
  /** Which search answered ("Tavily"). */
  engine: string;
  query: string;
  sources: Source[];
  findings: Finding[];
  /** Facts from each page carrying the VIN (older stored results don't have them). */
  records?: VinRecord[];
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

/**
 * Sites that keep Copart and IAA sale records (the US insurance and salvage auctions) and the export brokers that list
 * their lots. A VIN on one of them was sold through those auctions, where most cars are insurance write-offs: a finding
 * on its own, whatever the snippet says (Amogh's case: bid.cars and three export sites carried a salvage Accord's VIN,
 * none of their snippets said "salvage").
 */
export const AUCTION_RECORD_SITES = [
  "copart.com", "iaai.com", "bid.cars", "stat.vin", "carsbidshistory.com", "bidfax.info", "poctra.com", "autoastat.com", "plc.auction",
  "salvagebid.com", "autobidmaster.com", "salvagereseller.com", "abetter.bid", "autoauctionhistory.com", "carfast.express", "bidmotors.bg", "auctionauto.kg",
  "opendatacar.com", "bidexport.com", "bidhistory.org", "auto4export.com", "plc.ua", "automoto.ua", "autobidcar.com", "importzusa.com",
];
export const isAuctionRecordSite = (url: string) => {
  const h = host(url);
  return AUCTION_RECORD_SITES.some((d) => h === d || h.endsWith(`.${d}`));
};

const US_STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/** The miles a record gives ("Odometer: 68,126 mi", "at 80,362 miles"); never kilometres. */
export function milesIn(text: string): number | null {
  if (/\bkm\b|км|kilomet/i.test(text)) return null;
  const m = /\b(?:odometer|mileage)\s*[:\-]?\s*([\d,]{3,7})\b|\b([\d,]{4,7})\s*(?:mi\b|miles\b)/i.exec(text);
  const n = m ? Number((m[1] ?? m[2]).replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n >= 100 && n <= 500_000 ? n : null;
}

/** The first date a record gives, as YYYY-MM-DD or YYYY-MM. */
export function dateIn(text: string): string | null {
  let m = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(text);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?(20\d{2})\b/i.exec(text);
  if (m) return `${m[2]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}`;
  return null;
}

/** A title document with its state ("Sale document: AL - Salvage Certificate", "NY MV-907A" = New York's salvage certificate). */
export function docIn(text: string): { state: string; kind: string } | null {
  if (/\bNY\b[^.]{0,20}\bMV-?907A\b/i.test(text)) return { state: "NY", kind: "salvage certificate" };
  const m = /\b([A-Z]{2})\s*[-–:]\s*((?:salvage|rebuilt|reconstructed|junk|non[- ]?repairable|certificate of destruction|clean)(?:\s+(?:certificate|title|cert|title certificate))?)\b/i.exec(text);
  return m && US_STATES.has(m[1].toUpperCase()) && m[1] === m[1].toUpperCase() ? { state: m[1], kind: m[2].toLowerCase() } : null;
}

/**
 * The price a car sold for at auction, as an auction-record page states it ("Final bid: $5800", "sold for $5,800",
 * "Winning bid $5,800"); never an estimate, an "average price" or a repair cost. Only read on auction-record pages.
 * A high bid isn't a sale (the seller can turn it down), nor is a final bid unless the page says the car sold.
 */
export function auctionPriceIn(text: string): number | null {
  if (/\b(?:not sold|unsold|didn't sell|no sale|reserve (?:was )?not met)\b/i.test(text)) return null;
  const m = /\b(?:winning bid|sold for|sale price|sold price)\s*[:\-]?\s*\$\s?([\d,]{3,7})(?:\.\d{2})?\b/i.exec(text) ?? (/\bsold\b/i.test(text) ? /\bfinal bid\s*[:\-]?\s*\$\s?([\d,]{3,7})(?:\.\d{2})?\b/i.exec(text) : null);
  const n = m ? Number(m[1].replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n >= 100 && n <= 300_000 ? n : null;
}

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
export function findingsFrom(vin: string, pages: Page[]): { sources: Source[]; findings: Finding[]; records: VinRecord[] } {
  const sources: Source[] = [];
  const findings: Finding[] = [];
  const records: VinRecord[] = [];
  for (const p of pages.slice(0, 25)) {
    const source: Source = { label: host(p.url), url: p.url, title: p.title.slice(0, 160), vinTied: carriesVin(vin, p.url, p.title, p.text) };
    sources.push(source);
    if (!source.vinTied) continue;
    // A page title like "2021 Honda Accord, Hybrid Ex | 1HGCV3F48MA020931 - Primary damage: Rear" reads as a sentence too.
    const said = [...new Set([p.title, ...sentences(p.text)].map((s) => s.trim()).filter(Boolean))];
    const all = `${p.title}. ${p.text}`;
    const auction = isAuctionRecordSite(p.url);
    const record: VinRecord = { site: source.label, url: p.url, auction, miles: milesIn(all), date: dateIn(all), doc: docIn(all), price: auction ? auctionPriceIn(all) : null };
    records.push(record);
    let n = 0;
    for (const s of said) {
      const level = levelOf(s);
      if (level === "info" || n >= 3) continue;
      findings.push({ text: s, level, kind: KIND.find(([re]) => re.test(s))?.[1] ?? "other", source, quote: true });
      n++;
    }
    // A sale record on an auction-record site is a finding even when its snippet names no damage.
    if (record.auction && !findings.some((f) => f.source === source && f.level === "stop")) {
      const facts = [record.date ? `dated ${record.date}` : null, record.miles != null ? `at ${record.miles.toLocaleString("en-US")} miles` : null, record.doc ? `title document: ${record.doc.state} ${record.doc.kind}` : null].filter(Boolean);
      findings.push({
        text: `This VIN has a sale record on ${source.label}, a site that keeps Copart and IAA (insurance and salvage auction) sales${facts.length ? ` (${facts.join(", ")})` : ""}. Most cars sold there are insurance write-offs: open the record for its damage and title document`,
        level: "stop",
        kind: "salvage auction",
        source,
        quote: false,
      });
    }
  }
  // Auction records first: they're the strongest finding.
  findings.sort((a, b) => Number(b.kind === "salvage auction") - Number(a.kind === "salvage auction"));
  return { sources, findings: findings.slice(0, 12), records: records.slice(0, 10) };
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
    return f.quote ? `Online record for this VIN (${f.source.label}): ${f.text}` : `Online record for this VIN: ${f.text}`;
  }
  if (r.verdict === "damage") {
    const f = first("check")!;
    return `Online record of damage for this VIN (${f.source.label}): ${f.text}`;
  }
  const tied = r.sources.filter((s) => s.vinTied).length;
  return `No auction, salvage or damage record found online for this VIN (${tied} page${tied === 1 ? "" : "s"} showing it checked). That isn't proof it's clean: a search can miss records`;
}

/**
 * A new search merged with what earlier searches found: a record found once stays found (a Copart sale doesn't stop
 * being true because a later search missed it; measured 2026-12-07, the free search's results drift by the hour).
 * Findings, sources and records are joined (by page address); the verdict is the worse of the two.
 */
export function mergeResearch(old: VinResearch | null | undefined, next: VinResearch): VinResearch {
  if (!old) return next;
  const byUrl = <T extends { url?: string; source?: { url: string } }>(xs: T[]) => {
    const seen = new Set<string>();
    return xs.filter((x) => {
      const k = `${x.url ?? x.source?.url ?? ""}|${(x as { text?: string }).text ?? ""}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const findings = byUrl([...next.findings, ...old.findings]).slice(0, 16);
  const rank = { problem: 2, damage: 1, none: 0 } as const;
  return {
    ...next,
    sources: byUrl([...next.sources, ...old.sources]).slice(0, 30),
    findings,
    records: byUrl([...(next.records ?? []), ...(old.records ?? [])]).slice(0, 12),
    verdict: rank[old.verdict] > rank[next.verdict] ? old.verdict : next.verdict,
  };
}
