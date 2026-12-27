/**
 * One status per underlying fact for a saved car (My list cards and comparison, NIGHT-04). Pure.
 *
 * A saved car keeps its findings by title and the Save card's title and accidents (with where each came from, for
 * cars saved since sources were kept). The same fact can arrive several ways: "Accident reported" in the ad and
 * "History shows 1 accident" in listing data may be one accident, so they are one line with both sources. Accidents
 * on different dates stay separate; the same text twice (an import repeated) counts once; a count is the largest
 * any source gives, never a sum.
 *
 * Title brand, who can sell it, a lien, accident history and inspection each get their own status and sources. A
 * seller's or ad's word is a claim ("Seller claims clean title · Records unchecked"), never a record. Nothing here
 * says fraud or who owns the car: it says what to verify.
 */

import type { AccidentStatus, TitleStatus } from "@/lib/listing/parse";

export type FactKey = "seller" | "lien" | "title" | "accident" | "inspection";
/** bad: reported problem; check: a question to settle; claimed: someone's word, records unchecked; ok: a record shows it; unchecked: nothing yet. */
export type FactState = "bad" | "check" | "claimed" | "ok" | "unchecked";
export type FactSource = { from: string; said: string };
export type Fact = { key: FactKey; label: string; state: FactState; text: string; sources: FactSource[] };
export type EvidenceInput = {
  warnings: string[];
  titleStatus?: TitleStatus;
  /** Where the saved title came from ("the listing says", "your history report", "you", …); absent on older saves. */
  titleFrom?: string | null;
  accident?: AccidentStatus;
  accidentFrom?: string | null;
};
export type EvidenceStatus = {
  /** The question to settle first, when who can sell it or a loan is in doubt. */
  lead: string | null;
  facts: Fact[];
  /** Other warnings, once each, in their saved order. */
  rest: string[];
};

const LABEL: Record<FactKey, string> = {
  seller: "Who can sell it",
  lien: "Loan (lien)",
  title: "Title brand",
  accident: "Accident history",
  inspection: "Inspection",
};

const BRANDS = ["salvage", "rebuilt", "flood", "lemon", "branded"];
const TITLE_WORD: Partial<Record<TitleStatus, string>> = { salvage: "Salvage title", rebuilt: "Rebuilt title", flood: "Flood title", lemon: "Lemon buyback", branded: "Branded title" };

const RE = {
  seller: /title not in (the )?seller'?s name/i,
  lien: /\blien\b/i,
  brand: /\b(salvage|rebuilt|flood|lemon|branded)\b.*title|title.*\b(salvage|rebuilt|flood|branded)\b|total loss/i,
  washed: /title recently moved/i,
  accident: /accident|damage reported|history report: (minor|moderate|severe)/i,
  noInspection: /won'?t allow an inspection|inspection only after/i,
  limited: /limit what you can check/i,
};

/** Who said a warning, from how its title reads (the decision's own evidence classes). */
function sourceOf(said: string): string {
  if (/^in their reply/i.test(said)) return "The seller's messages";
  if (/^history shows/i.test(said)) return "Listing history data";
  if (/^history report/i.test(said)) return "Your history report";
  if (/^nicb/i.test(said)) return "NICB";
  if (RE.seller.test(said) || RE.lien.test(said) || RE.accident.test(said) || RE.noInspection.test(said)) return "The ad or the seller";
  return "The ad";
}

/** A Save-card source in words. */
function savedSource(from: string | null | undefined): string | null {
  if (!from) return null;
  if (from === "the listing says") return "The ad";
  if (from === "you") return "You";
  return from[0].toUpperCase() + from.slice(1);
}

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

function withSources(said: string[], extra: FactSource | null): FactSource[] {
  const out: FactSource[] = said.map((s) => ({ from: sourceOf(s), said: s }));
  if (extra && !out.some((s) => s.said.toLowerCase() === extra.said.toLowerCase())) out.push(extra);
  return out;
}

export const isAccident = (w: string) => RE.accident.test(w) && !/unknown|not known|no accidents/i.test(w);

/** "Accident reported" or "2 accidents reported": dated mentions on different dates are different accidents;
 * undated ones may all be the same one, so the count is the largest any of them gives, never a sum. */
export function accidentWords(said: string[]): string {
  const dates = new Set(said.flatMap((w) => w.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []));
  const counts = said.map((w) => Number(/(\d+) accidents?/i.exec(w)?.[1] ?? 1));
  const n = Math.max(1, dates.size, ...counts);
  return n > 1 ? `${n} accidents reported` : "Accident reported";
}

/** A list of finding titles with one item per fact: accident mentions become one item naming how many sources
 * said it; exact repeats are dropped; everything else keeps its place. */
export function groupedTitles(titles: string[]): string[] {
  const xs = uniq(titles);
  const acc = xs.filter(isAccident);
  if (acc.length < 2) return xs;
  const at = xs.indexOf(acc[0]);
  const rest = xs.filter((x) => !isAccident(x));
  rest.splice(at, 0, `${accidentWords(acc)} (${acc.length} sources)`);
  return rest;
}

