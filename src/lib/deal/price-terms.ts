/**
 * What an advertised price leaves out, in the ad's own words (release review of df3fd7a): charges the dealer says are
 * mandatory and not in the price ("plus a mandatory $199 electronic filing fee"), and a price that only holds with the
 * dealer's financing or a trade-in. Read line by line; an optional extra, a charge already in the price, or "no
 * financing required" is neither.
 *
 * Also the discount behind the price (2026-12-26, a 2017 Accord Hybrid at $13,966 less a $2,000 internet discount): its
 * arithmetic, kept only when the page's own numbers add up and never subtracted again; what a buyer must do to get it;
 * and the dates the page gives for it. A date is the page's own: reading the page again today never makes it newer. Pure.
 */
import { readFee } from "./page-fee";

export type PriceTerms = {
  /** Required charges with an amount, not in the advertised price. The dealer's documentation fee isn't one (lib/deal/page-fee). */
  charges?: { label: string; amount: number }[];
  /** The advertised price needs this: not a cash price. */
  condition?: "dealer financing" | "a trade-in" | "a printed copy of the page";
  /** Said of some cars or some offers only: a question to ask, never a fact about this car. */
  maybe?: "dealer financing" | "a trade-in";
  /** The page's own arithmetic: `from` less `off` is `price`, the advertised price. */
  promo?: { from: number; off: number; price: number; /** What the page calls it ("internet discount"). */ label?: string };
  /** The days the page gives for its price or offer (ISO); `to` null when it only says from when. */
  dates?: { from: string | null; to: string | null }[];
  /** The dealer's fee by the state the car is sold in, when its page lists more than one. */
  feeByState?: Record<string, number>;
  /** Why the page's words about its fee settle nothing for this car (lib/deal/page-fee `feeOpenWords`). */
  feeOpen?: string;
  /** When the dealer's page these came from was read, if not with the listing itself. */
  readAt?: string;
};

