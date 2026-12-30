/**
 * The price a cash buyer would pay, from the listing's number and its own words. A down payment, a monthly payment, a
 * price that needs financing or a trade-in, and an amount off are kept apart, each with what it is, and none of them is
 * ever the cash price ("$600 down" isn't $600). Nothing is guessed: a price that can't be settled is a range, or none. Pure.
 */
import { offerDoubt } from "@/lib/deal/offers";
import type { PriceTerms } from "@/lib/deal/price-terms";
import { usd } from "@/lib/format";
import type { Range } from "./types";

export type KeptKind = "down-payment" | "monthly" | "finance-price" | "trade-in" | "discount" | "bid" | "invoice" | "sale";
export type Kept = { kind: KeptKind; amount: number };
export type CashPrice = {
  /** Null: the listing gives no cash price. */
  price: Range | null;
  /** The seller states this cash price in so many words, or nothing puts it in doubt. */
  settled: boolean;
  why: string | null;
  kept: Kept[];
};

const KEPT_WORDS: Record<KeptKind, string> = { "down-payment": "a down payment", monthly: "a monthly payment", "finance-price": "a price that needs financing", "trade-in": "a trade-in amount", discount: "an amount off", bid: "an auction bid", invoice: "what the dealer was invoiced", sale: "what it was sold for" };

const N = String.raw`(?<![\d,.])\$?\s?(\d{1,3}(?:,\d{3})+|\d{2,6})(?:\.\d\d)?(?![\d,]*\d|\s?k\b|\s?(?:mi|miles)\b)`;
const re = (s: string) => new RegExp(s, "gi");
const WITH = String.raw`with|w\/|after|includes?|including|reflects|plus`;
/** An amount named inside a price's condition ("includes $1,000 trade-in assistance"). */
const SOME = String.raw`\$\s?\d[\d,]*`;
/** Each kind with the words one of which its patterns need: a board has thousands of long ads, and most name none of them. */
const KINDS: [KeptKind, string[], RegExp[]][] = [
  ["down-payment", ["down", "deposit", "drive", "payment", "enganche", "gets you", "dn"], [
    re(String.raw`${N}\s*(?:dollars?\s+)?(?:(?:cash|total|starting|minimum|min\.?|as|is|the|a|your|low)\s+)*(?:down\b(?!\s*(?:from|to)\b)|dn\b|deposit\b|initial payment\b|(?:de\s+)?enganche\b|to drive\b|drives? (?:it|you)\b|gets? you (?:in|started|driving|approved|behind)\b)`),
    re(String.raw`\b(?:down ?payments?|money down|cash down|deposits?|initial payments?|enganche|(?<!(?:marked|prices?|come|coming|slashed|knocked)\s)down(?=\s*[:=]))\s*(?:(?:of|is|are|only|just|as low as|from|starting at|required|de|desde)\s*|[:=]\s*)*${N}`),
  ]],
  ["monthly", ["mo", "week", "wk"], [re(String.raw`${N}\s*(?:\/\s*|per\s+|a\s+|each\s+)(?:mo|month|wk|week|bi-?weekly)\b`), re(String.raw`${N}\s*(?:monthly|weekly|bi-?weekly)\b`)]],
  ["finance-price", ["financ", "credit", "oac", "w.a.c", "wac", "qualified"], [
    re(String.raw`\bfinanc(?:e|ed|ing)\s+(?:price|special)\s*(?:is\s*|of\s*|[:=]\s*)?${N}`),
    re(String.raw`${N}\s*(?:only\s+)?(?:with|w\/|if|when)\s+(?:you\s+|approved\s+|dealer\s+|our\s+|the dealer'?s\s+)*financ\w*`),
    re(String.raw`${N}\s*[,(]?\s*(?:only\s+)?(?:(?:with|w\/|on|upon)\s*approved credit|oac\b|o\.a\.c\b|wac\b|w\.a\.c\b|(?:for|to)\s+(?:well[- ])?qualified (?:buyers|customers))`),
    re(String.raw`${N}\s*(?:${WITH})\s+(?:a\s+|an\s+|the\s+|our\s+)?${SOME}\s+(?:dealer\s+)?financ\w*`),
  ]],
  ["trade-in", ["trade"], [
    re(String.raw`\btrade(?:(?:-| )?in)?\s+(?:price|value|allowance|credit|bonus|assistance)\s*(?:is\s*|of\s*|[:=]\s*)?${N}`),
    re(String.raw`\b(?:with|w\/|after|plus)\s*(?:a\s+|your\s+|any\s+)?(?:eligible\s+|qualifying\s+)?trade(?:(?:-| )?in)?\s*(?:is\s*|[:=]\s*)${N}`),
    re(String.raw`${N}\s*(?:cash\s+)?(?:only\s+)?(?:(?:(?:with|w\/|after|plus|\+|if|when)\s*(?:you\s+|a\s+|your\s+|any\s+)*(?:eligible\s+|qualifying\s+)?|(?:${WITH})\s+(?:a\s+|an\s+|your\s+)?${SOME}\s+)trade(?:in)?(?!-?ins\b|\w)|trade(?:-| )?in\b)`),
  ]],
  // An auction's bid, a dealer's own cost and a finished sale are three other facts, none an asking price ("priced at invoice" and "being sold for" are).
  ["bid", ["bid"], [
    re(String.raw`\b(?:current|starting|opening|high(?:est)?|winning|minimum|last|final|reserve)\s+bid\s*(?:(?:is|of|at|was)\s*|[:=]\s*)?${N}`),
    re(String.raw`\bbid(?:s|ding)?\s+(?:starts?|starting|opens?|is|now)\s+(?:at\s+)?${N}`), re(String.raw`${N}\s+(?:current|starting|opening|high|winning)\s+bid\b`),
  ]],
  ["invoice", ["invoice"], [re(String.raw`(?<!\b(?:at|below|under|over|above)\s+(?:(?:dealer|factory|our|the)\s+)*)\binvoice(?:\s+(?:price|cost|amount))?\s*(?:(?:is|of|was)\s*|[:=]\s*)?${N}`)]],
  ["sale", ["sold"], [re(String.raw`(?<!\b(?:be|being)\s+)\bsold\s+(?:for|at)\s+${N}`)]],
  ["discount", ["off", "rebate", "discount", "sav", "back", "coupon", "bonus", "allowance"], [
    re(String.raw`${N}\s*(?:off\b|rebate|discount|savings|cash ?back|coupon|cash (?:bonus|rebate|allowance|discount))`),
    re(String.raw`\b(?:discount|rebate|save|savings|cash ?back)\s*(?:of\s*|[:=]\s*)?[-–−]?\s*${N}`),
  ]],
];
const CASH_PRICE = [re(String.raw`\bcash price\s*(?:is\s*|of\s*|[:=]\s*)?${N}(?!(?:\.\d\d)?\s*(?:more|higher|extra|less|lower|off)\b)`), re(String.raw`${N}\s*cash price\b`)];

