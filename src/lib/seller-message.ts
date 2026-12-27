/**
 * A message to send the seller before going to see the car, built from what
 * this check found and what's still unknown. Pure; plain text only.
 */

import { priceWithFee, usd } from "@/lib/format";
import { termsTotals, type ParsedListing } from "@/lib/listing/parse";
import type { RuleHit, SellerChecklist } from "@/lib/scam/rules";

export type MessageInput = {
  carName: string;
  listing: ParsedListing;
  hits: RuleHit[];
  checklist: SellerChecklist;
  recallCount: number | null;
  /** NHTSA's most-reported problem area for this model year, e.g. "POWER TRAIN". */
  topComplaint: string | null;
  /** Known problems for this model year, with the maker's document that covers them. */
  knownIssues?: { title: string; label: string }[];
  /** A random phrase for the "photo with a note" check (proves they have the car right now). */
  phrase?: string | null;
  /** The hybrid's own most-reported part, with the maker's fix (lib/breaks `breaksQuestion`): replaces `topComplaint`. */
  breaksQuestion?: string | null;
  /** A hybrid past the maker's battery warranty term: ask for a battery health test. */
  batteryOver?: boolean | null;
};

const MAX_QUESTIONS = 8;

// Short, common, easy to write by hand and hard to have ready in advance.
const WORDS = [
  "maple", "river", "orange", "tiger", "pencil", "harbor", "violet", "rocket", "garden", "silver", "falcon", "candle",
  "meadow", "copper", "lemon", "anchor", "breeze", "cactus", "dolphin", "ember", "forest", "glacier", "hammer", "island",
  "jasmine", "kettle", "ladder", "marble", "nickel", "olive", "pepper", "quartz", "raven", "saddle", "tulip", "umbrella",
  "velvet", "walnut", "yellow", "zebra", "basket", "cobalt", "desert", "feather", "ginger", "honey", "igloo", "jungle",
];

