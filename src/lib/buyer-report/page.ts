/**
 * What a listing's own page says that a buyer must know before calling (deep check v2, Amogh 2026-12-23: "your report
 * should be enough to buy it or not"): whether the price leaves out fees, the dealer fee when it's printed, the
 * seller's history claims ("Clean Carfax", "two owners"), in-house financing, as-is or a warranty, the phone number,
 * and a free history report the page links. All of it is the seller's word (or a link), never a record. Pure.
 */

import { historyLinks, type HistoryLinks } from "@/lib/deal/history-link";
import { feeOnPage, readFee, settledFee } from "@/lib/deal/page-fee";
import { addressVin, pageCar } from "@/lib/evidence/page-car";
import { OTHER_CARS, pageParts } from "@/lib/evidence/page-parts";
import { markedPending } from "@/lib/searches/ad-words";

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
  /** How many photos the page says it has ("Photos (36)"), when it does. */
  photoCount?: number;
  /** The seller has marked the listing "Pending" (./../searches/ad-words `markedPending`). */
  pending?: true;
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

/** "$12,298" amounts that aren't this car's price: an old price, MSRP, a saving, a payment or a down payment. */
const NOT_PRICE_BEFORE = /\b(?:was|msrp|retail|save|savings|you save|discount|rebate|down|payment|est\.?|estimated|from|starting at|off)\s*:?\s*$|-\s*$/i;
const NOT_PRICE_AFTER = /^\s*(?:\/\s*mo|\/\s*month|per month|a month|mo\b|down|off|below|under|savings|discount|rebate)/i;
const PRICE_LABEL = /\b(?:price|asking|internet|sale|selling|our|now|cash|buy it now|dealer)\b[^$\d]{0,20}$/i;

/**
 * Whether all of the page's words about its own car are there: it's shorter than what's read of a page, or its other cars
 * begin before the cut. A page cut in the middle of its own car may have lost "rebuilt title" or an accident.
 */
export const wholePage = (text: string, room = PAGE_TEXT_MAX): boolean => text.length < room || text.slice(0, room).search(OTHER_CARS) > 0;
/** The most characters kept of a listing's page (tools/auto_collect.py `DEEP_TEXT_MAX`, lib/searches/page-in). */
export const PAGE_TEXT_MAX = 20_000;

export type PageIdentity = {
  /** Every real VIN (17 characters, right check digit) in the part of the page about its own car. */
  vins: string[];
  /** Real VINs only among its other cars ("Similar vehicles"). */
  others: string[];
  /** Every amount there that could be the asking price (old prices, payments and savings left out). */
  prices: number[];
  /** The first labelled price ("Price $12,298", "Internet Price: $12,298"), or null. */
  price: number | null;
};

/** Which car a listing page is about and what it asks for it, from the page's own part (never its other cars'). */
export function pageIdentity(text: string): PageIdentity {
  const { vins, others } = pageCar({ text });
  const own = pageParts(text).main.replace(/\s+/g, " ");
  const prices: number[] = [];
  let price: number | null = null;
  for (const m of own.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d{4,6})(?!\d)/g)) {
    const before = own.slice(Math.max(0, m.index! - 30), m.index);
    const after = own.slice(m.index! + m[0].length, m.index! + m[0].length + 14);
    const n = Number(m[1].replace(/,/g, ""));
    if (n < 500 || n > 500_000 || NOT_PRICE_BEFORE.test(before) || NOT_PRICE_AFTER.test(after)) continue;
    prices.push(n);
    if (price == null && PRICE_LABEL.test(before)) price = n;
  }
  return { vins, others, prices, price };
}

export type PageCheck = {
  /** The page names a VIN and none is the card's: it's another car's page (a redirect, a reused address). */
  otherVin: string | null;
  /** The page can't be told to be this car's: several cars in its main section, or this VIN only among its other cars. */
  unsure?: string;
  /** The page's own price disagrees with the card's (the same car: no other VIN on it). */
  price: { card: number; page: number } | null;
};

/**
 * The page against the search card it was opened from (audit Deep Check risk 4). Another car's page (a VIN on it, none
 * the card's) is never read as this car's; a price the page asks that the card didn't, with the card's own price nowhere
 * on the page, is a conflict to settle, not a fact to adopt. The card's VIN beside another car's in the main section, or
 * only among the page's other cars, proves nothing. A card with no VIN can't be told apart: nothing is decided.
 */
