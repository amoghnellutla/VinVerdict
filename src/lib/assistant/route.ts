/**
 * "Ask about this car": works out what a message is, with no AI (PLAN.md "assistant").
 * Pure. The order matters:
 *   1. a wholesale auction record (its own labels: MMR, CR grade, consignor…)
 *   2. a history report or check page that VinVerdict can read (Carfax, AutoCheck, NICB, recalls, NMVTIS)
 *   3. another listing for this car (or a different car)
 *   4. facts in a sentence ("sold at auction for 9,100")
 *   5. a question VinVerdict can answer from the page itself
 *   6. small talk: a greeting, thanks, something off-topic, or no words at all
 *   7. anything else is a question about this car: code's direct answer (./direct), or a free AI model
 */

import { HAD_IT } from "./inspected";
import { toEnglish } from "@/lib/dealsheet/spanish";
import { readProof, type ProofSource } from "@/lib/evidence/parse";
import { parseListing, type ParsedListing } from "@/lib/listing/parse";
import { parseAuctionRecord, type AuctionRecord } from "@/lib/listing/auction";
import { parseDealSheet } from "@/lib/dealsheet/parse";
import { checkVin } from "@/lib/vin";
import { moneyBeforeViewing, paymentAsk, type MoneyDemand } from "@/lib/seller-demand";
import { milesReadings } from "@/lib/seller-replies";
import { isChat, sellerSide } from "./chat";
import { termIn } from "./glossary";
import { factsFromSentence, isQuestion, type Fact } from "./facts";
import { offPage, topicOf } from "./topics";
import { fromSpanish, plainAsk } from "./wording";

export type Intent = "overview" | "offer" | "price" | "seller" | "recalls" | "history" | "next" | "auction" | "costs" | "fuel" | "scam" | "who" | "visit" | "problems" | "miles" | "safety" | "ad";

export type Route =
  | { kind: "auction"; record: AuctionRecord; facts: Fact[] }
  | { kind: "proof"; source: ProofSource }
  | { kind: "listing"; listing: ParsedListing }
  | { kind: "other-car"; vin: string }
  /** The VIN for an ad that had none ("the VIN is …"): re-check this ad with it. `problem` when the check digit fails. */
  | { kind: "add-vin"; vin: string; problem: string | null }
  /** Facts to apply; `question` when the message also asks something (answered after applying them). */
  | { kind: "facts"; facts: Fact[]; intent: Intent | null; question: boolean }
  | { kind: "intent"; intent: Intent }
  /** "What does CR grade mean?": a fixed definition (lib/assistant/glossary.ts). */
  | { kind: "term"; key: string }
  /** Several questions in one message ("is the price fair and is it a scam?"): each answered from the page. */
  | { kind: "intents"; intents: Intent[] }
  /** What the seller said or asked for ("he wants a deposit", "she'd take 13,500"): checked like their reply, plus any facts in it. */
  | {
      kind: "said"; facts: Fact[];
      /** Pasted without "the seller said": a request for money before viewing, read as theirs. */ demand?: MoneyDemand;
      /** The miles it gives against the ad's ("the ad says 98,000, but it's actually 198,000"): `ad` is the ad's figure it repeats, if any. */
      miles?: { ad: number | null; said: number[] };
      /** Money asked for with nothing yet saying what for ("Zelle me $75."): cautioned, and kept pending for the next message. */
      payAsk?: { amount: number | null; method: string | null; quote: string };
      /** The message asks about it too ("seller said clean title. should i buy it"): kept as the seller's words, then answered. */
      asks?: { intent: Intent | null };
    }
  /** A pasted or screenshotted conversation with the seller: their side, checked like a reply. */
  | { kind: "chat"; seller: string; facts: Fact[] }
  /** The dealer's numbers: sent to "Check the dealer's numbers". */
  | { kind: "deal-sheet" }
  /** "The ad says no accidents tho": what the seller claims, against the page. Answered, never applied as a fact. */
  | { kind: "dispute" }
  | { kind: "small-talk" }
  /** A pasted link: VinVerdict doesn't open listing links, so ask for the page's text. */
  | { kind: "link"; host: string }
  | { kind: "ai" };

