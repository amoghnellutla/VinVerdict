import { pageParts } from "@/lib/evidence/page-parts";
import { STATES } from "@/lib/geo/zip";
import { aboutTotal } from "./offer";

/**
 * What a dealer's own listing page says about its documentation fee, in its own words (2026-12-25: 52 cars had "Fees
 * not stated"; six of the 32 dealer pages the board opened did state it). The one reader for the board, the deep check
 * and the Deal finder (they had three, 2026-12-26: each took the first amount on the page, so a Virginia car could get
 * the Maryland fee). Strict: a sentence about a loan, a delivery or a government charge is not the fee, a range or an
 * "up to" is not an amount, and words that disagree settle nothing. Never worked out from two prices. Pure.
 */
export type FeeKind = "none" | "zero" | "included" | "excluded" | "amount" | "by-state" | "range" | "financing" | "conflict";
export type FeeReading = { kind: FeeKind; amount: number | null; /** By the state the car is sold in: { VA: 999, MD: 500 }. */ byState: Record<string, number>; quote: string };
export type PageFee = { amount: number | null; byState: Record<string, number>; included: boolean; quote: string } | null;

const FEE = String.raw`(?:(?:dealer|dealership|vehicle)\s+)?(?:doc(?:ument(?:ation|ary|s)?)?\.?|dealer|dealership|processing|administrative|admin|pre-?delivery)(?:\s+(?:and\s+|&\s*)?(?:preparation|prep|processing|service|handling))*\s+(?:fee|charge)s?`;
const MONEY = String.raw`\$\s?(\d{1,2},\d{3}|\d{1,4})(?:\.(\d{2}))?(?!\d|,\d)`;
const re = (s: string, f = "i") => new RegExp(s, f);
const ANY_FEE = re(String.raw`\b${FEE}\b`);
const AFTER = re(String.raw`\b${FEE}\b(?!\s*(?:and\b|or\b|,(?!\s*(?:currently|of|which is)\b)))[^.$!?\d]{0,40}${MONEY}`, "gi");
const BEFORE = re(String.raw`${MONEY}\s+(?:non-?(?:negotiable|refundable)\s+)?(?:standard\s+)?${FEE}\b`, "gi");
/** The state's own charges, taken out before anything is read: "a title processing fee of $85". */
const GOVERNMENT = /\b(?:titl(?:e|ing)|registration|tags?|plates?|licens(?:e|ing)|dmv|mvd|state|county|government|emissions?|smog)\s+(?:document(?:ation|ary)?|processing|admin\w*|service)\s+(?:fee|charge)s?/gi;
/** "Tax, tag, title and $399 service fee are extra": beside the tax and title it's the dealer's fee; elsewhere a repair's. */
const SERVICE = /(?<!\b(?:dealer|processing|document\w*|doc|and|&)\s)\bservice fee\b/gi;
const LISTED_CHARGE = /\bfinanc(?:e|ing) charges?\b/gi;
const FINANCING = /\b(?:financ\w*|loans?|lenders?|credit (?:report|application)|application)\b/i;
const OTHER_SERVICE = /\b(?:deposit|deliver(?:y|ed|ies)|shipping|shipped|transport\w*|late fee|auction|per month|a month|monthly)\b|\/mo\b/i;
const RANGE = /\b(?:up to|as low as|as much as|starting at|ranges?|between|vary|varies)\b|\bfrom \$|\bmay (?:charge|apply)\b|\$\s?[\d,.]+\s*(?:-|–|—|to)\s*\$\s?\d|\$\s?[\d,]+\+/i;
const INCLUDED = re(String.raw`\bprices? (?:already )?includes? (?:all |the |any |our |a )*(?:applicable )?(?:${MONEY}\s+)?${FEE}\b|\b${FEE}(?:\s*(?:of|:)?\s*${MONEY})? (?:is|are) (?:already )?included in (?:the|our|this) (?:\w+ )?price\b|${MONEY}\s+${FEE}\s*(?:is |are )?(?:already )?included in (?:the |our |this )(?:\w+ )?price\b|\b${FEE}\s*(?:of\s*)?\(?${MONEY}\)?\s*(?:is |are )?included(?:\s+in (?:the |our |this )?(?:\w+ )?price)?\s*(?:[.!)]|$)`);
const NOT_INCLUDED = /\b(?:not|never|no|neither|nor|without|before|total with|don['’]?t|doesn['’]?t|exclud\w*|unless|plus|except|if|other than)\b/i;
const ZERO = re(String.raw`\$\s?0(?:\.00)?\s+${FEE}\b|\b${FEE}\s*(?:of|is|:)?\s*\$\s?0(?:\.00)?(?![\d,.])|\b(?:no|zero)\s+(?:additional |extra )?${FEE}\b|\b(?:never|don['’]?t|do not) charge (?:any |a |you a )?${FEE}\b`);
/** "No additional dealer fees": a site's own line (Autotrader prints it on an auction broker's car too), no promise about this dealer's fee. */
const SITE_LINE = /\bno (?:additional|extra|other) (?:dealer|dealership) (?:fee|charge)s\b/i;
const ZERO_LIMITS = /\b(?:unless|except|if|when|with|for (?:cash|military|members|veterans))\b/i;
const EXCLUDED = /\b(?:exclud\w*|not includ\w*|(?:do|does) not include|don['’]?t include|doesn['’]?t include|plus|additional|extra|subject to|calculated at)\b/i;
/** Terms a dealer gives for every car it sells, the only ones read below the other cars. */
const EVERY_CAR = /\b(?:all|every|each|any)\b[^.]{0,40}\b(?:vehicles?|cars?|sales?|prices?|purchases?)\b|\b(?:advertised|listed|internet|our) prices\b|\bprices (?:do not|don['’]?t|exclude|include)\b|\bwe charge\b|\bdisclaimer\b/i;
const NAMES = Object.entries(STATES).sort((a, b) => b[1].length - a[1].length);
const CODE = new Map(NAMES.map(([code, name]) => [name.toLowerCase(), code]));
const PLACE = re(String.raw`\b(?:in|at our|for our)\s+(${NAMES.map(([, n]) => n).join("|")})\b|\b(${NAMES.map(([, n]) => n).join("|")})\s*(?:sales|stores?|locations?)?\s*[:(]\s*(?=\$)`, "gi");
const PLACE_CODE = new RegExp(String.raw`\(\s*(${NAMES.map(([c]) => c).join("|")})\s*\)|\bin (${NAMES.map(([c]) => c).join("|")})\b|\b(${NAMES.map(([c]) => c).join("|")})\s*:\s*(?=\$)`, "g");
const ANY_STATE = re(String.raw`\b(?:${NAMES.map(([, n]) => n).join("|")})\b`);
const BUYERS = /\b(?:residents?|buyers? (?:in|from)|customers? (?:in|from))\b/i;
const SENTENCE = /(?<=[.!?])\s+(?=[A-Z$*])|\n+/;

const value = (whole: string, cents?: string) => Number(whole.replace(/,/g, "")) + (cents ? Number(cents) / 100 : 0);
const real = (n: number) => n >= 50 && n <= 1_500;

/** "Prices do not include $399.00 dealer documentation fee, charges for sales tax if you are Tennessee resident, ...": the fee is
 * the first thing on the list, and what follows is about the others (a dealer's page, Dec 30). Not "..., for residents of". */
const FIRST_LEFT_OUT = re(String.raw`^.{0,60}\bnot include (?:a |an |the |our )?${MONEY}\s+${FEE}(?=,\s*(?!(?:for|if|when|unless|only|in|at|on|to|or|and)\b))`);

/** The fee alone when the rest of such a list is about other things; the whole sentence when the rest has more to say about the
 * fee: another amount, "up to", "waived", or whose or which state's it is ("$799 dealer fee, $999 in Florida"). */
function firstLeftOut(s: string): string {
  const first = FIRST_LEFT_OUT.exec(s)?.[0];
  if (!first) return s;
  const rest = s.slice(first.length);
  const next = rest.split(",")[1] ?? "";
  const more = /\$|\bwaived\b/i.test(rest) || RANGE.test(rest) || rest.search(PLACE) >= 0 || rest.search(PLACE_CODE) >= 0 || (BUYERS.test(next) && !/\b(?:tax(?:es)?|tags?|title|registration|licen[sc]e)\b/i.test(next));
  return more ? s : first;
}

/** The state each amount goes with, when the sentence pairs them one to one ("$500 in Maryland, $999 in Virginia"). */
function statePairs(s: string): Record<string, number> | null | "unclear" {
  // "$300 for Maryland residents": where the buyer lives, and it doesn't say which fee this lot charges.
  if (BUYERS.test(s) && ANY_STATE.test(s) && new RegExp(MONEY).test(s)) return "unclear";
  const at: { at: number; state?: string; n?: number }[] = [];
  for (const m of s.matchAll(PLACE)) at.push({ at: m.index, state: CODE.get((m[1] ?? m[2]).toLowerCase())! });
  for (const m of s.matchAll(PLACE_CODE)) at.push({ at: m.index, state: m[1] ?? m[2] ?? m[3] });
  if (!at.length) return null;
  for (const m of s.matchAll(re(MONEY, "g"))) at.push({ at: m.index, n: value(m[1], m[2]) });
  if (!at.some((x) => x.n != null)) return null;
  at.sort((a, b) => a.at - b.at);
  const out = new Map<string, number>();
  if (at.length % 2) return "unclear";
  for (let k = 0; k < at.length; k += 2) {
    const [a, b] = [at[k], at[k + 1]];
    const state = a.state ?? b.state;
    const n = a.n ?? b.n;
    if (!state || n == null || !real(n) || (out.get(state) ?? n) !== n) return "unclear";
    out.set(state, n);
  }
  return Object.fromEntries(out);
}

export function readFee(text: string): FeeReading {
  const { main, rest } = pageParts(text);
  // "Doc Fee" on one line, its amount on the next; or "We charge a documentation fee. It is $375".
  const joined = (t: string) => t.slice(0, 60_000).replace(re(String.raw`(\b${FEE})[ \t]*:?[ \t]*\n+[ \t]*(?=\$)`, "gi"), "$1 ").replace(re(String.raw`(\b${FEE})\.\s+(?:it|this)(?:['’]s| is)\s+(?=\$)`, "gi"), "$1 is ");
  const lines = [...joined(main).split(SENTENCE), ...joined(rest).split(SENTENCE).filter((s) => EVERY_CAR.test(s))];
  const byState: Record<string, number> = {};
  const amounts = new Map<number, string>();
  const seen: Partial<Record<"included" | "zero" | "state" | "range" | "financing" | "excluded" | "unclear", string>> = {};
  for (const [k, raw] of lines.entries()) {
    const bare = raw.replace(/\s+/g, " ").replace(GOVERNMENT, " ").replace(LISTED_CHARGE, " ").trim();
    const all = /\b(?:tax|tags?|title|licen[sc]e)\b/i.test(bare) && EXCLUDED.test(bare) ? bare.replace(SERVICE, "dealer service fee") : bare;
    const s = firstLeftOut(all);
    if (s.length < 6 || s.length > 1_200 || !ANY_FEE.test(s)) continue;
    const quote = s.slice(0, 240);
    if (FINANCING.test(s)) {
      if (new RegExp(MONEY).test(s)) seen.financing ??= quote;
      continue;
    }
    if (INCLUDED.test(s) && !NOT_INCLUDED.test(s)) {
      // "Out-the-door price includes the $895 dealer fee" beside a $14,200 asking price: which one it's in isn't said.
      if (aboutTotal(s, lines[k - 1])) seen.unclear ??= quote;
      else seen.included ??= quote;
      continue;
    }
    if (OTHER_SERVICE.test(s)) continue;
    if (SITE_LINE.test(s) && !/\$/.test(s)) continue;
    if (ZERO.test(s)) {
      if (!ZERO_LIMITS.test(s)) seen.zero ??= quote;
      continue;
    }
    const pairs = statePairs(s);
    if (pairs) {
      if (pairs === "unclear") seen.unclear ??= quote;
      else {
        for (const [st, n] of Object.entries(pairs)) {
          if (byState[st] != null && byState[st] !== n) seen.unclear ??= quote;
          byState[st] ??= n;
        }
        seen.state ??= quote;
      }
      continue;
    }
    if (RANGE.test(s)) {
      seen.range ??= quote;
      continue;
    }
    let any = false;
    for (const m of [...s.matchAll(AFTER), ...s.matchAll(BEFORE)]) {
      const n = value(m[1], m[2]);
      // "Doc fee waived": said of this car or a sale's day, nobody knows; "waived for active military" isn't about him.
      if (!real(n) || (/\bwaived\b/i.test(s) && !/\bwaived (?:for|if|with|when)\b/i.test(s))) continue;
      amounts.set(n, quote);
      any = true;
    }
    if (!any && EXCLUDED.test(s)) seen.excluded ??= quote;
  }
  const named = Object.keys(byState).length > 0;
  const none = { amount: null, byState: {} };
  // "Includes the fee" beside a fee added on, a list by state beside one amount for all, two amounts, "no fees" beside a
  // fee: the page disagrees with itself.
  const says = [seen.included || seen.zero, amounts.size, named].filter(Boolean).length;
  if (seen.unclear || amounts.size > 1 || says > 1) return { kind: "conflict", ...none, quote: seen.unclear ?? [...amounts.values()].at(-1) ?? seen.included ?? seen.zero ?? "" };
  if (seen.included) return { kind: "included", ...none, quote: seen.included };
  if (seen.zero) return { kind: "zero", amount: 0, byState: {}, quote: seen.zero };
  if (named) return { kind: "by-state", amount: null, byState, quote: seen.state! };
  if (amounts.size) return { kind: "amount", amount: [...amounts.keys()][0], byState: {}, quote: [...amounts.values()][0] };
  for (const kind of ["range", "financing", "excluded"] as const) if (seen[kind]) return { kind, ...none, quote: seen[kind] };
  return { kind: "none", ...none, quote: "" };
}

/** The reading when it settles a fee (somewhere), else null. */
export function settledFee(f: FeeReading): PageFee {
  return ["amount", "zero", "included", "by-state"].includes(f.kind) ? { amount: f.amount, byState: f.byState, included: f.kind === "included", quote: f.quote } : null;
}
export const pageFee = (text: string): PageFee => settledFee(readFee(text));

/** The dollar amounts a page shows (at most 80), to see that it still asks a car's price. */
export const pagePrices = (text: string): number[] => [...new Set([...text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d{4,6})\b/g)].map((m) => value(m[1])).filter((n) => n >= 500))].slice(0, 80);