const MONEY = /\$\s?(\d{1,3}(?:,\d{3})+|\d{2,5})(?:\.\d\d)?\b/g;
const CHARGE = /\b(?:fee|fees|charge|package|pkg|prep|reconditioning|recon|etch(?:ing)?|add-?on|protection|filing|processing|documentation|doc|nitrogen|tint|lojack|gps|anti-?theft|accessor(?:y|ies))\b/i;
const REQUIRED = /\b(?:mandatory|required|non-?negotiable|not optional|must (?:be )?(?:pay|paid|purchase|purchased|add|added)|on (?:every|all) (?:vehicles?|cars?|sales?)|will be added|is added|added to (?:the |every |all |our )?(?:advertised |sale |listed )?(?:price|sale|vehicle)s?)\b/i;
const OUTSIDE = /\b(?:not included|does(?:n'?t| not) include|excludes?|excluding|plus|in addition|on top|extra|will be added|is added|added to|before)\b/i;
const INSIDE = /\b(?:(?<!\b(?:not|never|\w+n['’]t)\s+(?:be\s+)?)included in (?:the |our )?(?:advertised |sale |listed )?price|price includes|already included|fees?(?:\/add-ons)? included)\b/i;
const OPTIONAL = /\b(?:optional|if desired|available for|waived|no (?:mandatory|required|additional|hidden|doc(?:umentation)?|dealer)|not (?:mandatory|required))\b/i;
const FINANCE = /\b(?:price|discount|offer|savings|rebate|special)\b[^.!?\n]{0,90}\b(?:requires?|must|only (?:with|if|when)|contingent|when you|with (?:qualif\w+ |approved )?(?:dealer )?financ|if you|when financ|subject to)\b[^.!?\n]{0,60}\bfinanc|\bmust finance\b|\bfinance price\b|\b(?:discount|savings|rebate|bonus) (?:for|with) financing\b/i;
const TRADE = /\b(?:price|discount|offer|savings|special)\b[^.!?\n]{0,90}\b(?:requires?|must|only (?:with|if|when)|contingent|with (?:a |your )?(?:qualif\w+ |eligible )?trade|when you)\b[^.!?\n]{0,60}\btrade|\bmust (?:have a )?trade\b|\btrade-?in (?:is )?(?:required|assistance included)\b/i;
const NOT_NEEDED = /\b(?:no|not|without|does(?:n'?t| not))\b[^.!?\n]{0,30}\b(?:financ\w*|trade(?:-?in)?)\b[^.!?\n]{0,20}\b(?:required|needed|necessary)\b|\b(?:does(?:n'?t| not)|no need to) (?:require|have to|need)?[^.!?\n]{0,30}(?:financ|trade)/i;

/** "Print this page and present it at the store": a print button alone isn't one. */
const PRINT = /\bprint(?:ed|out)?\b[^.!?\n]{0,70}\b(?:present|bring|show|mention)\w*\b|\b(?:present|bring|show)\b[^.!?\n]{0,40}\b(?:print(?:ed|out)?|copy of|this (?:page|ad|offer|coupon))\b/i;
const SOME = /\b(?:may|might|some|certain|select|in some cases)\b/i;
/** "Financing may be required on some vehicles": about its cars or its price, not "financing available". */
const MAYBE = (what: string) => new RegExp(String.raw`\b${what}\w*\b[^.!?\n]{0,60}\b(?:requir\w+|need\w*|must|appl(?:y|ies))\b|\b(?:requir\w+|needs?|must)\b[^.!?\n]{0,40}\b${what}`, "i");
const [MAYBE_FINANCE, MAYBE_TRADE] = [MAYBE("financ"), MAYBE("trade")];
const ABOUT_PRICE = /\b(?:vehicles?|cars?|models?|units?|price|discount|offer|special|savings|promotion)\b/i;

const FROM_LABEL = String.raw`(?:retail|msrp|list|regular|original|was|market)(?: (?:price|value))?`;
const OFF_LABEL = String.raw`(?:(?:internet|dealer|online|web|cash|special|promo\w*|manager['’]?s)\s+)*(?:discount|savings|rebate|promotion|special|off|you save)`;
const amountsAfter = (label: string, text: string) => [...text.matchAll(new RegExp(String.raw`\b(${label})\b\s*:?\s*[-–−]?\s*\$\s?(\d{1,3}(?:,\d{3})+|\d{2,6})(?!\d|,\d)`, "gi"))].map((m) => ({ n: Number(m[2].replace(/,/g, "")), label: m[1].toLowerCase() }));

const PACKAGE = String.raw`\b(?:package|pkg|protection|etch(?:ing)?|nitrogen|tint|lojack|anti-?theft|add-?ons?|accessor(?:y|ies))\b`;
/** Both in one clause: "premium package, all required service done" requires no package. */
const DEMANDED = new RegExp(`${PACKAGE}[^,;]{0,60}(?:${REQUIRED.source})|(?:${REQUIRED.source})[^,;]{0,60}${PACKAGE}`, "i");
/** The sentence that requires a dealer's package without giving its price ("a mandatory protection package is added"); null when none does. */
export const unpricedExtra = (text: string | null | undefined): string | null =>
  (text ?? "").split(/(?<=[.!?])\s+|\n+/).find((s) => DEMANDED.test(s) && !/\$\s?\d/.test(s) && !INSIDE.test(s) && !OPTIONAL.test(s.replace(/\bnot optional\b/gi, "mandatory")) && !SOME.test(s))?.trim() ?? null;

/** The discount the page's own three numbers agree on ("Retail $13,966, Internet Discount -$2,000, Internet Price $11,966"). */
function promoOf(text: string): PriceTerms["promo"] {
  const shown = new Set([...text.matchAll(MONEY)].map((m) => Number(m[1].replace(/,/g, ""))));
  for (const { n: from } of amountsAfter(FROM_LABEL, text)) {
    for (const { n: off, label } of amountsAfter(OFF_LABEL, text)) if (off >= 50 && from - off >= 500 && shown.has(from - off)) return { from, off, price: from - off, ...(/\b(?:discount|savings|rebate|promotion|special)$/.test(label) ? { label } : {}) };
  }
  return undefined;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = /\b(\d{1,2})\/(\d{1,2})\/(20\d\d|\d\d)\b|\b(20\d\d)-(\d\d)-(\d\d)\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b/gi;
const OFFER = /\b(?:price[sd]?|pricing|offers?|specials?|sale|promotions?|discounts?|savings|rebates?|coupons?)\b/i;
const VALID = /\b(?:valid|expir\w+|good (?:through|thru|until|till)|ends?|ending|effective|through|thru|until|till)\b/i;
const ONE_DAY = /\b(?:24[- ]hours?|one day|1[- ]day|today only|this day only)\b/i;
const NOT_OFFER = /\b(?:warranty|registration|inspection|copyright|reviews?)\b/i;

function datesOf(s: string): { from: string | null; to: string | null } | null {
  if (!OFFER.test(s) || !VALID.test(s) || NOT_OFFER.test(s)) return null;
  const days = [...s.matchAll(DATE)].flatMap((m) => {
    const [y, mo, d] = m[3] ? [m[3].length === 2 ? 2_000 + Number(m[3]) : Number(m[3]), Number(m[1]), Number(m[2])] : m[4] ? [Number(m[4]), Number(m[5]), Number(m[6])] : [Number(m[9]), MONTHS.indexOf(m[7].toLowerCase()) + 1, Number(m[8])];
    const at = new Date(Date.UTC(y, mo - 1, d));
    return at.getUTCMonth() === mo - 1 && at.getUTCDate() === d ? [at.toISOString().slice(0, 10)] : [];
  }).sort();
  if (!days.length) return null;
  if (days.length > 1) return { from: days[0], to: days[days.length - 1] };
  if (ONE_DAY.test(s)) return { from: days[0], to: days[0] };
  return /\b(?:from|effective|starting|starts|begins)\b/i.test(s) && !/\b(?:through|thru|until|till|expir\w+|ends?|to)\b/i.test(s) ? { from: days[0], to: null } : { from: null, to: days[0] };
}

/** The price itself said to be on credit: "$15,900 with $2,000 down", "$15,900 with approved credit". A monthly payment on those words isn't the price. */
const PRICE_ON_CREDIT = /\$\s?\d{1,3},\d{3}\*?,? (?:with|w\/) (?:an? )?(?:approved credit|\$\s?[\d,]+ (?:cash )?down)\b/i;

export function readPriceTerms(text: string): PriceTerms | null {
  const charges: { label: string; amount: number }[] = [];
  let condition: PriceTerms["condition"];
  let printed = false;
  let maybe: PriceTerms["maybe"];
  const dates: NonNullable<PriceTerms["dates"]> = [];
  const promo = promoOf(text);
  for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
    const some = SOME.test(s);
    if (!condition && !some && !NOT_NEEDED.test(s)) condition = FINANCE.test(s) || PRICE_ON_CREDIT.test(s) ? "dealer financing" : TRADE.test(s) ? "a trade-in" : undefined;
    if (!maybe && some && !NOT_NEEDED.test(s) && ABOUT_PRICE.test(s)) maybe = MAYBE_FINANCE.test(s) ? "dealer financing" : MAYBE_TRADE.test(s) ? "a trade-in" : undefined;
    printed ||= PRINT.test(s);
    const d = datesOf(s);
    if (d && !dates.some((x) => x.from === d.from && x.to === d.to)) dates.push(d);
    if (!CHARGE.test(s) || INSIDE.test(s) || OPTIONAL.test(s) || !(REQUIRED.test(s) || /\b(?:excludes?|excluding|not included|plus)\b/i.test(s))) continue;
    // A required charge the ad doesn't place in or out of the price is taken as outside: asking costs less than assuming.
    if (!REQUIRED.test(s) && !OUTSIDE.test(s)) continue;
    // The dealer's own documentation fee is read apart (lib/deal/page-fee): here it would be added a second time, and a
    // list of two states' fees would be added up.
    const fee = readFee(s);
    if (fee.kind === "by-state" || fee.kind === "conflict") continue;
    for (const m of s.matchAll(MONEY)) {
      const amount = Number(m[1].replace(/,/g, ""));
      // The words right around the amount must name a charge ("Price $14,900 plus $199 filing fee": 199, not 14,900).
      const around = s.slice(Math.max(0, m.index - 28), m.index + m[0].length + 32);
      if (amount < 20 || amount > 5_000 || Math.floor(fee.amount ?? 0) === amount || !CHARGE.test(around) || /\bper month\b|\/mo\b|\bdown payment\b/i.test(around)) continue;
      const label = /\b((?:electronic |dealer |documentation |doc |processing |vin )?(?:filing|documentation|doc|processing|reconditioning|recon|prep|protection|etch(?:ing)?|nitrogen|tint|lojack|gps|anti-?theft|dealer)(?: \w+)? (?:fee|charge|package|pkg)|(?:etch(?:ing)?|nitrogen|tint|lojack))\b/i.exec(around)?.[1] ?? "required charge";
      if (!charges.some((c) => c.amount === amount)) charges.push({ label: label.toLowerCase(), amount });
    }
  }
  condition ??= printed ? "a printed copy of the page" : undefined;
  const out: PriceTerms = {
    ...(charges.length ? { charges: charges.slice(0, 6) } : {}), ...(condition ? { condition } : {}), ...(maybe && maybe !== condition ? { maybe } : {}),
    ...(promo ? { promo } : {}), ...(dates.length ? { dates: dates.slice(0, 4) } : {}),
  };
  return Object.keys(out).length ? out : null;
}

/** Two reads of one dealer's offer (its list and the car's own page): every condition and date of both is kept. */
export function mergeTerms(a: PriceTerms | null | undefined, b: PriceTerms | null | undefined): PriceTerms | null {
  if (!a || !b) return a ?? b ?? null;
  const charges = [...(a.charges ?? []), ...(b.charges ?? []).filter((x) => !a.charges?.some((y) => y.amount === x.amount))];
  const dates = [...(a.dates ?? []), ...(b.dates ?? []).filter((x) => !a.dates?.some((y) => y.from === x.from && y.to === x.to))].sort((x, y) => ((x.to ?? x.from ?? "") < (y.to ?? y.from ?? "") ? -1 : 1));
  // The stricter condition speaks: financing, then a trade-in, then a printed page.
  const order = ["dealer financing", "a trade-in", "a printed copy of the page"] as const;
  const condition = order.find((x) => a.condition === x || b.condition === x);
  const maybe = [a.maybe, b.maybe].find((x) => x && x !== condition);
  const { charges: _c, dates: _d, condition: _n, maybe: _m, ...rest } = { ...b, ...a };
  void [_c, _d, _n, _m];
  return { ...rest, ...(charges.length ? { charges } : {}), ...(condition ? { condition } : {}), ...(maybe ? { maybe } : {}), ...(dates.length ? { dates } : {}) };
}

/** The end of an ISO day at its earliest in the US (midnight Eastern in summer): at that moment the offer has ended. */
const dayEnds = (iso: string) => Date.parse(`${iso}T00:00:00Z`) + 28 * 3_600_000;

/** How the page's own dates stand now: past, disagreeing, current, or none given. When it was read never counts. */
export function offerDates(t: PriceTerms | null | undefined, now: Date): "none" | "current" | "ended" | "conflict" {
  const ends = [...new Set((t?.dates ?? []).map((d) => d.to))];
  if (!ends.length) return "none";
  const over = ends.filter((d) => d != null && now.getTime() >= dayEnds(d));
  if (over.length === ends.length) return "ended";
  return over.length || ends.length > 1 ? "conflict" : "current";
}

/** A dealer documentation, processing or administrative fee, by its label: the dealer fee itself, not a charge besides it. */
export const isDealerFee = (label: string) => /\b(?:doc\w*|processing|admin\w*|predelivery|pre-delivery)\b|^dealer (?:fee|charge)$/i.test(label) && !/\b(?:filing|prep|protection)\b/i.test(label);

export const chargesTotal = (t: PriceTerms | null | undefined) => (t?.charges ?? []).reduce((s, c) => s + c.amount, 0);
