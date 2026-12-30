/**
 * Scam and safety rules (PLAN.md §6, feature I). Pure: give it the parsed
 * listing, the raw text, and optionally the VIN decode, value % and seller
 * checklist answers. It returns every rule that fired, each with a reason.
 *
 *   hide   → don't buy (the app hides it from results)
 *   flag   → be careful; ask about it
 *   info   → missing information to check
 *
 * Not implemented here because they need saved data (Phase 8):
 * "same phone on several listings" and "same VIN at different prices".
 */

import type { DecodedVin } from "@/lib/nhtsa/parse";
import { modelNamed, reviewsSayBranded, thisCarPart, withoutSellerReviews, type ParsedListing } from "@/lib/listing/parse";
import { hasUnnegated, normalizeText } from "@/lib/listing/text";
import { sameFamily } from "@/lib/profile/spec";
import { checkVin } from "@/lib/vin";
import { ageText, milesPerYear } from "@/lib/car-age";
import { financeExample } from "@/lib/listing/finance";

export type RuleAction = "hide" | "flag" | "info";

export type RuleHit = {
  id: string;
  action: RuleAction;
  title: string;
  reason: string;
};

/** Seller question checklist (feature G). null/undefined = not asked yet. */
export type SellerChecklist = {
  titleInSellerName?: boolean | null;
  lienOnTitle?: boolean | null;
  anyAccidents?: boolean | null;
  allowsInspection?: boolean | null;
  meetsInPersonLocally?: boolean | null;
};

export type ScamInput = {
  text: string;
  listing: ParsedListing;
  decoded?: DecodedVin | null;
  /** (expected − asking) ÷ expected, from Phase 4 comps. 0.3 = 30% below market. */
  valuePct?: number | null;
  /**
   * Where `valuePct` comes from when it isn't the market ("the KBB value you quoted"): a number the buyer typed is a
   * reference, not a check of cars for sale, so it's named and never turns a low price into a scam stop by itself.
   */
  valueBasis?: string | null;
  checklist?: SellerChecklist;
  now?: Date;
};

export type Verdict = "hide" | "verify" | "caution" | "clear";

export type ScamResult = {
  verdict: Verdict;
  /** 0 (no warning signs) – 100 (walk away). */
  risk: number;
  hits: RuleHit[];
};

const TOO_GOOD_PCT = 0.3;
const HIGH_MILES_PER_YEAR = 20_000;
const FAR_AWAY_MILES = 300;

/** Two make or model names for the same thing ("Camry" and "Camry Hybrid", "Mercedes-Benz" and "mercedes benz"). */
export const sameName = (a: string, b: string) => {
  const x = a.toLowerCase().replace(/[^a-z0-9]/g, "");
  const y = b.toLowerCase().replace(/[^a-z0-9]/g, "");
  return x === y || x.includes(y) || y.includes(x);
};