/** An unbiased random index below n, from the browser's cryptographic generator (rejection sampling). */
function cryptoIndex(n: number): number {
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** Three random words, e.g. "copper tulip harbor". Pass an index source in tests. */
export function proofPhrase(pick: (n: number) => number = cryptoIndex): string {
  return Array.from({ length: 3 }, () => WORDS[pick(WORDS.length)]).join(" ");
}

/** A payment warning that replaces the questions (money before viewing, an inspection only after paying). */
const SUSPECT_PAYMENT = /^(?:msg-)?(?:pay-gift-card|pay-wire|pay-app-upfront|deposit-first|inspection-after-payment)$/;

/**
 * The questions about money the ad leaves open, most consequential first, in the ad's own figures: a product priced
 * without its status, a price that holds only with the dealer's financing or a down payment, two prices or a range.
 */
export function moneyQuestions(l: ParsedListing): string[] {
  const out: string[] = [];
  const unclear = [...(l.addonsUnclear ?? []), ...(l.priceTerms?.addons.filter((x) => x.status === "unclear") ?? [])];
  for (const x of unclear) out.push(`Is the ${usd(x.amount)} ${x.label} required, and is it already included in your written price?`);
  if (l.priceOptions) {
    out.push(`The ad shows ${usd(l.priceOptions.cash)} cash and ${usd(l.priceOptions.financing)} only with your financing. For the ${usd(l.priceOptions.financing)}, what are the APR, the term and the total finance charge, and can I pay the loan off early without a fee?`);
  }
  if (l.priceTerms?.down != null) {
    const t = termsTotals(l.priceTerms);
    out.push(`The ad's ${usd(l.priceTerms.advertised)} is what's left after a required ${usd(l.priceTerms.down)} down. What's the full cash price, out the door, in writing? By the ad's own numbers it's at least ${usd(t.total)} before tax and registration.`);
  } else if (l.priceTerms?.addons.some((x) => x.status === "required")) {
    out.push("What's the price without the required add-ons, in writing?");
  }
  const two = l.unsure?.find((u) => u.field === "price");
  if (two && !l.priceTerms) {
    const nums = two.values.filter((v): v is number => typeof v === "number");
    out.push(nums.length > 1 ? `The ad shows ${nums.map(usd).join(" and ")}. Which is the price for this car, in writing?` : "The ad doesn't give one clear price. What's the price for this car, in writing?");
  }
  return out;
}

export function sellerMessage(m: MessageInput): string {
  const l = m.listing;
  const has = (id: string) => m.hits.some((h) => h.id === id);
  const dealer = l.sellerType === "dealer";
  // The payment was redirected: no questions or negotiation through the channel that redirected it. The one message is
  // for the business itself, through a contact the buyer finds on their own.
  if (has("pay-third-party") || has("msg-pay-third-party")) {
    const stock = m.hits.find((h) => /pay-third-party$/.test(h.id))?.reason.match(/stock #([A-Z0-9-]+)/)?.[1];
    const ref = stock ? `stock #${stock}` : l.vin ? `VIN ${l.vin}` : "the car's stock number or VIN";
    return [
      `Send this only through the ${dealer ? "dealership's" : "seller's"} own contact you look up yourself (its website or a directory), not as a reply to the message that changed the payment. Pay nothing until it's confirmed.`,
      "",
      `Hi, I'm buying the ${m.carName} (${ref}). I was asked to make the payment to someone other than ${dealer ? "the dealership" : "you"}, and not to call to confirm. Can you confirm who the payment should be made out to? I'll pay only ${dealer ? "the dealership" : "the person on the title"} directly, in person or at a bank.`,
    ].join("\n");
  }
  const c = m.checklist;
  const q: string[] = [];

  // Money asked for before the car is seen, or an inspection only after paying: no list of questions that reads like
  // negotiating. The one message is the safe way to see the car and the title first.
  if (m.hits.some((h) => SUSPECT_PAYMENT.test(h.id))) {
    return [
      "Don't send any money first. If they insist on payment before you've seen the car and the title, walk away.",
      "",
      `Hi, I'm interested in your ${m.carName}. I don't send money, a deposit or a gift card before I've seen the car and the title in person. Can I see it this week, with the title and your ID, and bring my mechanic? I'll pay at a bank once everything checks out.`,
    ].join("\n");
  }

  // The money facts that decide the price come first: what the ad leaves open, in the ad's own figures.
  q.push(...moneyQuestions(l));

  if (!l.vin || has("vin-invalid")) q.push("What's the full VIN? I'd like to run the free recall and title checks.");
  for (const k of (m.knownIssues ?? []).slice(0, 2)) {
    q.push(`This model year has a known issue (${k.title.toLowerCase()}, covered by ${k.label}). Was it fixed, and do you have the record?`);
  }
  const earlier = has("ad-miles-lower") && l.miles != null ? (l.earlierMiles ?? []).filter((e) => e.miles > l.miles!).sort((x, y) => y.miles - x.miles)[0] : undefined;
  if (earlier) {
    q.push(`The ad says the ${earlier.event} on ${earlier.date} recorded ${earlier.asGiven.toLocaleString("en-US")} ${earlier.unit === "km" ? "km" : "miles"}, more than the ${l.miles!.toLocaleString("en-US")} it shows now. Could you send that dated record, any other dated service records, and a photo of the odometer today?`);
  } else if (has("history-miles-lower") || has("history-rollback") || has("live-miles-lower")) {
    q.push("An earlier listing of this car showed different miles. Could you send a photo of the odometer today?");
  } else if (has("odometer-unknown")) {
    q.push("What does the title say about the mileage? Do you have service records that show past odometer readings?");
  } else if (has("mileage-low")) {
    q.push("The miles are very low for its age. Could you send a photo of the odometer today, and service records that show past readings?");
  }
  // A branded title the ad already admits: ask about the damage and the repair, not "is it clean?".
  const brand = m.hits.find((h) => h.id === "title-brand");
  if (brand) {
    q.push(`The ad says it has a ${brand.title.toLowerCase()}. What happened to it, what was repaired and by whom, and can you send the repair invoices and photos from before the repair?`);
  } else if (!dealer && c.titleInSellerName == null) {
    q.push("Is the title in your name, and is it clean (no salvage, rebuilt or flood brand)?");
  }
  const conflict = m.hits.find((h) => h.id === "model-conflict");
  if (conflict) q.push(`The listing and your description name different models (${conflict.title[0].toLowerCase()}${conflict.title.slice(1)}). Which is it? Could you send a photo of the VIN on the dashboard?`);
  const nearZero = m.hits.find((h) => h.id === "miles-near-zero");
  if (nearZero) q.push(`It's ${nearZero.title[0].toLowerCase()}${nearZero.title.slice(1)}. Is it a demo or loaner, and when did its factory warranty start?`);
  // The same VIN at another dealer: ask first whether this dealer still has it.
  if (has("history-moved") || has("history-two-sellers")) q.push("Do you still have this exact car (VIN in the ad)? I see another dealer listing the same VIN.");
  const problem = m.hits.find((h) => h.id === "seller-problem");
  if (problem) q.push(`The ad mentions ${problem.title.replace(/^Seller mentions a problem: /, "")}. Has a mechanic diagnosed it, and do you have a repair quote?`);
  if (has("auction")) q.push("Where was it bought at auction? Could you send the auction listing or its photos?");
  if (has("dealer-auction")) q.push("Why did it go to a dealer auction, and could you send the auction's condition report?");
  if (dealer) q.push(`Could you send the Carfax or AutoCheck report, and the out-the-door price with every fee${l.feeUnstated ? " listed in dollars (the ad adds fees without saying how much)" : ""}?`);
  if (c.anyAccidents == null && !has("accident-reported") && !has("live-accident")) q.push("Has it been in any accident, even a small one?");
  if (has("accident-reported") || has("live-accident")) {
    q.push(l.accidentOrDamage
      ? "The history summary says accident or damage reported: what happened, what was repaired, and do you have the repair invoices?"
      : "What was damaged in the accident, and do you have the repair invoice?");
  }
  if (m.batteryOver) q.push("It's past the hybrid battery warranty term. Do you have a recent hybrid battery health test, or can it be tested before I buy?");
  if (!dealer && c.lienOnTitle == null) q.push("Is there a loan on it? If so, which bank holds the title?");
  if (m.recallCount) q.push(`Have the recalls been done? There ${m.recallCount === 1 ? "is 1" : `are ${m.recallCount}`} for this model and year.`);
  if (m.breaksQuestion) q.push(m.breaksQuestion);
  else if (m.topComplaint) q.push(`Any problems with the ${m.topComplaint.toLowerCase()}? It's the most reported issue for this year.`);
  if (c.allowsInspection == null) q.push("Can my mechanic do a pre-purchase inspection before I buy?");
  q.push("Do you have the service records?");
  // A private seller's photo of the VIN next to a note shows they have the car right now. Never cut.
  const photo = dealer
    ? []
    : [
        m.phrase
          ? `Could you send a photo of the VIN sticker on the driver's door, next to a handwritten note saying "${m.phrase}"?`
          : "Could you send a photo of the VIN sticker on the driver's door, next to a note with today's date?",
      ];
  const asked = [...q.slice(0, MAX_QUESTIONS - photo.length), ...photo];

  // The ad's own total when it adds a dealer fee: "listed at $22,097 ($21,298 + $799 dealer fee)".
  const priced = l.price ? ` listed at ${priceWithFee(l)}` : "";
  return [
    `Hi, I'm interested in your ${m.carName}${priced}. Before I come to see it, could you tell me:`,
    "",
    ...asked.map((x, i) => `${i + 1}. ${x}`),
    "",
    "Thanks!",
  ].join("\n");
}
