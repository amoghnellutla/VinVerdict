/**
 * How a question is worded, before anyone decides what it's about: common typos, simple Spanish, which way a yes would
 * point ("is 15k too much" and "is 15k ok" want opposite ones), and whose price an amount is. Pure, no AI.
 */

const TYPOS: [RegExp, string][] = [
  [/\bdep\w{0,3}s\w{0,3}it(s)?\b/gi, "deposit$1"], [/\bsh(?:o|u|ou)l?d\b(?= (?:i|we)\b)/gi, "should"], [/\b(should i(?: \w+)?) by (it|this|the)\b/gi, "$1 buy $2"],
  [/\bbat{1,2}e?r{1,2}[iy]e?s?\b/gi, "battery"], [/\bwarr?[ae]nt(?:y|ee|ie)\b/gi, "warranty"], [/\bmil[ea]?age\b/gi, "mileage"], [/\bac{1,2}[iae]d[aei]nt(s)?\b/gi, "accident$1"],
  [/\btit(?:tle|el)\b/gi, "title"], [/\binsp[ea]c?tion\b/gi, "inspection"], [/\bcar ?fa(?:x|cts|xs)\b/gi, "carfax"], [/\bmecanic\b/gi, "mechanic"], [/\bsalvag(?:e|ed)?\b/gi, "salvage"], [/\bre-?buil[td]\b/gi, "rebuilt"],
  [/\bdis\b(?= (?:car|one|thing|whip))/gi, "this"], [/\bwhip\b/gi, "car"], [/\b2 (?=(?:much|high|many|good|expensive)\b)/gi, "too "],
];

const SPANISH = /\b(?:quanto|garant[ií]a|viaje|es (?:un|una|el|la|bueno|buena|seguro|caro)|est[aá]|esta (?:buen|car|limpi|bien)\w*|tiene|cu[aá]nto|cuanta|qu[eé]|debo|puedo|deber[ií]a|vale la pena|carro|coche|precio|t[ií]tulo|comprar(?:lo|la)?|hay|bater[ií]a|millas|mec[aá]nico|estafa|dep[oó]sito|choque|due[ñn]os)\b/i;
/** The English question each one is; the first that matches. Only plain, common ones: anything else goes to the AI as typed. */
const FROM_SPANISH: [RegExp, string][] = [
  [/\bgarant[ií]a\b/i, "is there any warranty left"], [/\bviaje\b/i, "is it worth the drive"],
  [/\bdep[oó]sito\b|\bapartar\b|\banticipo\b|\badelanto\b|\bse[ñn]a\b|\bzelle\b/i, "should i send a deposit"],
  [/\b(?:cu|qu)[aá]nto\b[^?]*\b(?:ofre[czs]\w*|oferta)\b/i, "how much should i offer"],
  [/\b(?:salvage|reconstruido|rebuilt)\b/i, "is it a salvage or rebuilt title"],
  [/\bt[ií]tulo\b/i, "is the title clean"],
  [/\baccidentes?\b|\bchoques?\b|\bchocad[oa]\b|\bchoc[oó]\b/i, "has it been in an accident"],
  [/\bestafa\b|\bfraude\b/i, "is this a scam"],
  [/\bmec[aá]nico\b|\binspecci[oó]n\b|\brevisar(?:lo|la)?\b/i, "do i need an inspection"],
  [/\bbater[ií]a\b/i, "is the battery ok"],
  [/\bmill?as\b|\bmillaje\b|\bkilometraje\b/i, "is that too many miles"],
  [/\bcar[oa]\b/i, "is it overpriced"],
  [/\bcu[aá]nto\b[^?]*\b(?:total|todo)\b/i, "what is the total out the door"],
  [/\bproblemas?\b|\bfallas?\b/i, "what are the common problems"],
  [/\bsegur[oa]\b(?! de (?:auto|carro))/i, "is it safe"],
  [/\bprecio\b|\bprice\b|\btrato\b/i, "is the price fair"],
  [/\bbuen[oa]?\b|\bvale la pena\b|\bcompr\w+\b|\brecomiend\w*\b/i, "should i buy it"],
];
const ASKS_ES = /\?|^\s*[¿]?(?:es|est[aá]|tiene|cu[aá]nt[oa]s?|quanto|qu[eé]|debo|puedo|deber[ií]a|vale|hay|is|necesito|me piden|quieren)\b/i;

/** The English question a simple Spanish one asks, or null. */
export function fromSpanish(q: string): string | null {
  // Without a question mark, a figure means it states something ("tiene 120000 millas").
  if (q.length > 140 || !SPANISH.test(q) || !ASKS_ES.test(q) || (!/\?/.test(q) && /\d{3}/.test(q))) return null;
  return FROM_SPANISH.find(([re]) => re.test(q))?.[1] ?? null;
}

