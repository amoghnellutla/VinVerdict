/**
 * Money asked for before the buyer has seen the car: a deposit "to hold it", money for the address ("put 150 on my
 * Cash App and I'll drop the pin"), "a hundred bucks to pencil you in". The same request is found however it's
 * worded, with or without "Seller said:" in front, so a raw message and an attributed one get the same warning.
 *
 * Three things must be in the same message: an ask (send, put, pay, "I need"), money (an amount, a payment app, a
 * deposit) and what it's tied to (before seeing the car, to hold it, the address once it clears). A denial ("I'll
 * never ask for a deposit"), money paid in person ("pay cash when you get here, I'll text the address") and a buyer's
 * own question ("is sending $150 by Zelle safe?") aren't requests. Pure: nothing is sent or saved.
 */

import { normalizeText } from "@/lib/listing/text";

export type MoneyDemand = {
  amount: number | null;
  method: string | null;
  /** What the money is for, as the message puts it. */
  purpose: "address" | "reservation" | "viewing" | "unknown";
  /** The sentence that asks for the money, as written. */
  quote: string;
};

const WORD_AMOUNTS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, "a hundred": 100, "one hundred": 100, "two hundred": 200, "three hundred": 300, "five hundred": 500,
};
const WORD_MONEY = /\b(a hundred|one hundred|two hundred|three hundred|five hundred|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\s?(?:bucks|dollars)\b/;
const NUM_MONEY = /\$\s?(\d[\d,]*)|\b(\d[\d,]*)\s?(?:bucks|dollars|usd)\b|\bput (\d[\d,]*) on\b/;
const METHOD = /\b(zelle|cash ?app|venmo|paypal|chime|apple (?:pay|cash)|gift ?cards?|bitcoin|crypto|usdt|western union|moneygram|wire)\b/;
const METHOD_NAME: Record<string, string> = {
  zelle: "Zelle", cashapp: "Cash App", venmo: "Venmo", paypal: "PayPal", chime: "Chime", applepay: "Apple Pay", applecash: "Apple Cash",
  giftcard: "gift card", giftcards: "gift cards", bitcoin: "bitcoin", crypto: "crypto", usdt: "USDT", westernunion: "Western Union", moneygram: "MoneyGram", wire: "wire",
};
const MONEY = new RegExp(`${NUM_MONEY.source}|${WORD_MONEY.source}|${METHOD.source}|\\bdeposit\\b|\\bthe money\\b`);
// Someone asking the buyer for it (the seller's voice).
const ASK = /\b(send|put|pay|transfer|wire)\b|\b(?:zelle|venmo|cash ?app|paypal)\s+(?:me|us|it|him|her|the|\$?\d)|\bi(?:'d| would)? need\b|\bneed you to\b|\byou(?:'ll| will)? (?:have|need) to\b|\byou must\b|\bi require\b|\bm[aá]nd(?:a|ame)\b|\benv[ií](?:a|ame)\b|\bdeposit(?:a|e|ame)\b/;
// An amount put as the price of a hold, with no verb ("a hundred bucks to pencil you in", "$100 and I'll hold it").
const IMPLIED = new RegExp(`(?:${NUM_MONEY.source}|${WORD_MONEY.source})\\s+(?:to|and i(?:'ll| will))\\s+(?:hold|reserve|save|lock|secure|pencil|put you)\\b`, "g");
// The ask is denied just before it ("I'll never ask you to send", "no need to pay", "don't send").
const DENIED = /\b(no|never|not|don'?t|do not|won'?t|will not|nobody|no need to|no one)\b(?:[\s-]+[\w']+){0,3}[\s-]*$/;
// Money handed over when the buyer is there, which is how a sale should go.
const IN_PERSON = /\b(?:when|after|once) you (?:get here|arrive|come|see|look at|check|pick|inspect|test|buy|purchase)|\bafter (?:the )?(?:purchase|sale)\b|\bin person\b|\bat (?:the )?(?:bank|pickup|pick-up|sale|signing)\b|\bon pickup\b|\bafter (?:the |your )?(?:inspection|test drive)\b/;

const TIES: [MoneyDemand["purpose"], RegExp][] = [
  ["address", /\b(?:share|send|drop|give|text|tell|pass)\b[^.!?]{0,25}\b(?:address|pin|location|where (?:it|the car) is)\b|\b(?:address|location|pin)\b[^.!?]{0,25}\b(?:after|once|when)\b|\bdrop (?:you )?the pin\b|\bte (?:paso|mando|env[ií]o) la (?:direcci[oó]n|ubicaci[oó]n)\b/],
  ["reservation", /\bto (?:hold|reserve|save|lock in|secure)\b|\bhold it for you\b|\bpencil you in\b|\bput you (?:down|first)\b|\bholding (?:fee|payment|deposit)\b|\breservation fee\b|\bapart(?:ar|arla|arlo|o)\b|\bcomes? off (?:the )?(?:price|\$?\d[\d,]*)\b[^.!?]{0,20}\bwhen you (?:get|come|arrive|pick)/],
  ["viewing", /\bbefore (?:you |we )?(?:see|view|come|meet|look|check|test)|\bbefore i (?:can |will |could )?(?:show|meet|send (?:you )?the address)|\bantes de verl[ao]\b|\b(?:viewing|showing) fee\b|\bto (?:see|view|schedule|set up) (?:it|the car|a viewing)\b|\b(?:upfront|up front|in advance)\b|\b(?:zelle|cash ?app|venmo|paypal|chime|deposit|money|it)\b[^.!?]{0,15}\bfirst\b|\bonce (?:it|that|the (?:money|payment))? ?(?:clears|is received|goes through|hits|lands)\b/],
];

// A later message that carries on from the ask ("Then I'll send you the address", "Luego te paso la dirección").
const CARRY_ON = /^(?:then|and then|after that|once (?:it|that|you|i)|as soon as|when (?:it|that|i get)|luego|despu[eé]s|y (?:luego|te))\b/;
// The buyer asking about it ("is it safe if I Zelle $75 before I get the address?").
const BUYER_ASKS = /\b(?:should|can|could|if|do|would) (?:i|we)\b|\bis (?:it|that|this) (?:safe|ok|okay|normal|a scam)\b/;

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

function amountIn(s: string): number | null {
  const n = NUM_MONEY.exec(s);
  if (n) {
    const v = Number((n[1] ?? n[2] ?? n[3]).replace(/,/g, ""));
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  const w = WORD_MONEY.exec(s);
  return w ? WORD_AMOUNTS[w[1]] ?? null : null;
}

/** An unnegated ask with money in this sentence (null if there's none). */
function askIn(s: string): boolean {
  if (!MONEY.test(s)) return false;
  for (const m of [...s.matchAll(new RegExp(ASK.source, "g")), ...s.matchAll(IMPLIED)]) {
    if (!DENIED.test(s.slice(Math.max(0, m.index - 40), m.index))) return true;
  }
  return false;
}

export function moneyBeforeViewing(raw: string): MoneyDemand | null {
  const original = sentencesOf(raw.trim());
  const sentences = original.map((s) => normalizeText(s));
  const whole = sentences.join(" ");
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    if (!askIn(s) || (/\?\s*$/.test(original[i]) && BUYER_ASKS.test(s))) continue;
    if (IN_PERSON.test(s) && !TIES.some(([p, re]) => p !== "address" && re.test(s))) continue;
    // What it's tied to can be this sentence or the next one ("I need a hundred bucks to pencil you in. I'll share
    // the pickup address once that clears."), or a later message that carries on from it ("Zelle me $75." … "Then
    // I'll send you the address."), with up to two unrelated lines between. Money handed over in person isn't a
    // request before viewing.
    const next = sentences[i + 1] ?? "";
    let tied = TIES.find(([, re]) => re.test(s)) ?? TIES.find(([, re]) => re.test(`${s} ${next}`));
    let later = tied && !TIES.some(([, re]) => re.test(s)) ? i + 1 : -1;
    for (let j = i + 1; !tied && j < Math.min(sentences.length, i + 4); j++) {
      if (!CARRY_ON.test(sentences[j]) || IN_PERSON.test(sentences[j])) continue;
      tied = TIES.find(([, re]) => re.test(`${s} ${sentences[j]}`));
      if (tied) later = j;
    }
    if (!tied) continue;
    const method = METHOD.exec(s)?.[1] ?? METHOD.exec(whole)?.[1] ?? null;
    const quote = later > i + 1 || (later === i + 1 && CARRY_ON.test(sentences[later])) ? `${original[i]} … ${original[later]}` : original[i];
    return { amount: amountIn(s), method: method ? METHOD_NAME[method.replace(/\s/g, "")] ?? method : null, purpose: tied[0], quote };
  }
  return null;
}

// Someone asking the buyer to send them money ("Zelle me $75", "send me $100", "Mándame $75 por Zelle").
const SEND_ME = /\b(?:send|zelle|venmo|cash ?app|paypal|pay|transfer|wire)\s+(?:me|us)\b|\bm[aá]ndame\b|\benv[ií]ame\b|\bi need (?:you to send )?\$?\d/;
/**
 * A request for money with nothing yet saying what for ("Zelle me $75."): not a Stop on its own, but the next message
 * may finish it ("Then I'll send you the address."), so the follow-up box keeps it pending. Null if there's none.
 */
export function paymentAsk(raw: string): { amount: number | null; method: string | null; quote: string } | null {
  const original = sentencesOf(raw.trim());
  for (const [i, o] of original.entries()) {
    const s = normalizeText(o);
    if (/\?\s*$/.test(o) && BUYER_ASKS.test(s)) continue;
    if (!SEND_ME.test(s) || !askIn(s) || IN_PERSON.test(s)) continue;
    const method = METHOD.exec(s)?.[1] ?? null;
    return { amount: amountIn(s), method: method ? METHOD_NAME[method.replace(/\s/g, "")] ?? method : null, quote: original[i] };
  }
  return null;
}