export function pageAgainstCard(card: { vin: string | null; price: number }, page: PageIdentity): PageCheck {
  const vin = card.vin?.toUpperCase() ?? null;
  if (vin && page.vins.length && !page.vins.includes(vin)) return { otherVin: page.vins[0], price: null };
  if (vin && page.vins.length > 1) return { otherVin: null, price: null, unsure: "it shows several cars and doesn't make clear which one it's about" };
  if (vin && !page.vins.length && page.others.includes(vin)) return { otherVin: null, price: null, unsure: "this VIN shows only among the other cars on it" };
  const cardOnPage = page.prices.some((p) => Math.abs(p - card.price) <= 1);
  const conflict = page.price != null && !cardOnPage && Math.abs(page.price - card.price) >= 100;
  return { otherVin: null, price: conflict ? { card: card.price, page: page.price! } : null };
}

/**
 * Reads a listing page's text (and the links found on it) for what the buyer report needs, from its own car's part: another
 * car's "no accidents" or "price includes fees" further down isn't this one's. `car`: the state it's sold in picks the
 * fee when the page lists several, its price is what an "included" fee is checked against, and a report link that names
 * another VIN is dropped.
 */
export function readPage(text: string, links: string[] = [], car: { state?: string | null; price?: number | null; vin?: string | null } = {}): PageRead {
  const { main } = pageParts(text);
  // The dealer's terms can be printed at the very end of the page; what's claimed about a car counts only in its own part.
  const t = text.replace(/\s+/g, " ");
  const own = main.replace(/\s+/g, " ");
  const read = readFee(text);
  const said = feeOnPage(settledFee(read), car.price != null ? [car.price] : [], { price: car.price ?? -1, state: car.state ?? null });
  const docFee = said && "amount" in said ? said.amount : null;
  const excluded = /\b(?:price|prices)\s+(?:do(?:es)?\s+not\s+include|excludes?|exclude)\b[^.]{0,60}\b(?:tax|title|fees?|registration)\b|\bplus\s+(?:tax(?:es)?|tt&l|ttl)\b|\+\s?(?:tax|tt&l|ttl)\b/i.test(t);
  const included = read.kind === "included" || (read.kind === "none" && /\bprice\s+includes\s+(?:all\s+)?(?:dealer\s+)?fees\b/i.test(own));
  const clean = own.match(/\b(clean\s+(?:carfax|autocheck)(?:\s+report)?|carfax\s+certified|1-owner\s+carfax|one[- ]owner\s+carfax)\b/i);
  const owners = own.match(/\b(one|two|three|four|five|[1-5])[- ]owners?\b/i);
  const warranty = own.match(/\b(\d{1,3}[- ](?:day|month|mile)s?(?:\s*\/\s*[\d,]+[- ]miles?)?\s+(?:limited\s+)?(?:powertrain\s+)?warranty|warranty\s+included|powertrain\s+warranty)\b/i);
  const phone = text.replace(/\s+/g, " ").match(/\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-](\d{4})\b/);
  const photoCount = Number(/\bphotos?\s*\((\d{1,3})\)/i.exec(own)?.[1] ?? 0);
  return {
    ...(photoCount ? { photoCount } : {}),
    ...(markedPending(text) ? { pending: true as const } : {}),
    // "Excludes tax and title" and "includes the dealer's fees" can both be true: the fee is what's asked here.
    feeTerms: included ? "included" : excluded ? "excluded" : null,
    docFee,
    claims: {
      cleanHistory: clean ? clean[1].replace(/\s+/g, " ") : null,
      noAccidents: /\bno\s+(?:reported\s+)?accidents?\b|\baccident[- ]free\b/i.test(own),
      owners: owners ? WORD_NUM[owners[1].toLowerCase()] ?? null : null,
      bhph: /\bbuy[- ]here[,]?\s*pay[- ]here\b|\bbhph\b|\bin[- ]house financing\b/i.test(own),
      asIs: /\bas[- ]is\b|\bno warranty\b/i.test(t),
      warranty: warranty ? warranty[1].replace(/\s+/g, " ") : null,
      certified: /\bcertified pre[- ]owned\b|\bcpo\b/i.test(own),
    },
    equipment: EQUIPMENT.filter(([re]) => re.test(own)).map(([, name]) => name),
    phone: phone ? `(${phone[1]}) ${phone[2]}-${phone[3]}` : null,
    links: historyLinks(links.filter((u) => typeof u === "string" && u.length <= 1_000 && !(car.vin && addressVin(u) && addressVin(u) !== car.vin.toUpperCase())).map((u) => `<a href="${u.replace(/"/g, "")}">`).join("")),
  };
}