const READABLE: ProofSource[] = ["carfax", "autocheck", "nicb", "nhtsa", "maker", "nmvtis"];

/**
 * Words only a report or check page uses. Listing pages mention "Carfax", "AutoCheck" or a
 * "vehicle history report" too (a free-report badge), so a page counts as a report only with
 * at least two of these (real cases 3, 12, 22, 32 were listing pages that mention a report).
 */
const REPORT_MARKERS = [
  /\bprevious owners?\b/i, /\bservice history records?\b/i, /\bdetailed records available\b/i, /\bdamage severity scale\b/i,
  /\blast owned in\b/i, /\bautocheck score\b/i, /\bhistory at a glance\b/i, /\blast reported odometer\b/i, /\btypes? of owners\b/i,
  /\bvincheck\b/i, /\b(?:theft|salvage|total loss) records?\b/i, /\bnmvtis\b/i, /\brecall (?:status|results)\b/i, /\bremedy\b/i,
  /\bunrepaired recalls?\b/i, /\bowners? - \d\b/i, /\breport run\b/i, /\bno accidents or damage reported to carfax\b/i,
];
const reportMarkers = (t: string) => REPORT_MARKERS.filter((re) => re.test(t)).length;

const URL_ONLY = /^\s*https?:\/\/\S+\s*$/i;
const VIN_ONLY = /^\s*(?:vin:?\s*)?([A-HJ-NPR-Z0-9]{17})\s*$/i;
const VIN_SAID = /\bvin\b(?: number)?(?: is|:|'s|=)?\s*([A-HJ-NPR-Z0-9]{17})\b/i;

/** A pasted listing page, not a report: a price box, payments, "contact dealer", "for sale". */
const LISTING_PAGE = /\blisting price\b|\bcontact (?:the )?dealer\b|\bfor sale\b|\/mo\b|\best\. (?:finance|payment)|\bbuild your offer\b|\bmake offer\b|\bprice alerts?\b/i;

const INTENTS: [Intent, RegExp][] = [
  ["ad", /\b(?:write|draft|create)\b(?: me)?(?: an?| my| the| our)? (?:ad|advert|listing|description|post|for sale post)\b|\bmake (?:me )?(?:an?|my) (?:ad|listing)\b|\bhelp (?:me )?(?:write|with) (?:my |the |an? )?(?:ad|listing|description)\b|\bwhat should (?:my|the) (?:ad|listing) say\b/i],
  ["safety", /\bcrash(?:[- ]test)? (?:ratings?|stars?|tests?|scores?)\b|\bsafety (?:ratings?|stars?|scores?)\b|\bhow safe is (?:it|this|the car)\b|\bis (?:it|this car|this) safe\b(?! to (?:pay|send|wire|buy|sell|meet|drive with))|\bstar rating\b|\bnhtsa (?:ratings?|stars?)\b/i],
  ["who", /\b(?:seller|dealer(?:ship)?)\b[^.?!]{0,20}\b(?:trust(?:worthy)?|honest|shady|sketchy)\b|\btrust (?:this|the) (?:seller|dealer|guy|person)\b/i],
  ["overview", /\bworth buying\b|\bshould i walk away\b|\bwhat'?s the catch\b|\btoo good to be true\b|\bis (?:it|this) a lemon\b/i],
  ["offer", /\bnegotia|\btake less\b|\baccept less\b|\bbest offer\b|\btalk (?:them|him|her|it|the price) down\b|\bhow (?:far|much) (?:down|lower)\b/i],
  ["miles", /\b(?:too (?:many|much|high)|a lot of|high|low|good|ok(?:ay)?|bad|normal|average) (?:miles|mileage)\b|\b(?:miles|mileage) (?:too (?:high|low|much)|a lot|ok(?:ay)?|bad|high|normal|fine|good)\b|\bis [\d,.]+\s?k? ?miles\b|\bhow many miles (?:is|are) (?:too many|normal|ok)\b|\bmiles (?:a|per) year\b/i],
  ["problems", /\b(?:common|known|typical|usual|frequent|biggest) (?:problems?|issues?|faults?|complaints?)\b|\b(?:problems|issues) (?:with|on|for) (?:this|the|these|that) (?:car|model|year|engine)\b|\bwhat (?:usually )?(?:goes wrong|breaks|fails)\b|\breliab(?:le|ility)\b|\bhow long (?:will|does|do|can|would) (?:it|this|they|these|the car|this car) (?:last|go)\b|\bwhat (?:to|should i) (?:watch|look) out for\b|\bcomplaints\b/i],
  ["visit", /\btest[- ]drive\b|\bshow(?:ing)? (?:the|my) car\b|\bmeet(?:ing)? (?:a |the )?buyers?\b|\b(?:going|go|gonna) (?:to )?(?:see|look at|check out) (?:it|the car)\b|\bsee (?:it|the car) (?:tomorrow|today|tonight|this weekend|on \w+day)\b|\bbuying day\b|\bwhat (?:do|should) i (?:bring|take with me)\b|\bwhat (?:to|should i|do i) (?:check|look (?:for|at)|inspect)\b(?! (?:the )?(?:price|history|title|carfax|recalls?|fees?|seller|dealer))|\bin person\b|\bpre-?purchase inspection\b|\binspection (?:list|checklist)\b/i],
  ["scam", /\bscam(?:s|med|mer)?\b|\bfraud\b|\blegit(?:imate)?\b|\bfake\b|\bsafe to (?:pay|send|wire|buy)\b|\bdeposit\b|\bgift cards?\b|\bzelle\b|\bvenmo\b|\bcash ?app\b|\bescrow\b|\bwire (?:the )?money\b|\bsell (?:it |my car )?safely\b|\bsafe(?:ly)? to sell\b|\bget paid safely\b|\boverseas\b|\bdeployed\b|\bship (?:it|the car)\b/i],
  ["who", /\bwho(?:'?s| is)? (?:the |this )?(?:seller|dealer|selling)\b|\b(?:tell me )?about the (?:seller|dealer)\b|\bwho (?:sells|owns) (?:it|this)\b|\b(?:the |this )?(?:seller|dealer) (?:reputable|any good|reliable|trustworthy)\b|\bis (?:it|this) a (?:dealer|private)\b|\bdealer or private\b/i],
  ["auction", /\bauction\b.*(?:\?|\b(?:bad|safe|ok|okay|good|risky|normal)\b)|\bbid(?:ding)?\b|\bhow much (?:should|to) bid\b/i],
  ["costs", /\binsur(?:ance|e)\b|\bout[- ]the[- ]door\b|\bwhat will it cost\b|\btotal cost\b|\b(?:sales )?tax(?:es)?\b|\bregistration\b|\bfees?\b|\bcost (?:me|per|a) (?:year|month)\b|\bcost to own\b/i],
  ["fuel", /\bgas (?:per|a|each|every) (?:month|year|week)\b|\b(?:spend|cost) (?:on|in|for) gas\b|\bgas (?:cost|bill|money)\b|\bmpg\b|\bgas mileage\b|\bfuel (?:economy|cost)\b|\bmiles per gallon\b/i],
  ["offer", /\bwhat (?:should|do|can|would) i offer\b|\bhow much (?:should|to|can|do) i offer\b|\bmake (?:an |a |my )?offer\b|\bnegotiat|\bopening offer\b|\bhow (?:low|much lower) can i go\b|\blowball\b|\bwhat (?:price )?should i pay\b|\bcounter ?offer\b|\b(?:fair|good|reasonable|right|starting|first|low) offer\b|\bcome down\b|\bhaggl|\bbargain|\bknock (?:it |some(?:thing)? )?(?:off|down)\b|\b(?:get|bring|talk) (?:the price|it|them|him|her) (?:down|lower)\b|\blower (?:the|their|his|her) price\b/i],
  ["price", /\bprice\b|\bfair\b|\bworth\b|\boffer\b|\bnegotiat|\bovercharg|\boverpriced\b|\btoo (?:much|expensive|high)\b|\bexpensive\b|\bgood deal\b|\bhow much\b|\bpay\b|\bcheap(?:er)?\b|\bbetter deals?\b|\blist (?:it|my car) (?:at|for)\b|\bsell (?:it|my car) for\b|\bwhat should i ask for (?:it|my car)\b/i],
  ["seller", /\bask (?:the )?(?:seller|dealer)\b|\bwhat (?:should|do|can) i (?:ask|say|tell|write)\b|\bmessage\b|\bquestions? (?:for|to ask)\b|\bwhat will (?:buyers|they|people) ask\b|\bwhat questions\b|\bwrite (?:a |an |the )?(?:text|message|email|reply|note)\b|\b(?:text|email|reply|note) (?:to|for) (?:the )?(?:seller|dealer)\b/i],
  ["recalls", /\brecalls?\b/i],
  ["history", /\bstolen\b|\btheft\b|\bflood(?:ed)?\b|\btotal(?:l?ed| loss)\b|\bwrit(?:e|ten)[- ]?off\b|\blemon\b|\bcarfax\b|\bautocheck\b|\baccidents?\b|\bhistory\b|\bowners?\b|\btitle\b/i],
  ["next", /\bwhat(?:'?s| is)? (?:now|next)\b|\bnext steps?\b|\bwhat (?:should|do) i do\b|\bwhere (?:do i |should i )?start\b|\bwhat else\b/i],
  ["overview", /\b(?:thinking|think) (?:of|about) buying\b|\bshould i (?:buy|get) (?:it|this|that|the car|this car)\b|\bshould i buy\s*\??$|\bwould you buy\b|\bis (?:it|this) (?:a )?(?:good|safe|ok|worth)\b|\bbuy (?:it|this)\b|\binterested in\b|\bwhat do you think\b|\bverdict\b|\bany (?:red flags|problems|issues)\b/i],
];

/** Words that make a message about the car (anything else short and unasked is small talk). */
const CAR_WORDS = /\b(car|vehicle|camry|corolla|accord|civic|model|price|miles?|mileage|mpg|gas|fuel|dealer|seller|title|accident|engine|vin|auction|bid|buy|offer|carfax|autocheck|recall|warranty|inspect|inspection|check|owner|history|deal|tires?|brakes?|transmission|timing|belt|chain|oil|maintenance|repair|reliable|reliability|fee|tax|insurance|loan|finance|cost|grade|cr|mmr|consignor|rust|flood|salvage|rebuilt|lien|problems?|issues?|break|breaks|repairs?|safe|safety|scam|fraud|legit|fake|deposit|drive|warranty)\b|\blast(?:s|ing)?\b(?=\s*(?:\?|$|long|another|\d|more|over|until|for))/i;

/** "The ad says…", "listing claims…": the seller's own words, repeated back. */
const AD_SAYS = /\b(?:ad|ads|advert|listing|post(?:ing)?|website|web ?page)\b(?:'s| it)?\s+(?:\w+\s+)?(?:says|said|saying|claims?|claimed|states?|stated|shows?|lists?|listed|mentions?)\b/i;
/** A message that opens by asking ("is 9500 ok", "whats 9,500 like"). */
const ASKED_FIRST = /^\s*(?:(?:so|ok|okay|and|but|well|hey|hi)\W+)*(?:is|are|was|were|am|do|does|did|can|could|would|should|will|what|whats|what's|how|hows|how's|why|who|where|when|which|any)\b/i;
/** A question tacked on without a question mark ("they won't go under 9,995 still worth it"). */
const ASKS_TOO = /\b(?:still worth|worth it|should i|now what|what now|what (?:do|should) i|is (?:it|that|this) (?:ok|okay|normal|good|fair|a good|worth))\b/i;
const OFF_TOPIC = /\b(?:weather|jokes?|(?:the|last|a) game|football|basketball|baseball|soccer|movies?|songs?|music|recipes?|poem|story|president|election|lottery|homework|horoscope|bitcoin|crypto)\b/i;
/** At least one everyday word, so "asdf qwe zzz" isn't sent anywhere. */
const REAL_WORDS = /\b(?:the|a|an|is|are|was|it|its|this|that|they|them|he|she|you|u|i|me|my|to|of|for|on|in|at|with|and|or|if|not|no|yes|do|does|did|can|will|would|should|could|have|has|had|what|whats|how|why|who|when|where|which|any|all|there|tell|just|get|go|need|want|think|good|bad|ok|much|many|new|old|one|buy|car)\b/i;

export function intentOf(text: string): Intent | null {
  const hit = INTENTS.find(([, re]) => re.test(text))?.[0] ?? null;
  // "Is 126k miles too much?" is about the miles, not the price.
  if (hit === "price" && /\bmiles?\b|\bmileage\b/i.test(text) && !/\$|\bprice\b|\bpay\b|\bworth\b|\bdeal\b/i.test(text)) return null;
  return hit;
}

/** The questions in one message ("what should I offer and is it a scam?" is two). */
export function questionsIn(text: string): string[] {
  // "Who fixes the recalls and do i pay": the end of the same question.
  const tail = /^(?:and )?(?:do|will|would) i (?:have to )?pay(?: for (?:it|that|them))?\??$/i;
  const parts = (text.match(/[^?;]+\??/g) ?? []).flatMap((x) => x.split(/(?:,\s*(?:and\s+|also\s+|plus\s+)?|\s+(?:and|also|plus)\s+)(?=(?:is|are|was|what|what's|whats|how|who|why|should|any|can|do|does|did|will|would|has)\b\s+\w)/i)).map((x) => x.trim()).filter((x) => x.replace(/\W/g, "").length > 2).filter((x, i) => i === 0 || !tail.test(x));
  // Split only when every part asks something itself ("if i offer 9k, will they take it" is one question).
  const asks = (x: string) => /\?$/.test(x) || ASKED_FIRST.test(x.split(/[.!,]\s+/).pop()!);
  return parts.length > 1 && !parts.every(asks) ? [text.trim().replace(/\?+$/, "")] : parts.map((x) => x.replace(/\?+$/, "").trim()).slice(0, 3);
}

/** What each of them is about, in order ("what should I offer and is it a scam?" → offer, scam). */
export function intentsOf(text: string): Intent[] {
  const out: Intent[] = [];
  for (const part of questionsIn(text)) {
    const i = intentOf(part);
    if (i && !out.includes(i)) out.push(i);
  }
  return out.slice(0, 3);
}

/** "He said…", "the seller asked…", "seller is overseas": a report of what the seller said or did. */
const WHO = String.raw`\b(?:he|she|they|seller|buyer|dealer(?:ship)?|owner|guy|lady|salesman|salesperson|sales rep)\b[^.?!]{0,24}?`;
const SAID_STRONG = new RegExp(String.raw`${WHO}\b(?:said|says|told me|tells me|texted|messaged|emailed|asked|asks|insists?|refuses?|refused|won'?t|will not|can'?t|cannot|needs? me|requires?|offered|agreed)\b|\b(?:seller|dealer|owner)\s+(?:(?:is|was)\s+(?!asking|selling|listing|offering|charging|a dealer|private)|lives|works)`, "i");
/** What a seller claimed, in words ("seller said clean title", "dealer says no accidents"). */
const SAID_SO = new RegExp(String.raw`${WHO}\b(?:said|says|saying|told|tells|texted|messaged|emailed|claims?|claimed|swears?|swore|promis\w+|insists?)\b`, "i");
/** "He said it was never wrecked, can i believe him": the question after what they said. */
const THEN_ASKS = /\b(?:can|should|do) i\b|\bis (?:that|this)\b|\bwould (?:you|u)\b/i;
/** "So the title is clean right", "no accidents, correct?": a question, whatever its shape. */
const CHECKING = /[\s,](?:right|correct|true|yeah|isn'?t it|doesn'?t it)\s*\?*\s*$|,\s*(?:no|yes|ok|okay)\s*\?+\s*$/i;
/** Good news about the title or the history: only a record proves it, so asking about it never records it. */
const goodNews = (f: Fact) => (f.kind === "title" && f.value === "clean") || (f.kind === "accident" && f.value === "none") || f.kind === "owners" || (f.kind === "inspection" && f.value === "passed");
/** "they want…", "he'd…": a seller's request, but a plain price ("they want 14,500") stays a fact. */
const SAID_WEAK = new RegExp(String.raw`${WHO}\b(?:wants?|is asking|would|will|'d|'ll)\b`, "i");

/**
 * A dealer's paper, not a listing page: at least four lines with amounts, a total, and the tax or government
 * fees itemized with amounts (listing pages say "Taxes & fees" without numbers), plus deal-paper words.
 */
export function isDealSheet(text: string): boolean {
  if (!/buyer'?s order|out[- ]the[- ]door|doc(?:ument\w*)? fee|total (?:cash )?price|amount financed|retail installment|purchase agreement|worksheet|balance due|lease agreement|capitali[sz]ed cost|residual value|money factor/i.test(toEnglish(text))) return false;
  const sheet = parseDealSheet(text);
  const lines = sheet.lines.filter((l) => !l.declined);
  const has = (k: string) => lines.some((l) => l.kind === k);
  // A listing page has a price box and a payment calculator ("Total Price", "amount financed") among hundreds of
  // other lines; a dealer's paper is mostly money lines (or one sentence of them, a texted quote).
  const textLines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  const mostlyMoney = lines.length / Math.max(1, textLines) >= 0.2;
  // A lease worksheet or a payment-options worksheet has a price but often no total or tax; a lease disclosure has
  // its cap cost, residual and rent charge instead of a price.
  const leaseLines = lines.filter((l) => l.kind === "leaseTerm").length;
  if ((sheet.lease || sheet.paymentOptions) && (has("price") || leaseLines >= 3) && lines.length >= 2 && mostlyMoney) return true;
  return lines.length >= 4 && mostlyMoney && (has("total") || has("balanceDue") || has("amountFinanced")) && (has("tax") || has("stateFee"));
}

/** How many of a listing's key facts a paste has. A price or miles the ad states twice ("not sure") still counts. */
function listingSignals(l: ParsedListing): number {
  const has = (f: "price" | "miles") => l[f] != null || !!l.unsure?.some((u) => u.field === f);
  return [l.vin, has("price"), has("miles"), l.year && l.model].filter(Boolean).length;
}

/**
 * `pending`: an earlier message that asked for money with nothing saying what for ("Zelle me $75."). A message that
 * finishes it ("Then I'll send you the address.") gets the same Stop as the two sent together.
 */
export function routeMessage(raw: string, carVin: string | null, opts: { pending?: string | null } = {}): Route {
  const text = raw.trim();
  if (!text) return { kind: "small-talk" };

  const record = parseAuctionRecord(text);
  if (record) {
    if (record.vin && carVin && record.vin !== carVin) return { kind: "other-car", vin: record.vin };
    return { kind: "auction", record, facts: factsFromSentence(text).filter((f) => f.kind === "auctionSold") };
  }

  // A VIN on its own or in a short sentence ("the VIN is …"): this car's, the missing one, or another car.
  const vinOnly = (VIN_ONLY.exec(text) ?? (text.length <= 90 ? VIN_SAID.exec(text) : null))?.[1]?.toUpperCase();
  if (vinOnly) {
    if (vinOnly === carVin) return { kind: "small-talk" };
    if (!carVin) {
      const c = checkVin(vinOnly);
      return { kind: "add-vin", vin: vinOnly, problem: c.ok ? null : c.message };
    }
    return { kind: "other-car", vin: vinOnly };
  }
  // A link on its own: VinVerdict doesn't open listing links (and a VIN in it may be another car).
  if (URL_ONLY.test(text)) {
    const inUrl = parseListing(text).vin;
    if (inUrl && carVin && inUrl !== carVin) return { kind: "other-car", vin: inUrl };
    let host = "that site";
    try {
      host = new URL(text.trim()).hostname.replace(/^www\./, "");
    } catch {
      // keep "that site"
    }
    return { kind: "link", host };
  }

  const long = text.length >= 120;
  const read = long ? readProof(text) : null;
  const readable = !!read && READABLE.includes(read.source) && (read.findings.length > 0 || read.vins.length > 0);
  const proof = (): Route => (carVin && read!.vins.length && !read!.vins.includes(carVin) ? { kind: "other-car", vin: read!.vins[0] } : { kind: "proof", source: read!.source });
  // A page with report-only wording is a report, whatever else it mentions.
  if (readable && reportMarkers(text) >= 2) return proof();

  // A conversation with the seller (before the listing check: a chat mentions the price and the car too).
  const pre = text.length >= 80 ? parseListing(text) : null;
  const preSignals = pre ? listingSignals(pre) : 0;
  if (isChat(text, preSignals)) {
    const seller = sellerSide(text);
    // The seller's own claims and prices; a ZIP or "dealer/private" in a chat isn't reliable.
    return { kind: "chat", seller, facts: factsFromSentence(seller).filter((f) => f.kind !== "zip" && f.kind !== "seller" && f.kind !== "inspection") };
  }

  // The dealer's numbers (a buyer's order or out-the-door quote): checked line by line in "Check the dealer's numbers".
  if (text.length >= 80 && isDealSheet(text)) return { kind: "deal-sheet" };

  if (text.length >= 80) {
    const listing = parseListing(text);
    const signals = listingSignals(listing);
    // A short paste needs more to count as a listing ("2018 Camry $14,995 126,360 mi VIN …").
    if (signals >= (text.length >= 150 ? 2 : 3)) {
      if (listing.vin && carVin && listing.vin !== carVin) return { kind: "other-car", vin: listing.vin };
      return { kind: "listing", listing };
    }
  }
  // A short report summary pasted on its own ("CARFAX: no accidents reported, 1 owner").
  if (readable && !LISTING_PAGE.test(text)) return proof();

  const question = (isQuestion(text) && !HAD_IT.test(text)) || (text.length <= 300 && CHECKING.test(text));
  // Money asked for before viewing, pasted as the seller wrote it ("Send $150 via Zelle to hold it before you see
  // it"): read as the seller's words straight away, so it gets the same Stop as "the seller said …" (the buyer can say
  // it was their own words). A buyer asking about it ("is sending $150 by Zelle safe?") stays a question; a seller
  // asking ("can you Venmo me $100 first?") doesn't. Its amounts are a deposit, never the car's price.
  const askedOfBuyer = /\b(?:can|could|would|will) you\b/i.test(text) && !/\b(?:do|would|should) (?:you think|i)\b|\bis (?:it|that|this) (?:safe|ok|okay|normal|a scam)\b/i.test(text);
  const demand = text.length <= 600 && (!question || askedOfBuyer) ? moneyBeforeViewing(text) : null;
  if (demand && !SAID_STRONG.test(text)) return { kind: "said", facts: [], demand };
  if (!demand && !question && opts.pending && text.length <= 600 && !moneyBeforeViewing(opts.pending)) {
    const joined = moneyBeforeViewing(`${opts.pending}\n${text}`);
    if (joined) return { kind: "said", facts: [], demand: joined };
  }
  // Money asked for on its own, in the seller's voice ("Zelle me $75."): never reassured, read as theirs (the buyer can
  // say it was their own words), and kept pending in case the next message says what it's for.
  const pay = !question && text.length <= 300 && !SAID_STRONG.test(text) ? paymentAsk(text) : null;
  if (pay) return { kind: "said", facts: [], payAsk: pay };

  // A plain question in Spanish is the same question in English.
  const english = fromSpanish(text);
  if (english) {
    const i = intentOf(english);
    return i ? { kind: "intent", intent: i } : { kind: "ai" };
  }

  const term = text.length <= 80 ? termIn(text) : null;
  if (term) return { kind: "term", key: term.key };

  const intent = intentOf(plainAsk(text));
  // Facts come only from what's stated: "is 9500 ok" and "should I pay 9,500" state nothing.
  const stated = ASKED_FIRST.test(text) && !/[,.;!]\s+\S/.test(text) ? [] : factsFromSentence(text);
  const asksToo = question || ASKS_TOO.test(text) || (SAID_SO.test(text) && THEN_ASKS.test(text));
  const moneyWanted = text.length <= 600 && topicOf(text) === "deposit";
  // "Dealer wants 500 to pull it off the lot": the 500 isn't the car's price.
  const facts = stated.filter((f) => !(asksToo && goodNews(f)) && !(moneyWanted && f.kind === "price" && f.value < 5_000));
  // The ad's mileage against a different one in the same message ("The ad says 98,000 miles, but the actual mileage
  // is 198,000"): a claim about the car to check, not the buyer's own reading, so it's held like the seller's words
  // instead of replacing the ad's figure. Two different readings of this car now are a dispute too.
  if (!question && text.length <= 600) {
    const r = milesReadings(text);
    const ad = r.find((x) => x.role === "advertised")?.value ?? null;
    const now = [...new Set(r.filter((x) => x.role === "current").map((x) => x.value))];
    const off = (n: number) => ad != null && Math.abs(n - ad) > Math.max(3_000, ad * 0.1);
    if (now.some(off) || now.length > 1) return { kind: "said", facts, miles: { ad, said: now } };
  }
  // What the ad says is the seller's claim, already on the page: weighed against the records, never applied again.
  if (text.length <= 300 && AD_SAYS.test(text)) return { kind: "dispute" };
  if (!asksToo && text.length <= 600 && (SAID_STRONG.test(text) || (!facts.length && SAID_WEAK.test(text)))) {
    // Money they want before he's seen it ("they want a holding fee"): their words, and the warning comes with it.
    const wantsMoney = moneyWanted && !/\b(?:no|not|never|doesn'?t|don'?t|didn'?t|isn'?t)\s+(?:\w+\s+){0,3}?(?:wants?|needs?|asks?|asked|asking|require\w*|deposits?|money|fees?|payments?)\b/i.test(text);
    // Their inspection, or a title that isn't there: their words too, answered with what they're worth.
    const claim = topicOf(text) === "their-inspection" || topicOf(text) === "no-title";
    return { kind: "said", facts, ...(wantsMoney || claim ? { asks: { intent: null } } : {}) };
  }
  // What the seller claimed, and a question about it: their words are kept as theirs, and the question is answered.
  if (asksToo && !facts.length && text.length <= 600 && SAID_SO.test(text)) return { kind: "said", facts: [], asks: { intent } };
  if (facts.length) return { kind: "facts", facts, intent: asksToo ? intent : null, question: asksToo };
  // "Should I get an extended warranty", "pay cash or finance": no section of the page answers these.
  if (offPage(text) && questionsIn(text).length < 2) return { kind: "ai" };
  if (intent) {
    const all = intentsOf(text);
    return all.length > 1 ? { kind: "intents", intents: all } : { kind: "intent", intent };
  }

  const words = text.split(/\s+/).filter(Boolean).length;
  const topic = topicOf(text);
  const greeting = /^(hi|hello|hey|yo|thanks|thank you|thx|ty|ok|okay|cool|nice|great|lol|test|testing|help)\b/i.test(text) || /\b(?:i |we )?(?:bought|purchased) (?:it|the car)\b/i.test(text);
  if (!/[a-z]/i.test(text)) return { kind: "small-talk" };
  if (topic) return { kind: "ai" };
  if (greeting && !question) return { kind: "small-talk" };
  // On a car's page a question is about the car, however it's put ("just tell me", "how many keys"). Off-topic, even as
  // a question ("what's the weather tomorrow?"), never spends an AI action, and neither does a line with no real words.
  if (CAR_WORDS.test(text) && words >= 2) return { kind: "ai" };
  if (OFF_TOPIC.test(text) || words < 2 || !REAL_WORDS.test(text)) return { kind: "small-talk" };
  return { kind: "ai" };
}

/**
 * A screenshot's text: how a route should be trusted. A typed question can go to a page answer
 * or the AI, but OCR text that only *looks* like one shouldn't (it would answer a garbled
 * "question" or spend an AI action). "unreadable": too little text to work with.
 */
export function screenshotFit(route: Route, text: string): "ok" | "unclear" | "unreadable" {
  const words = text.match(/[a-z]{3,}/gi)?.length ?? 0;
  if (words < 6) return "unreadable";
  return ["ai", "small-talk", "intent", "intents", "term", "link", "dispute"].includes(route.kind) ? "unclear" : "ok";
}
