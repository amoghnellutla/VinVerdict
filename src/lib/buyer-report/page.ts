/**
 * What a listing's own page says that a buyer must know before calling (deep check v2, Amogh 2026-12-23: "your report
 * should be enough to buy it or not"): whether the price leaves out fees, the dealer fee when it's printed, the
 * seller's history claims ("Clean Carfax", "two owners"), in-house financing, as-is or a warranty, the phone number,
 * and a free history report the page links. All of it is the seller's word (or a link), never a record. Pure.
 */

import { historyLinks, type HistoryLinks } from "@/lib/deal/history-link";

export type PageRead = {
  /** "excluded": the page says tax/title/fees come on top; "included": it says the price includes fees. */
  feeTerms: "excluded" | "included" | null;
  /** A dealer or documentation fee printed on the page. */
  docFee: number | null;
  /** The seller's claims, quoted short. */
  claims: { cleanHistory: string | null; noAccidents: boolean; owners: number | null; bhph: boolean; asIs: boolean; warranty: string | null; certified: boolean };
  /** Equipment the page lists that buyers ask about. */
  equipment: string[];
  phone: string | null;
  links: HistoryLinks;
};

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 };

const EQUIPMENT: [RegExp, string][] = [
  [/\bleather\b/i, "leather"],
  [/\b(sun|moon)\s?roof\b/i, "sunroof"],
  [/\bnavigation\b/i, "navigation"],
  [/\badaptive cruise\b/i, "adaptive cruise"],
  [/\bheated (front )?seats?\b|\bdriver seat - heated\b/i, "heated seats"],
  [/\b(backup|rear(view)?|reverse) camera\b|\brear multi-view\b/i, "backup camera"],
  [/\blane ?watch\b|\bblind spot\b/i, "blind-spot camera or monitor"],
  [/\bapple carplay\b/i, "Apple CarPlay"],
  [/\bandroid auto\b/i, "Android Auto"],
  [/\bremote (engine )?start\b/i, "remote start"],
];

/** Reads a listing page's text (and the links found on it) for what the buyer report needs. */
export function readPage(text: string, links: string[] = []): PageRead {
  const t = text.replace(/\s+/g, " ");
  const fee = t.match(/\b(?:doc(?:ument(?:ation|ary)?)?|dealer|processing|admin(?:istrative)?)\s+fees?\b[^$\d]{0,20}\$\s?([\d,]{2,6})/i);
  const docFee = fee ? Number(fee[1].replace(/,/g, "")) : null;
  const excluded = /\b(?:price|prices)\s+(?:do(?:es)?\s+not\s+include|excludes?|exclude)\b[^.]{0,60}\b(?:tax|title|fees?|registration)\b|\bplus\s+(?:tax(?:es)?|tt&l|ttl)\b|\+\s?(?:tax|tt&l|ttl)\b/i.test(t);
  const included = /\b(?:price\s+includes\s+(?:all\s+)?(?:dealer\s+)?fees|no\s+(?:additional\s+)?dealer\s+fees)\b/i.test(t);
  const clean = t.match(/\b(clean\s+(?:carfax|autocheck)(?:\s+report)?|carfax\s+certified|1-owner\s+carfax|one[- ]owner\s+carfax)\b/i);
  const owners = t.match(/\b(one|two|three|four|five|[1-5])[- ]owners?\b/i);
  const warranty = t.match(/\b(\d{1,3}[- ](?:day|month|mile)s?(?:\s*\/\s*[\d,]+[- ]miles?)?\s+(?:limited\s+)?(?:powertrain\s+)?warranty|warranty\s+included|powertrain\s+warranty)\b/i);
  const phone = t.match(/\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-](\d{4})\b/);
  return {
    feeTerms: excluded ? "excluded" : included ? "included" : null,
    docFee: docFee != null && docFee >= 10 && docFee <= 5_000 ? docFee : null,
    claims: {
      cleanHistory: clean ? clean[1].replace(/\s+/g, " ") : null,
      noAccidents: /\bno\s+(?:reported\s+)?accidents?\b|\baccident[- ]free\b/i.test(t),
      owners: owners ? WORD_NUM[owners[1].toLowerCase()] ?? null : null,
      bhph: /\bbuy[- ]here[,]?\s*pay[- ]here\b|\bbhph\b|\bin[- ]house financing\b/i.test(t),
      asIs: /\bas[- ]is\b|\bno warranty\b/i.test(t),
      warranty: warranty ? warranty[1].replace(/\s+/g, " ") : null,
      certified: /\bcertified pre[- ]owned\b|\bcpo\b/i.test(t),
    },
    equipment: EQUIPMENT.filter(([re]) => re.test(t)).map(([, name]) => name),
    phone: phone ? `(${phone[1]}) ${phone[2]}-${phone[3]}` : null,
    links: historyLinks(links.filter((u) => typeof u === "string" && u.length <= 1_000).map((u) => `<a href="${u.replace(/"/g, "")}">`).join("")),
  };
}