/** What a cash buyer pays on top of the listing's number. */
const CASH_MORE = [re(String.raw`\bcash (?:price|buyers?|sales?)\s*(?:is\s+|are\s+|pays?\s+|adds?\s+|[:=]\s*)?${N}\s*(?:more|higher|extra)\b`)];

const amounts = (text: string, patterns: RegExp[]) => patterns.flatMap((p) => [...text.matchAll(p)].map((m) => Number(m[1].replace(/,/g, ""))));
const one = (n: number): Range => ({ low: n, high: n });

export function cashPrice(i: { price: number | null; text?: string | null; terms?: PriceTerms | null; now: Date }): CashPrice {
  const text = (i.text ?? "").slice(0, 20_000);
  const kept: Kept[] = [];
  const lower = text.toLowerCase();
  for (const [kind, words, patterns] of KINDS) if (words.some((w) => lower.includes(w))) for (const amount of amounts(text, patterns)) if (!kept.some((k) => k.kind === kind && k.amount === amount)) kept.push({ kind, amount });
  const said = !lower.includes("cash price") ? [] : [...new Set(amounts(text, CASH_PRICE))].filter((n) => n >= 100 && !kept.some((k) => k.amount === n && k.kind !== "finance-price")).sort((a, b) => a - b);
  const p = i.price != null && Number.isFinite(i.price) && i.price > 0 ? i.price : null;
  const as = kept.find((k) => k.amount === p);
  const out = (price: Range | null, settled: boolean, why: string | null): CashPrice => ({ price, settled, why, kept });

  // The seller names a cash price: that one, unless its own words or the listing's number say another.
  if (said.length) {
    const all = [...new Set([...said, ...(p != null && !as && !i.terms?.condition ? [p] : [])])].sort((a, b) => a - b);
    return all.length === 1 ? out(one(all[0]), true, p === all[0] ? null : `The listing's number is ${as ? KEPT_WORDS[as.kind] : `for ${i.terms!.condition}`}; its cash price is ${usd(all[0])}`) : out({ low: all[0], high: all[all.length - 1] }, false, `The listing gives ${all.length} cash prices: ask which one is real`);
  }
  if (p == null) return out(null, false, "The listing gives no price");
  if (as) return as.kind === "finance-price" ? out({ low: p, high: null }, false, `${usd(p)} needs financing: ask for the cash price`) : out(null, false, `${usd(p)} is ${KEPT_WORDS[as.kind]}, not the car's price`);
  const more = lower.includes("cash") ? Math.max(0, ...amounts(text, CASH_MORE)) : 0;
  if (more) return out(one(p + more), false, `The listing says a cash buyer pays ${usd(more)} more: ask for the cash price`);
  const t = i.terms;
  const from = t?.promo && t.promo.price === p ? t.promo.from : null;
  // Without what it asks for, the discount goes: he'd pay the price before it. A page to print is his to bring.
  if (t?.condition && t.condition !== "a printed copy of the page") return from != null ? out(one(from), false, `${usd(p)} needs ${t.condition}; without it the page's price is ${usd(from)}`) : out({ low: p, high: null }, false, `${usd(p)} needs ${t.condition}: ask for the cash price`);
  const doubt = offerDoubt(t, i.now);
  if (doubt) return out({ low: p, high: from ?? (t?.condition ? p : null) }, false, `${doubt}: ask for the cash price today`);
  return out(one(p), true, null);
}