/** The sentences of a text (split after . ! ? and at line breaks). */
const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/);
/** The seller invites the buyer to see or inspect the car in person. */
const CAN_SEE =
  /come (and |by )?see|see it (in person|first|any)|test drive|bring (a |your )?mechanic|(after|once) you('ve| have)? (seen|inspected|test)|welcome to come|for a viewing|come by/;

// Characters that show nothing (zero-width spaces, joiners, the combining grapheme joiner): inside an email they're
// there to break the site's filters.
const INVISIBLE = /[­͏᠎​-‏⁠-⁤﻿]/;
// An email address written with symbols: "name@gmail.com", "name🖂GmaiI• co͏m". ("(at)" and "[dot]" are left out:
// honest sellers write them against spam bots.)
const ANY_EMAIL = /([a-z0-9._+-]{3,})\s*(@|＠|🖂|✉️?|📧|📩)\s*(g\s?m\s?a\s?[il1|]\s?[il1|]|y\s?a\s?h\s?o\s?o|outlook|hotmail|icloud|aol|proton(?:mail)?)\s*(\.|•|·|,)?\s*(c\s?o\s?m|net)\b/i;
const PROVIDERS = /^(?:gmail|yahoo|outlook|hotmail|icloud|aol|proton(?:mail)?)$/;

/**
 * An email in the ad written so the site's filters can't see it: hidden characters in it, an envelope for the @, a
 * misspelt provider ("GmaiI" with a capital I), a bullet for the dot. Honest sellers don't do these; scam ads do, to
 * move buyers off the site. A plain address isn't, nor one with stray spaces, nor "john at gmail dot com" in words.
 */
export function hiddenEmail(raw: string): boolean {
  // The text without its invisible characters, and where each visible character was in the original.
  const where: number[] = [];
  let visible = "";
  for (let i = 0; i < raw.length; i++) {
    if (INVISIBLE.test(raw[i])) continue;
    where.push(i);
    visible += raw[i];
  }
  const m = ANY_EMAIL.exec(visible);
  if (!m) return false;
  const [, , at, provider, dot] = m;
  if (at !== "@" && at !== "＠") return true;
  if (!PROVIDERS.test(provider.replace(/\s+/g, "").toLowerCase())) return true;
  if (dot && dot !== ".") return true;
  // Hidden characters inside the address as the ad wrote it (or right after it).
  const start = where[m.index];
  const end = where[m.index + m[0].length - 1];
  return INVISIBLE.test(raw.slice(start, end + 2));
}

/** Chat shorthand spelled out, so "pay w/ zelle 1st" reads like "pay with zelle first". */
function expandShorthand(t: string): string {
  return t
    .replace(/\bw\/\s?/g, "with ")
    .replace(/\b1st\b/g, "first")
    .replace(/\bb4\b/g, "before")
    .replace(/\bthru\b/g, "through")
    .replace(/\b(shipping|transport|trucking) co\b\.?/g, "$1 company")
    .replace(/\bw (a|an|the|my) /g, "with $1 ")
    .replace(/\bim\b/g, "i'm");
}

const REVIEW_TALK = /\b(?:some (?:owners |drivers |customers |people )?report|(?:customers|owners|drivers|reviewers|reviews) (?:praise|say|report|mention|complain)|consumer reviews?|mixed feedback|negative feedback)\b/;
/** Without the sentences about what reviewers say. One sentence at a time: one pattern over the whole text started again at every letter (a sixth of the board's time, 2026-12-26). */
const withoutReviews = (t: string) => t.replace(/[^.!?]+[.!?]?/g, (s) => (REVIEW_TALK.test(s) ? " " : s));

export function evaluateScamRules(input: ScamInput): ScamResult {
  const { listing: l, decoded, checklist: c = {} } = input;
  // Only this car's part of the page: another car's "Current bid", "Lien reported" or "TMU" badge in a
  // "Similar vehicles" list isn't about this one (the facts are read from the same part, `parseListing`).
  const t = expandShorthand(normalizeText(thisCarPart(withoutSellerReviews(input.text)).raw));
  const hits: RuleHit[] = [];
  const add = (id: string, action: RuleAction, title: string, reason: string) => hits.push({ id, action, title, reason });

  // --- Title and history ---
  if (["salvage", "rebuilt", "flood", "lemon", "branded"].includes(l.titleStatus)) {
    add("title-brand", "hide", `${l.titleStatus[0].toUpperCase()}${l.titleStatus.slice(1)} title`,
      "Branded titles mean major past damage or defects, lower resale value and harder insurance. Have it inspected by a body shop, and price it well below a clean-title car.");
  }
  if (!["salvage", "rebuilt", "flood", "lemon", "branded"].includes(l.titleStatus) && reviewsSayBranded(input.text)) {
    add("reviews-title-brand", "flag", "The seller's reviews mention a salvage title",
      "A buyer's review says a car this seller sold had a salvage or rebuilt title: the seller sells repaired cars, so this one's title may be branded too. Ask to see the title and check the VIN's title history before anything else.");
  }
  if (l.accident === "reported" || c.anyAccidents === true) {
    if (l.accidentOrDamage) {
      add("accident-reported", "hide", "Accident or damage reported",
        "The listing's history summary says \"Accident or Damage Reported\": it doesn't say which it was, how bad, or how well it was repaired. That isn't a deal-breaker on its own: get the history report and the repair records, have the repair inspected, and expect to pay less.");
    } else {
      add("accident-reported", "hide", "Accident reported",
        "The listing or seller mentions an accident. A repaired accident isn't a deal-breaker on its own: get the history report and repair records, have the repair inspected, and expect to pay less.");
    }
  } else if (l.accident === "unknown" && c.anyAccidents !== false) {
    add("accident-unknown", "info", "Accident history unknown",
      "Nothing says whether it's been in an accident. Ask the seller, run the free NICB VINCheck, and get a Carfax if a dealer offers one.");
  }

  // "Carfax is only available at our dealership, we are unable to provide it over the phone or through email" (Dec 27).
  const report = String.raw`(?:carfax|autocheck|(?:vehicle )?history reports?)`;
  if (new RegExp(String.raw`\b${report}\b[^.\n]{0,40}\bonly (?:be )?(?:available|seen|viewed|shown|provided) (?:at|in|on)\b|\b(?:unable to|can['’]?t|cannot|can not|won['’]?t|will not|do not|don['’]?t) (?:provide|send|email|e-mail|text|share)\b[^.\n]{0,30}\b${report}\b`).test(t)) {
    add("carfax-withheld", "flag", "The seller won't send the history report",
      "The ad says the report can only be seen in person. Don't make the trip for it: ask for a photo of it, and run the VIN through NICB VINCheck (free) first. Count the title and accidents as unknown until you've read it.");
  }

  // "Multiple Owners" with no count: kept as said, the number left to the history report.
  if (l.ownersMultiple) {
    add("owners-multiple", "info", "More than one owner (how many isn't said)",
      "The listing says the car has had multiple owners but not how many. Several owners isn't a problem on its own; the history report shows how many, for how long, and where it was registered.");
  }

  // --- Transmission ---
  if (l.transmission === "manual" || decoded?.transmissionKind === "manual") {
    add("manual", "hide", "Manual transmission", "Good to know: fewer buyers want a manual, so it can take longer to resell. No problem if you drive one.");
  }

  // --- VIN and price ---
  if (!l.vin) {
    add("no-vin", "hide", "No VIN",
      "Without a VIN nothing can be checked (title, recalls, history). Ask the seller for it before going further; a real seller will share it.");
  } else {
    const v = checkVin(l.vin);
    if (!v.ok) add("vin-invalid", "hide", "VIN is invalid", v.message);
  }
  // A reading the ad itself dates in the past that's above today's: odometers don't count down. Explained, with the
  // gap, never called fraud (a typo, another car's record or a documented cluster swap are possible); the dated record
  // settles it. Kilometers are converted first, so "136,710 km" before "87,420 miles" (84,947 mi) is in order.
  const higherBefore = l.miles != null ? (l.earlierMiles ?? []).filter((e) => e.miles > l.miles! + Math.max(1_000, l.miles! * 0.02)).sort((x, y) => y.miles - x.miles)[0] : undefined;
  if (higherBefore && l.miles != null) {
    const fmt = (n: number) => n.toLocaleString("en-US");
    const given = higherBefore.unit === "km" ? `${fmt(higherBefore.asGiven)} km (about ${fmt(higherBefore.miles)} miles)` : `${fmt(higherBefore.asGiven)} miles`;
    add("ad-miles-lower", "flag", "An earlier dated reading is higher than today's miles",
      `The ad gives ${fmt(l.miles)} miles now, and says the ${higherBefore.event} on ${higherBefore.date} recorded ${given}: ${fmt(higherBefore.miles - l.miles)} miles more than today. An odometer doesn't count down, so one of the two is wrong. It may be a typo, another car's record or a replaced instrument cluster (which should be documented), or the miles may have been rolled back. Ask for the dated record itself and any other dated service records, and check the odometer statement on the title. The price figures wait until the miles are settled.`);
  }
  // An ad that shows two prices without saying which is the asking price has a price; it's just not clear which.
  if (l.price === null && !l.unsure?.some((u) => u.field === "price")) {
    add("no-price", "hide", "No price", "The listing has no clear asking price.");
  }
  if (decoded) {
    const mismatches: ("year" | "make" | "model")[] = [];
    if (l.year && decoded.year && l.year !== decoded.year) mismatches.push("year");
    if (l.make && decoded.make && !sameName(l.make, decoded.make)) mismatches.push("make");
    if (l.model && decoded.model && !sameName(l.model, decoded.model) && !sameFamily(l.model, decoded.model, l.make)) mismatches.push("model");
    if (mismatches.length) {
      // Each side by its name, and no motive: a wrong VIN can be a typo, another ad's, or copied on purpose.
      const said = (c: { year: number | null; make: string | null; model: string | null }) => [c.year, c.make && c.make === c.make.toUpperCase() && c.make.length > 3 ? c.make[0] + c.make.slice(1).toLowerCase() : c.make, c.model].filter(Boolean).join(" ");
      add("vin-mismatch", "hide", "VIN doesn't match the listing",
        `The listing says ${said(l)}. NHTSA says this VIN is a ${said(decoded)}. The ${mismatches.join(", ").replace(/, ([^,]*)$/, " and $1")} ${mismatches.length > 1 ? "don't" : "doesn't"} match. Don't pay anything until the VIN on the dashboard and the title matches the car: it can be a typing mistake or a VIN from another car.`);
    }
    // A page naming several cars, with nothing saying which is for sale, has no year, make or model to compare. The VIN
    // still has to be one of them: another car's VIN isn't hidden by the page being unclear.
    const named = !mismatches.length && decoded.year && decoded.make && decoded.model ? l.carsNamed ?? [] : [];
    const among = (c: { year: number; make: string | null; model: string | null }) => c.year === decoded.year && (!c.make || sameName(c.make, decoded.make!)) && (!c.model || sameName(c.model, decoded.model!));
    // Not when the page also gives the VIN's year and make together (a car the reader couldn't list).
    const nearby = new RegExp(`\\b${decoded.year}\\b[^\\n]{0,40}\\b${decoded.make}\\b|\\b${decoded.make}\\b[^\\n]{0,40}\\b${decoded.year}\\b`, "i").test(input.text);
    if (named.length && !nearby && !named.some(among)) {
      const list = named.slice(0, 4).map((c) => [c.year, c.make, c.model].filter(Boolean).join(" ")).join(", ");
      add("vin-mismatch", "hide", "VIN doesn't match the listing",
        `The listing names ${list}. NHTSA says this VIN is a ${[decoded.year, decoded.make, decoded.model].filter(Boolean).join(" ")}, which isn't one of them. Don't pay anything until the VIN on the dashboard and the title matches the car: it can be a typing mistake or a VIN from another car.`);
    }
    if (!decoded.clean && decoded.errorCode !== "1") {
      // Code 1 (bad check digit) is already covered by vin-invalid.
      add("vin-decode-warning", "flag", "VIN decode warning", `NHTSA: ${decoded.errorText || `error code ${decoded.errorCode}`}.`);
    }
  }

  // --- Payment and remote-sale scams ---
  // Gift cards as payment, not in passing ("the unused car wash gift card") or in a
  // warning ("scammers asking about gift cards, don't bother").
  const giftPay = sentences(t).some((x) => {
    const m = /\bgift ?cards?\b|\b(google play|itunes|steam|vanilla|razer gold) (gift )?cards?\b/.exec(x);
    if (!m || /scam/.test(x)) return false;
    const before = x.slice(0, m.index);
    return /\b(pay|payment|deposit|accept\w*|send|only|card numbers?)\b/.test(x) && !/\b(no|not|don'?t|won'?t|never|without)\b[^.!?]{0,25}$/.test(before);
  });
  if (giftPay) {
    add("pay-gift-card", "hide", "Gift card payment", "No real car seller asks for gift cards. This is a scam pattern.");
  }
  // Dealers take wires at signing; from a private seller, or before seeing the car, it's the scam.
  // A refusal ("No wire transfers", "we never accept Western Union") is the opposite of a demand: not a finding.
  const wireAsked = hasUnnegated(t, /\bwire (transfer|the money|payment)/) && (l.sellerType !== "dealer" || /\b(before|in advance|upfront|up front)\b/.test(t));
  if (wireAsked || hasUnnegated(t, /western union|moneygram\b/)) {
    add("pay-wire", "hide", "Wire transfer", "Wired money can't be recovered. Pay only in person, at a bank, after seeing the car and title.");
  }
  // Payment sent somewhere other than the business or the titled owner ("make the check payable to my cousin instead of
  // the dealership"), or changed instructions with a request not to confirm them: the diverted-payment scam. A dealer's
  // own words don't make it safe; the business's own published number does.
  const payDiverted = sentences(t).find((x) =>
    !/\?\s*$/.test(x) &&
    (/\b(?:payable|pay(?:ment)?s?|send (?:the )?(?:money|payment|funds|check|deposit)|wire|zelle|venmo|cash ?app|deposit)\b[^.!?]{0,40}\bto (?:my|his|her|our|their|a|the owner'?s) (?:cousin|brother|sister|friend|wife|husband|uncle|aunt|son|daughter|partner|associate|mother|father|mom|dad|relative|nephew|niece|assistant|personal account|personal (?:bank )?account|other account|private account)\b/.test(x) ||
      /\b(?:payable|pay(?:ment)?s?|check|send|wire|deposit)\b[^.!?]{0,60}\binstead of (?:to )?(?:the |our )?(?:dealer(?:ship)?|company|business|store|lot|us|seller)\b/.test(x)) &&
    !/\b(?:never|not|don'?t|do not|won'?t)\b[^.!?]{0,20}\b(?:payable|pay|send|wire)\b/.test(x),
  );
  const instructionsChanged = /\bpayment (?:instructions|details|info(?:rmation)?|method|account|address) (?:have |has )?(?:changed|been (?:changed|updated)|updated)\b|\bnew (?:payment|bank|account|wiring|wire) (?:instructions|details|info)\b/.test(t);
  const noCallback = /\b(?:do not|don'?t|no need to|please don'?t|never|you (?:shouldn'?t|should not)) (?:call|contact|phone|email|reach out to|check with|ask) (?:our |the |my )?(?:main |head |front |corporate |business |sales )?(?:office|dealership|dealer|store|company|manager|finance (?:office|department)|anyone)\b/.test(t);
  if (payDiverted || (instructionsChanged && noCallback)) {
    const stock = /\bstock ?(?:#|number|no\.?)\s*:?\s*([a-z0-9-]*\d[a-z0-9-]*)/.exec(t)?.[1]?.toUpperCase();
    add("pay-third-party", "hide", "Payment redirected away from the seller",
      `The payment is to go ${payDiverted ? "to someone other than the business or the person on the title" : "by changed instructions"}${noCallback ? ", and they ask you not to confirm it with the business" : ""}. That's how diverted-payment scams work, and money paid that way usually can't be recovered. Pause any payment. Confirm the payee through a number you look up yourself (the business's own website or a directory, not one in the ad or the message)${stock ? `, quoting stock #${stock}` : ", quoting the car's stock number or VIN"}. Pay only the business or the titled owner, in person or at a bank.`);
  }
  if (hiddenEmail(thisCarPart(input.text).raw)) {
    add("email-hidden", "hide", "Email written to dodge the site's filters",
      "The ad spells its email so the site's filters miss it (hidden characters, a symbol for the @, a misspelt provider): it wants you writing outside the site, where its mail relay and scam warnings can't help. Craigslist's own advice is to beware of requests to email and to deal locally, face to face. Keep talking through the site, and see the car, the title and the seller's ID in person before paying anything.");
  }
  // Dealers routinely ship cars and take refundable deposits through their own
  // site; from a private seller the same words are the classic scam.
  const dealer = l.sellerType === "dealer";
  // "No deposit required", "no need for a deposit": the seller says there's no money up front ("no holds without deposit" still asks for one).
  // ("Non-refundable deposit" is still a deposit.)
  const tUp = t.replace(/\b(?:no|don'?t need(?: a| any)?|no need for(?: a| any)?|not (?:asking for|requiring|taking)(?: a| any)?|(?:would |will )?never (?:ask|asking|need|require)(?: you)?(?: for)?(?: a| any)?(?: (?:zelle|cash ?app|venmo|paypal|chime))?)\s+(?:deposit|money up ?front|payment up ?front|upfront payment)s?(?: (?:is |are )?(?:required|needed|necessary))?/g, " ");
  // Money before seeing the car, however it's named: a deposit, a "refundable viewing fee", "send it first".
  // Also money in exchange for where the car is ("put 150 on my cash app and i'll drop the pin", "te paso la dirección"),
  // or money that "comes off the price when you get here": a deposit by another name.
  const upfront =
    /\b(?:and|then|after(?: that)?|once (?:it'?s|you)[^.!?]{0,15}),? i'?ll (?:drop|send|text|give|share) (?:you )?(?:the |my )?(?:pin|address|location|exact location)|\bcomes? off (?:the )?(?:price|\$?\d[\d,]*)\b[^.!?]{0,20}\bwhen you (?:get|come|arrive|pick)|\bapart(?:ar|arla|arlo|o)\b|\bantes de verl[ao]\b|\bte (?:paso|mando|envío|envio) la (?:direcci[oó]n|ubicaci[oó]n)\b|\bdeposit\b|\bupfront\b|up front|in advance|before (you )?(see|view|come)|to hold (it|the car)|\b(viewing|showing|reservation|holding|hold) fee\b|fee[^.!?]{0,30}\bto (see|view|set up|schedule)|to (set up|schedule) a viewing|(cash ?app|zelle|venmo|paypal|chime)[^.!?]{0,15}\bfirst\b|\bholding (payment|deposit)\b|before i (give|send|text) you the address|\b(half|part)\b[^.!?]{0,25}\b(rest|balance|remainder)\b[^.!?]{0,15}\b(on|at|upon|after) (delivery|pickup)/.test(tUp);
  // "I don't take Zelle or Venmo, cash only" isn't a payment-app request.
  if (hasUnnegated(t, /\b(zelle|cash ?app|venmo|paypal|chime|apple (pay|cash)|crypto|bitcoin|usdt)\b/)) {
    if (upfront && !dealer) {
      add("pay-app-upfront", "hide", "Payment-app deposit upfront",
        "Asking for Zelle/Cash App/Venmo money before you see the car is the most common used-car scam.");
    } else {
      add("pay-app", "flag", "Payment app mentioned", "Payment apps have no buyer protection. Pay at a bank once the title is in hand.");
    }
  } else if (!dealer && /\b(deposit|payment)\b[^.]{0,30}\b(before|to hold|upfront|up front|in advance)\b/.test(tUp)) {
    add("deposit-first", "hide", "Deposit before viewing", "Never pay anything before seeing the car and the title in person.");
  }
  // These are scams whoever says them: the "eBay Motors buyer protection" and
  // "car is at a shipping company" stories.
  // Only in the scam story's sense: a "protection" plan or shipping company holding the
  // car, not "also listed on eBay Motors" or "in storage for the winter".
  const shippingStory =
    /ebay motors[^.!?]{0,80}(protection|escrow|agent|ship|warehouse|deliver)|(protection|escrow|agent|shipping company)[^.!?]{0,40}ebay motors/.test(t) ||
    /(buyer|purchase|vehicle) protection[^.!?]{0,30}\bebay\b|\bebay\b[^.!?]{0,30}(buyer|purchase|vehicle) protection/.test(t) ||
    /(car|vehicle) is (already )?(in|at|with) (a |an |the |their )?(shipping company|warehouse|transport company)/.test(t) ||
    (/\bstorage\b/.test(t) && /(transport|shipping) company|escrow|\bagent\b/.test(t));
  const shipsOnly = /\b(will|can|i'll|we'll|free) ship\b|shipping (only|included|available|is free)|delivery only/.test(t);
  // "I can ship it after you've inspected it" is a service, not the scam.
  // "My brother will drop it off after you pay", "shipped once payment clears", "send the money and I'll mail the title":
  // payment first, car delivered later, from someone who doesn't offer a viewing.
  const payThenDeliver =
    /(drop (it|the car) off|deliver(ed)?|bring (it|the car)|ship(ped)?|mail(ed)?)\b[^.!?]{0,40}\b(after|once|when) (you )?(pay|send|the payment|payment|the money|funds)/.test(t) ||
    /\b(after|once) (you )?(pay|send the money|payment (clears|is made|is complete))\b[^.!?]{0,40}\b(deliver|ship|drop|bring|mail)/.test(t) ||
    /\bsend (me )?(the )?(money|payment|funds)\b[^.!?]{0,40}\b(mail|ship|deliver|drop)/.test(t);
  if (shippingStory || (shipsOnly && !dealer && !CAN_SEE.test(t)) || (payThenDeliver && !dealer && !CAN_SEE.test(t))) {
    add("shipping-only", "hide", "Shipping only", "A seller who can only ship or drop off the car after payment (not show it) is a classic scam.");
  } else if (/\b(purchas\w*|buy|bought|pay\w*|check ?out)\b[^.!?]{0,40}\bebay\b|\bebay( motors)?\b[^.!?]{0,30}\b(secure )?(checkout|check out|purchase|payment)\b/.test(t)) {
    // "Purchased through Ebay Motors secure checkout" with an eBay link (a Craigslist dealer post, Dec 11): it may be a
    // real eBay listing, but a fake eBay invoice is how this scam takes the money.
    add("ebay-checkout", "flag", "Asks you to buy through eBay",
      "Only safe on ebay.com itself: open the car's eBay page yourself (not from a link or an emailed invoice), check its VIN and seller match this ad, and pay only in eBay's own checkout, never by wire, gift card or an \"eBay agent\".");
  }
  // The seller is away *now* ("I am deployed overseas", "I'm out of the country"), not
  // "I'm stationed at Joint Base McGuire, see it any evening" or "moving out of state next month".
  const awayNow =
    /\b(i'?m|i am|we'?re|we are|currently|now) (currently |now )?(deployed|overseas|out of the country|abroad|stationed overseas|on (a )?(military )?(deployment|mission))\b|deployed overseas|stationed overseas|mission trip abroad|i('m| am) (currently )?(out of state|not local)|seller is (out of state|abroad)/;
  // "I'm a nurse working overseas" (first person only: "my daughter is stationed in Germany, I'm selling it here" is fine).
  const workingAway = /\bi('m| am) (a [a-z]+ )?(working|living|based|serving|stationed) (overseas|abroad|out of the country|in (germany|japan|korea|italy|alaska|hawaii|another state))\b/;
  // "I can't meet in person", "I won't be able to show it": never, not "can't meet until Saturday".
  const cantMeet = sentences(t).some((x) => {
    const m = /\b(can'?t|cannot|won'?t be able to|unable to|not able to) (meet( in person| up)?|show (it|the car|you the car)|do (any )?viewings?|let you see (it|the car))\b/.exec(x);
    return !!m && !/\b(until|till|before|today|tonight|tomorrow|this (week|weekend)|but|on (mon|tue|wed|thu|fri|sat|sun))/.test(x.slice(m.index + m[0].length, m.index + m[0].length + 40));
  });
  if (awayNow.test(t) || workingAway.test(t) || cantMeet || c.meetsInPersonLocally === false) {
    add("seller-remote", "hide", "Seller isn't local",
      "The seller is out of state, overseas or won't meet in person. That's the most common fake-listing story: you can't see the car or the title, so don't send money.");
  }

  // --- The seller's own words name a different model ---
  // "Selling a … 2015 Jeep Cherokee Trailhawk" / "Make/Model: Jeep Cherokee" on a Renegade listing (real case 30).
  // Only the seller's statements count, not a dealer page's "similar cars" carousel.
  const listedModel = decoded?.model ?? l.model;
  if (l.make && listedModel) {
    const mk = l.make.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const said = new RegExp(`\\b(?:make\\s*/\\s*model:?\\s*|(?:selling|for sale:?) (?:a |an |my |our |this )?[^.!?\\n]{0,60}?\\b(?:19|20)\\d{2} )${mk} ([a-z0-9][a-z0-9 -]{0,30})`, "g");
    // Stricter than sameName: "Grand Cherokee" isn't a "Cherokee"; a longer decoded name ("Accord Sedan") still is an Accord.
    const sq = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const other = [...t.matchAll(said)].map((m) => modelNamed(l.make as string, m[1])).find((m) => m && !sq(listedModel).startsWith(sq(m)));
    if (other) {
      add("model-conflict", "flag", `Listed as a ${listedModel}, described as a ${other}`,
        `The listing${decoded?.model ? " and the VIN" : ""} say ${l.make} ${listedModel}, but the seller's own description calls it a ${l.make} ${other}. It may be a slip, or text copied from another ad. Ask which car it is, and check the VIN on the dashboard and door against the title.`);
    }
  }

  // --- Auction source ---
  // "Auction photos documenting the vehicle's condition prior to repairs" says where it came from too.
  // "Our inventory comes directly from auto auctions" (an auction broker's ad, real case 33).
  // Two kinds of auction (real case 34): salvage and insurance auctions (Copart, IAA) sell wrecked and
  // written-off cars, a serious warning; wholesale dealer auctions (Manheim, ADESA, ACV: "MMR",
  // "CR grade", "consignor") are how dealers trade ordinary trade-ins and unsold cars, worth knowing.
  const salvageAuction = /\bcopart\b|\biaai?\b|insurance auction|salvage auction|\bsalvage ?reseller\b|total[- ]loss auction/.test(t);
  const dealerAuction = !salvageAuction && /\bmanheim\b|\badesa\b|\bacv auctions?\b|\bove\.com\b|\bmmr\b|\bcr:? ?grade\b|\bcondition report grade\b|\bconsignor\b|\bdealer(-only)? auction\b|\bwholesale auction\b/.test(t);
  if (dealerAuction) {
    add("dealer-auction", "flag", "Went through a dealer auction",
      "Dealers trade trade-ins and cars that didn't sell at wholesale auctions: that's normal, and not the same as a salvage auction. Ask why it went to auction, ask for the auction's condition report, and keep in mind it sold there at a wholesale price.");
  } else if (salvageAuction || /auction pric|auction (car|vehicle|photos?|pictures?)|(bought|purchased) (it )?(at|from) (an |the )?auction|\b(inventory|cars?|vehicles?) (comes?|are|is) (directly )?(sourced )?from (auto |car |salvage |insurance )?auctions?\b/.test(t)) {
    add("auction", "hide", "Auction car", "Auction-sourced cars often have hidden damage or branded titles.");
  }
  // An online auction broker: the price is a Buy It Now or bid, with fees on top, usually as-is.
  if (/\bbuy it now\b[^.]{0,80}\bauction\b|\bcurrent bids?\b|\bno dealer license required\b|\bsalvage ?reseller\b|\bparticipat\w* in the auction\b/.test(t)) {
    add("auction-broker", "flag", "Sold through an online auction",
      "The price shown is a Buy It Now or bidding price. Online auctions usually add buyer and auction fees, and delivery, on top, and sell as-is, often without a test drive or inspection. Before bidding, ask for the total with every fee, where the car actually is, and whether you can have it inspected first.");
  }

  // --- Inspection refusal ---
  if (c.allowsInspection === false ||
      /\b(no|not allowing|won'?t allow|will not allow|don'?t allow|doesn'?t allow) (an? )?(pre-?purchase )?(inspections?|mechanics?|ppi)\b|\bno test drives?\b(?! (without|unless|until))|\b(won'?t|will not|wouldn'?t|doesn'?t|does not|refuse[sd]? to) (let|allow) (me |us |my mechanic |a mechanic |anyone )?(to )?(have it |take it (to|for) )?(inspect(ed)?|check(ed)? out|test[- ]?drive|a test drive|an inspection|a mechanic|my mechanic)\b|\b(won'?t|will not|not going to|don'?t) (let|allow) (you |anyone )?(to )?(take it (to )?(another|a|your|any|an outside) (shop|mechanic|garage)|have (anyone|a mechanic|your mechanic|another mechanic) (inspect|look at|check))/.test(t)) {
    add("no-inspection", "hide", "Won't allow an inspection",
      "A seller who refuses a pre-purchase inspection may be hiding something. Don't buy without one.");
  }

  // --- Curbstoning, title washing, liens ---
  if (c.titleInSellerName === false ||
      /\btitle (is )?in (his|her|their|the) (brother|sister|mom|mother|dad|father|wife|husband|son|daughter|friend|cousin|uncle|aunt|grand\w*|boss|neighbor|girlfriend|boyfriend|ex)'?s name\b|\bsell(ing)? (it )?for (my|a|his|her|their) (relative|friend|uncle|aunt|cousin|brother|sister|mom|mother|dad|father|grand\w*|neighbor|boss)\b|title (is |isn'?t )?(not )?in my name yet|\btitle (is )?(still )?in (the )?(previous|prior|last|old|original|first) owner'?s name\b|\bi never (registered|titled|transferred) it\b|\bsigned (the back|it over|the title)\b[^.!?]{0,40}\b(fill|put|write) (in )?your (own )?name|title (is )?not in my name|title isn'?t in my name|\b(open|jumped|floating) title\b|\bno title\b(?! (issues?|problems?|brands?|damage|history))|title status:? (missing|parts only)|title (is )?(lost|coming|in the mail)/.test(t)) {
    add("curbstoning", "flag", "Title not in seller's name",
      "Unlicensed dealers (\"curbstoners\") pose as private sellers. The name on the title must match the seller's ID.");
  }
  if (/out[- ]of[- ]state title|title (from|in) (another|a different) state|recently (re-?)?titled|just got (the )?(new )?title|new title (from|in)/.test(t)) {
    add("title-washing", "flag", "Title recently moved from another state",
      "Moving a car between states can wash a salvage or flood brand off the title. Check its history with NICB VINCheck.");
  }
  // Dealers clear liens themselves, and their pages talk about paying off *your* trade-in loan.
  if (c.lienOnTitle === true || (!dealer && hasUnnegated(t, /\blien\b(?![- ]free)|still (owe|financed|paying)|\bpayoff\b|loan on (it|the car)/))) {
    add("lien", "flag", "Lien on the title",
      "A lender still owns part of the car. Pay the lender directly at a bank or through escrow, never in cash to the seller.");
  }

  // --- The ad's own loan example ---
  // "$12,086 amount financed" after "$2,975 down" on a $14,998 car (price and the dealer's fees) leaves $63 the ad doesn't
  // explain. Not a judgement on what it is (a fee, a rounding, a service contract): only that it should be itemized.
  if (l.price != null) {
    const cash = l.price + (l.sellerType === "dealer" && l.docFee ? l.docFee : 0);
    const ex = financeExample(t, cash);
    if (ex?.gap != null && ex.financed != null && ex.down != null) {
      const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
      add("finance-gap", "info", `The ad's loan example finances ${usd(Math.abs(ex.gap))} ${ex.gap > 0 ? "more" : "less"} than expected after the down payment`,
        `${usd(cash)} minus the ${usd(ex.down)} down is ${usd(cash - ex.down)}, but the ad's example finances ${usd(ex.financed)}: ${usd(Math.abs(ex.gap))} the ad doesn't explain. Listing sites' payment estimates often don't add up exactly (seen on several Autotrader pages), so it says nothing bad about the dealer: if you finance, ask for the itemized worksheet before agreeing to the payment. It isn't part of the cash price.`);
    }
  }

  // --- Pressure tactics ---
  if (/\b(must|need to|have to) sell (it )?(today|asap|fast|quickly|this week|immediately)|today only|\b(need|have|got) to decide (today|now|tonight|right now|asap)\b|\bsomeone else is (coming|interested|looking)\b|first (\$|cash|person with)|\bcash only\b[^.!?]*\btoday\b|meet (only )?(at|in) (a |the )?(parking lot|gas station|walmart)/.test(t)) {
    add("rushed", "flag", "Rushed sale",
      "Pressure to decide fast or meet in a random lot leaves no time for checks. Take your time and meet somewhere public and safe.");
  }

  // --- Odometer the seller says is wrong ---
  // "TMU" (true mileage unknown), "not actual miles", "exceeds mechanical limits" are title
  // brands; a broken odometer means the same. Not "mileage exempt": older cars are legally
  // exempt from odometer disclosure, which says nothing bad about this one.
  if (hasUnnegated(t, /\btmu\b|\btrue (miles|mileage) (is |are )?unknown\b|\bnot actual (miles|mileage)\b|\b(miles|mileage) (is |are )?not actual\b|\bexceeds mechanical limits?\b|\bodometer (is )?(broken|not working|doesn'?t work|does not work|stopped working)\b|\bbroken odometer\b/)) {
    add("odometer-unknown", "hide", "True miles unknown",
      "The seller says the odometer reading isn't the car's real mileage (TMU, not actual miles, or a broken odometer). Its wear and value can't be judged from the miles: price it well below similar cars and have it inspected.");
  }

  // --- Almost no miles ---
  // "Used 2025 Range Rover … 1 mi" (real case 31): usually a dealer-registered demo or loaner, or a
  // placeholder the dealer never filled in. Good to know, not a warning.
  if (l.miles !== null && l.miles < 100) {
    add("miles-near-zero", "info", `Listed with only ${l.miles} mile${l.miles === 1 ? "" : "s"}`,
      "Almost unused. On a used-car listing that usually means a dealer's registered demo or loaner, or a mileage the dealer never filled in. See the odometer yourself, and ask when the factory warranty started: on a demo it often runs from the day the dealer put it into service.");
  }

  // Problems the seller admits. Honest of them, but it changes the price: diagnose and quote it first.
  // "Sold as is" isn't one: it's the normal wording for every private sale.
  const PROBLEMS: [RegExp, string][] = [
    [/\b(?:check engine|engine|cel|service engine)(?: soon)? light (?:is |stays |comes |keeps coming )?on\b|\b(?:check engine|cel) light\b(?!:? (?:(?:is|was|stays|now|has been|is now) )?(?:off|out|free|works|clear(?:ed)?|not on)\b|:? (?:went|turned|goes) (?:off|out)\b|:? (?:never|doesn'?t|does not|has never) (?:came |comes |come |been )?on\b)/, "check engine light on"],
    [/\bneeds? (?:a )?(?:new |rebuilt )?(?:transmission|trans)\b|\btransmission (?:slips|slipping|issues?|problems?|needs)\b|\bslipping transmission\b/, "transmission problem"],
    [/\bneeds? (?:a )?(?:new |rebuilt )?(?:engine|motor)\b|\bengine (?:knock|knocking|issues?|problems?|needs)\b|\b(?:rod|engine) knock\b|\bknocking\b/, "engine problem"],
    [/\bblown head gasket\b|\bhead gasket (?:leak|is (?:bad|blown|leaking|going)|needs|issues?|problems?)\b|\bneeds? (?:a )?(?:new )?head gasket\b/, "head gasket"],
    // Codes cleared just before a sale can hide a fault until the light comes back.
    [/\b(?:check engine|cel|engine) (?:light|codes?)\b[^.!?]{0,25}\b(?:cleared|reset)\b|\b(?:cleared|reset) (?:the )?(?:codes?|check engine light|cel)\b/, "check engine codes recently cleared (the fault can come back)"],
    [/\boverheat(?:s|ing|ed)?\b/, "overheating"],
    [/\bburns? oil\b|\bleaks? oil\b|\boil leak\b/, "oil leak or burning"],
    [/\bmisfir(?:e|es|ing)\b/, "misfire"],
    [/\b(?:won'?t|doesn'?t|does not|will not) (?:start|run|crank)\b|\bnot running\b|\bnon[- ]?runner\b/, "doesn't start or run"],
    [/\bneeds? (?:a )?(?:new )?catalytic converter\b|\bcatalytic converter (?:stolen|needs|is bad)\b/, "catalytic converter"],
    [/\bmechanic(?:'?s)? special\b|\bneeds (?:some )?(?:work|tlc|repairs?)\b|\bproject car\b/, "needs work"],
  ];
  // Review summaries on dealer sites ("some report transmission issues") are about the model, not this car.
  const ownWords = withoutReviews(t);
  const problems = PROBLEMS.filter(([re]) => hasUnnegated(ownWords, re)).map(([, label]) => label);
  if (problems.length) {
    add("seller-problem", "flag", `Seller mentions a problem: ${problems.slice(0, 3).join(", ")}`,
      "Good that it's disclosed, but these range from a cheap fix to thousands of dollars. Have a mechanic diagnose it and quote the repair before you agree a price, then take that cost off the price. A pre-purchase inspection should cover it.");
  }

  // Facebook Marketplace's seller box: "Joined Facebook in 2026". A new account isn't proof of
  // anything (people join to sell a car), so it's a note, never a warning: it only says to look closer.
  const joined = /\bjoined facebook in (\d{4})\b/.exec(t);
  if (joined) {
    const year = Number(joined[1]);
    const thisYear = (input.now ?? new Date()).getFullYear();
    if (year >= thisYear - 1 && year <= thisYear) {
      add("new-account", "info", `Seller's Facebook account is new (joined ${year})`,
        "Not proof of a scam: people do join to sell one car. But fake listings often come from new accounts, so look at the profile (friends, other listings, Marketplace ratings), insist on seeing the car and the seller's ID matching the title, and never pay before that.");
    }
  }

  // --- Mileage sanity ---
  const year = l.year ?? decoded?.year ?? null;
  if (year && l.miles !== null) {
    const age = Math.max(1, (input.now ?? new Date()).getFullYear() - year);
    if (age >= 4 && l.miles / age < 500) {
      add("mileage-low", "flag", "Suspiciously low miles",
        `${l.miles.toLocaleString("en-US")} miles over ${age} years is under 500 a year. Possible odometer rollback; check service records and the NICB/Carfax history.`);
    }
    // US average is about 13,500 miles a year (FHWA). 20k+ usually means fleet, rideshare or delivery use. The same
    // age and rounding as every other miles-a-year number (lib/car-age).
    const perYear = milesPerYear(l.miles, year, input.now ?? new Date());
    if (l.miles >= 40_000 && perYear >= HIGH_MILES_PER_YEAR) {
      add("high-miles", "flag", "Very high miles for its age",
        `${l.miles.toLocaleString("en-US")} miles in ${ageText(year, input.now ?? new Date())} is about ${perYear.toLocaleString("en-US")} a year, versus about 13.5k for a typical car. That usually means rideshare, delivery or fleet use: expect more wear, check service records, and price it as a high-mileage car.`);
    }
  }

  // --- Former fleet or rental ---
  if (l.usage === "rental" || l.usage === "fleet") {
    add("fleet", "flag", l.usage === "rental" ? "Former rental car" : "Former fleet or commercial car",
      "Many drivers, often driven hard. Ask for maintenance records and get a pre-purchase inspection.");
  }

  // --- Far away ---
  if (l.distanceMiles !== null && l.distanceMiles >= FAR_AWAY_MILES) {
    add("far-away", "info", `${l.distanceMiles.toLocaleString("en-US")} miles away`,
      "Too far to see before buying without a trip. Get an independent inspection near the car before paying, and add travel or shipping to the cost. Never pay for a car you haven't had inspected.");
  }

  // --- A price that may not be the whole price ---
  // "2023 RAV4 XLE, Price $3,200, 18,500 miles" (the review's case D): a car four years old or newer for under $5,000
  // is rare enough that the number may be a deposit, a payment or a typo. No value is claimed: only the question.
  const nowYear = (input.now ?? new Date()).getFullYear();
  if (l.price != null && l.price > 0 && l.price < 5_000 && l.year != null && l.year >= nowYear - 4 && l.year <= nowYear + 1) {
    add("price-whole", "flag", `Is ${"$" + l.price.toLocaleString("en-US")} the full price?`,
      `A ${l.year} car for ${"$" + l.price.toLocaleString("en-US")} is rare: the number may be a deposit, a monthly payment, a typo or bait. Ask the seller to confirm the full price in writing, and get the VIN before anything else.`);
  }

  // --- Too good to be true (needs comps, Phase 4) ---
  if (input.valuePct != null && input.valuePct >= TOO_GOOD_PCT && input.valueBasis) {
    const pct = Math.round(input.valuePct * 100);
    add("too-good", "flag", "Far below the value you quoted",
      `${pct}% below ${input.valueBasis}. That's your reference, not a check of cars for sale, so it proves nothing on its own: ask whether the price is the full price, and see the car, title and seller ID in person first.`);
  } else if (input.valuePct != null && input.valuePct >= TOO_GOOD_PCT) {
    const others = hits.some((h) => h.action !== "info");
    const pct = Math.round(input.valuePct * 100);
    if (others) {
      add("too-good-plus-flags", "hide", "Far below market with red flags",
        `${pct}% below market plus other warning signs: a classic scam combination.`);
    } else {
      add("too-good", "flag", "Verify in person",
        `${pct}% below market is rare. It can be real (motivated seller, family sale) but see the car, title and seller ID in person first.`);
    }
  }

  return summarize(hits);
}

/** Risk score and verdict from a list of hits. */
export function summarize(hits: RuleHit[]): ScamResult {
  const hides = hits.filter((h) => h.action === "hide").length;
  const flags = hits.filter((h) => h.action === "flag").length;
  const risk = hides > 0 ? 100 : Math.min(90, flags * 25);
  const verdict: Verdict =
    hides > 0 ? "hide" : hits.some((h) => h.id === "too-good") ? "verify" : flags > 0 ? "caution" : "clear";
  return { verdict, risk, hits };
}