/**
 * That fee for one car. With a list by state it's the state the car is sold in, never where the buyer registers it, and
 * unknown when that isn't known. "Included" only while the page asks the car's price.
 */
export function feeOnPage(fee: PageFee | undefined, prices: number[], car: { price: number; state: string | null }): { included: true } | { amount: number } | null {
  if (!fee) return null;
  if (fee.included) return prices.includes(car.price) ? { included: true } : null;
  const n = fee.amount ?? (car.state ? fee.byState[car.state.toUpperCase()] : undefined);
  return n != null ? { amount: n } : null;
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
/** "$500 in Maryland, $999 in Virginia". */
export const byStateWords = (f: Record<string, number>) => Object.entries(f).sort((a, b) => a[1] - b[1]).map(([s, n]) => `${usd(n)} in ${(STATES as Record<string, string>)[s] ?? s}`).join(", ");

/** Why the page's fee words settle nothing for a car, for the buyer; null when they say nothing about a fee, or settle it. */
export function feeOpenWords(f: FeeReading, state: string | null): string | null {
  switch (f.kind) {
    case "excluded": return "The dealer's page mentions a fee on top, but not how much";
    case "range": return "The dealer's page gives a range or a limit for its fee, not an amount";
    case "financing": return "The dealer's page gives a fee for financed cars only";
    case "conflict": return "The dealer's page disagrees with itself about its fee";
    case "by-state": return state && f.byState[state.toUpperCase()] != null ? null : `The dealer's page lists a fee by state (${byStateWords(f.byState)}), and ${state ? "not for the state this car is in" : "where this car is sold isn't known"}`;
    default: return null;
  }
}