/** The question with its typos fixed, in English. */
export const plainAsk = (q: string): string => fromSpanish(q) ?? TYPOS.reduce((t, [re, to]) => t.replace(re, to), q);

const NEGATED = /\b(?:isn'?t|aint|ain'?t|not|never|wasn'?t|aren'?t|shouldn'?t|wouldn'?t|nothing)\b/i;
const BAD = /\btoo (?:much|high|expensive|many|pricey|steep)\b|\bover ?priced\b|\bpricey\b|\bsteep\b|\boverpay\w*|\brip ?-?off\b|\bbad (?:deal|buy|car|price|idea|one|choice)\b|\bmistake\b|\bavoid\b|\bcrazy\b|\btrash\b|\bjunk\b|\blemon\b|\bregret\b|\bmoney pit\b|\btoo low\b|\bwalk away\b|\bskip\b|\bpass on\b/i;
/** Which way a "yes" would point: "good" (is it ok), "bad" (is it too much), or null when it can't be told: then no yes or no is given. */
export const leaning = (q: string): "good" | "bad" | null => (NEGATED.test(q) ? null : BAD.test(q) ? "bad" : /\b(?:or|unless)\b/i.test(q) && !/\byes or no\b/i.test(q) ? null : "good");

/** The amount named is another car's ("my friend got one for 9k", "a 2015 camry for 9k"). */
export const othersPrice = (q: string): boolean =>
  /\b(?:friend|brother|sister|cousin|neighbou?r|co-?worker|buddy|dad|mom|uncle)\b[^.?!]{0,30}\b(?:got|bought|paid|found|has|sold)\b|\b(?:got|bought|saw|seen|found|there'?s|theres) (?:one|another|a similar|the same)\b|\banother (?:one|car)\b|\b(?:others?|similar (?:ones?|cars)|they (?:usually|normally)) (?:go|going|sell|selling|are)\b|\b(?:an?|the|that) (?:\w+ )?(?:19|20)\d\d (?!one\b)\w+[^.?!]{0,20}\bfor\b/i.test(q);
/** The amount is what they'd now take or have come down to: never answered with a higher one to offer. */
export const theirPrice = (q: string): boolean => /\b(?:drops?|dropped|lowers?|lowered|came down|come down|comes? down|went down|cuts?|reduced?|knock\w*|(?:they|he|she|dealer|seller)(?:'?d|'?ll| would| will)? (?:take|accept|do))\b/i.test(q);

// Money that moves, by rule and not by phrase: somebody sends, gives or wants money, and it isn't plainly the car's price.
const APP = /\b(?:chime|zelle|venmo|cash ?app|pay ?pal|apple ?(?:pay|cash)|google ?pay|gift ?cards?|western union|moneygram|money ?orders?|bitcoin|crypto|e-?transfer|prepay\w*|pre-?paid|earnest|good[- ]faith|wire (?:it|him|her|them|me|the|over|some))\b/i;
const SENDS = /\b(?:send|sends|sending|sent|mail|mails|mailed|mailing|wire|wires|wired|wiring|transfer|transfers|transferring|transferred|drop off|overnight)\b/i;
const GIVES = /\b(?:pay|pays|paying|paid|give|gives|giving|put|puts|putting|leave|wants?|wanted|wanting|needs?|needed|asks?|asked|asking (?:me|us|for)|requires?|requiring|requested|requests?|collects?|without|cover|covering|charg(?:e|es|ing))\b/i;
/** A small bare figure: money, not miles, a year, a discount or a part of the car. */
const FIGURE = /(?<![\d.,])\$?\s?(\d{2,3}|\d{1,3},\d{3}|\d{4,6})\b(?!\s*(?:k?\s*(?:mi|miles)\b|mph|%|hp|v\b|volts?|octane|gas|psi|hrs?|hours?|days?|weeks?|months?|years?|yrs?|pics?|pictures?|photos?|questions?|(?:bucks |dollars )?(?:off|less|more than|under|over|below|above)\b))/gi;
const CASH = /\b(?:money|cash|bucks|dollars|deposits?|payments?|fees?|half|earnest|funds|(?:full|whole|entire) amount|balance|the rest)\b|\b\d{1,2} ?(?:%|percent)(?= (?:now|today|down|first|up ?front|before|in advance))|\b(?:a|the|by|cashier'?s?|certified|personal|bank) che(?:ck|que)\b(?![- ]?(?:up|list|engine))|\b(?:refundable|a|the) hold\b|\bdown ?payment\b|\bsomething down\b/i;
const EARLY = /\bbefore\b|\bfirst\b|\b(?:right )?now\b|\btoday\b|\btonight\b|\bup ?front\b|\bin advance\b|\bahead of time\b|\bhold\b|\breserve\b|\b(?:it'?s|its|is) (?:mine|yours)\b|\bwhen i (?:pick|get|come)\b|\bon pick ?up\b|\brefundable\b/i;
/** Plainly the car's own price, the total, a loan, a bill for something else, or a fee printed in the ad. */
const PRICE_TALK = /\bout[- ]the[- ]door\b|\botd\b|\bfinanc\w*|\bloans?\b|\bmonthly\b|\b(?:a|per|each|every) month\b|\/mo\b|\binterest\b|\bapr\b|\btax(?:es)?\b|\binsur\w+|\bregistration\b|\btitle transfer\b|\b(?:doc\w*|dealer|processing|the|this|that|those|\$?\d+) (?:doc\w* |dealer |\$?\d+ )?fees?\b|\bmoney back\b|\brepairs?\b|\bfix\w*|\bmaint\w+|\brecalls?\b|\binspect\w*|\bmechanic\b|\bcarfax\b|\bautocheck\b|\btires?\b|\bgas\b|\bhow much money\b|\bhow much (?:should|do|would|can|will|did|does)\b|\bwhat (?:should|do|would|will) i pay\b|\btake less\b|\bdiscount\b|\bfor (?:it|this|this car|this one|the car)\s*\??\s*$/i;
const PRICED_PAY = /\bpay(?:ing)? (?:in |by |with )?(?:a |an )?(?:cashier'?s?|certified|personal|bank) che(?:ck|que)s?\b/i;
export const ESCROW = /\bescrow\w*/i;
/** "He'll ship it if I pay by wire", "they deliver after I wire": the car follows the money. */
const SHIPS_AFTER = /\b(?:ship|deliver|drop it off|bring it|send it|release)\w*\b[^.?!]{0,40}\b(?:pay|paid|payment|wire|wired|money)\b|\b(?:pay|paid|payment|wire|wired|money)\b[^.?!]{0,40}\b(?:(?:they|he|she|seller|dealer|owner|then|and|before)\b[^.?!]{0,12}\b(?:ship|deliver)\w*)|\b(?:by|via|after i|if i|once i|to|i) wire\b/i;
/** Card details for a visit, a hold or because they ask. */
const CARD = /\b(?:asks?|asked|asking|wants?|needs?|requires?|give|send|leave|put|enter|provide)\b[^.?!]{0,30}\b(?:(?:credit|debit|bank) ?(?:card|account)|card (?:number|info\w*|details)|routing number|bank (?:info\w*|details|login)|ssn|social security)\b|\b(?:credit|debit) ?card\b[^.?!]{0,30}\b(?:schedule|visit|view\w*|appointment|book|see it|test drive|reserve|hold)\b/i;
/** Whether money would leave the buyer before the car is in front of him, or somebody wants it to. An extra caution is cheap; a missed one isn't. */
export function moneyMoves(q: string): boolean {
  if (APP.test(q) || ESCROW.test(q) || SHIPS_AFTER.test(q) || CARD.test(q)) return true;
  const figures = [...q.matchAll(FIGURE)].map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => n >= 40 && !(n >= 1980 && n <= 2035));
  // "2k now, rest later": thousands count too, but only beside a word for when.
  for (const m of q.matchAll(/(?<![\d.,])\$?(\d(?:\.\d)?) ?k\b(?! ?mi)/gi)) figures.push(Number(m[1]) * 1_000);
  const early = EARLY.test(q);
  const cash = CASH.test(q);
  if (SENDS.test(q) && (cash || figures.length > 0) && !(PRICE_TALK.test(q) && !early)) return true;
  if (PRICED_PAY.test(q) && !early) return false;
  if (!GIVES.test(q) || (PRICE_TALK.test(q) && !early)) return false;
  // "What if they want 9,500": a figure the size of a car's price is the price, unless it's to hold it or comes first.
  if (cash || figures.some((n) => n < (early ? 5_000 : 1_000))) return true;
  return early && /\b(?:pay|pays|paying|paid|cover|covering)\b/i.test(q) && !/\b(?:pay(?:ing)?|paid) (?:less|more|extra|full price|attention)\b|\bbefore (?:it|the price) |\bworth\b|\b(?:how much|what) (?:should|do|would|will)\b/i.test(q);
}