function accidentFact(warnings: string[], status: AccidentStatus | undefined, from: string | null | undefined): Fact {
  const said = warnings.filter(isAccident);
  const saved = savedSource(from);
  const record = from === "your history report";
  if (said.length || status === "reported") {
    const extra = status === "reported" && saved ? { from: saved, said: "Accident reported" } : null;
    return {
      key: "accident", label: LABEL.accident, state: "check",
      text: `${accidentWords(said)} · Details unchecked`,
      sources: withSources(said, extra),
    };
  }
  if (status === "none") {
    const sources = saved ? [{ from: saved, said: "No accidents reported" }] : [];
    if (record) return { key: "accident", label: LABEL.accident, state: "ok", text: "History report shows no accidents", sources };
    const who = from === "the listing says" ? "Seller claims" : from === "you" ? "You entered" : "Saved as";
    return { key: "accident", label: LABEL.accident, state: "claimed", text: `${who} no accidents · Records unchecked`, sources };
  }
  return { key: "accident", label: LABEL.accident, state: "unchecked", text: "Not checked · A history report shows accidents", sources: [] };
}

function titleFact(warnings: string[], status: TitleStatus | undefined, from: string | null | undefined): Fact {
  const brandSaid = warnings.filter((w) => RE.brand.test(w));
  const washed = warnings.filter((w) => RE.washed.test(w));
  const saved = savedSource(from);
  if (brandSaid.length || (status && BRANDS.includes(status))) {
    const word = (status && TITLE_WORD[status]) ?? (/^[A-Z][a-z]+ title$/.test(brandSaid[0] ?? "") ? brandSaid[0] : "Branded title");
    const extra = saved && status && TITLE_WORD[status] ? { from: saved, said: TITLE_WORD[status]! } : null;
    return { key: "title", label: LABEL.title, state: "bad", text: word, sources: withSources([...brandSaid, ...washed], extra) };
  }
  if (status === "clean") {
    const sources = withSources(washed, saved ? { from: saved, said: "Clean title" } : null);
    // Saved source first: it's what the clean status rests on.
    sources.sort((a, b) => Number(b.said === "Clean title") - Number(a.said === "Clean title"));
    const base =
      from === "your history report" ? "History report shows a clean title"
      : from === "the listing says" ? "Seller claims clean title"
      : from === "you" ? "You entered clean title"
      : "Saved as clean title";
    if (washed.length) return { key: "title", label: LABEL.title, state: "check", text: `${base} · Title recently moved from another state`, sources };
    if (from === "your history report") return { key: "title", label: LABEL.title, state: "ok", text: base, sources };
    return { key: "title", label: LABEL.title, state: "claimed", text: `${base} · Records unchecked`, sources };
  }
  if (washed.length) return { key: "title", label: LABEL.title, state: "check", text: "Title recently moved from another state · Records unchecked", sources: withSources(washed, null) };
  return { key: "title", label: LABEL.title, state: "unchecked", text: "Not checked · A title check (NMVTIS) shows brands", sources: [] };
}

export function evidenceStatus(car: EvidenceInput): EvidenceStatus {
  const warnings = uniq(car.warnings);
  const sellerSaid = warnings.filter((w) => RE.seller.test(w));
  const lienSaid = warnings.filter((w) => RE.lien.test(w));
  const noInsp = warnings.filter((w) => RE.noInspection.test(w));
  const limited = warnings.filter((w) => RE.limited.test(w));

  const facts: Fact[] = [
    sellerSaid.length
      ? { key: "seller", label: LABEL.seller, state: "check", text: "Title isn't in the seller's name · Ask for the title and the seller's ID", sources: withSources(sellerSaid, null) }
      : { key: "seller", label: LABEL.seller, state: "unchecked", text: "Not checked · The name on the title should match the seller's ID", sources: [] },
    lienSaid.length
      ? { key: "lien", label: LABEL.lien, state: "check", text: "Loan on the title · How it will be paid off isn't confirmed", sources: withSources(lienSaid, null) }
      : { key: "lien", label: LABEL.lien, state: "unchecked", text: "Not checked · Ask whether a loan is still on it", sources: [] },
    titleFact(warnings, car.titleStatus, car.titleFrom),
    accidentFact(warnings, car.accident, car.accidentFrom),
    noInsp.length
      ? { key: "inspection", label: LABEL.inspection, state: "bad", text: "Seller won't allow a normal inspection", sources: withSources([...noInsp, ...limited], null) }
      : limited.length
        ? { key: "inspection", label: LABEL.inspection, state: "check", text: "Seller limits what you can check", sources: withSources(limited, null) }
        : { key: "inspection", label: LABEL.inspection, state: "unchecked", text: "Not done yet · Have a mechanic inspect it", sources: [] },
  ];

  const used = new Set(facts.flatMap((f) => f.sources.map((s) => s.said)));
  const rest = warnings.filter((w) => !used.has(w));
  const lead =
    sellerSaid.length && lienSaid.length ? "Verify who can sell this car and how the lien will be cleared."
    : sellerSaid.length ? "Verify who can sell this car."
    : lienSaid.length ? "Verify how the lien will be cleared."
    : null;
  return { lead, facts, rest };
}
