/**
 * The one primary action on the first screen, chosen from the current decision state, highest stakes first:
 * money asked for before viewing, a VIN that doesn't match, disputed miles, a price that isn't the cash price, then
 * the verdict's own next step. Pure; the button only opens a section (nothing is sent for the buyer).
 */

import type { Level } from "@/lib/decision";

export type NextStep = { label: string; to: string; why: string | null };

const PAYMENT = /^(?:msg-)?(?:pay-gift-card|pay-wire|pay-app-upfront|deposit-first|inspection-after-payment)$/;
const VIN_MISMATCH = /^(?:msg-)?(?:vin-mismatch|proof-vin-mismatch)$/;
const MILES = /^(?:msg-story-miles|history-rollback|history-miles-lower|live-miles-lower|proof-odometer|proof-miles-lower|ad-miles-lower)$/;
const DIVERTED = /^(?:msg-)?pay-third-party$/;

export function nextStep(i: {
  level: Level;
  hitIds: readonly string[];
  /** The ad's price isn't the cash price (a balance after a required down, required products, financing only). */
  priceUnclear: boolean;
  /** No asking price at all. */
  priceMissing: boolean;
  /** The ad gives two prices (or a range) for the car rather than a conditional one: the reason says so. */
  priceConflict?: boolean;
  dealer: boolean;
  /** The seller area alone is at Stop (a refused inspection, a curbstoner). */
  sellerStop: boolean;
  /** A history report has been read on this page. */
  historyRead: boolean;
}): NextStep {
  const who = i.dealer ? "dealer" : "seller";
  // Payment redirected to someone else: the next step is an independent check with the business, never a reply to the
  // message that redirected it (a reassuring answer from the same channel proves nothing).
  if (i.hitIds.some((id) => DIVERTED.test(id))) {
    return { label: "Pause payment: confirm independently", to: "ask-seller", why: `The payment was redirected away from the ${who}. Call the business on a number you look up yourself, quoting the stock number or VIN.` };
  }
  if (i.hitIds.some((id) => PAYMENT.test(id))) {
    return { label: "Don't pay: see a safe reply", to: "ask-seller", why: "They want money before you've seen the car." };
  }
  if (i.hitIds.some((id) => VIN_MISMATCH.test(id))) {
    return { label: "Check which car this is", to: "row-vehicle", why: "A VIN here doesn't match the ad's car." };
  }
  if (i.hitIds.some((id) => MILES.test(id))) {
    // An earlier dated reading above today's: the dated records settle it, not another photo of today's odometer.
    if (i.hitIds.includes("ad-miles-lower")) return { label: "Ask for the dated mileage records", to: "ask-seller", why: "An earlier dated reading is higher than today's, so pricing is paused." };
    return { label: "Request an odometer photo", to: "ask-seller", why: "The miles are disputed, so pricing is paused." };
  }
  if (i.priceUnclear) {
    return { label: "Request an itemized quote", to: "ask-seller", why: i.priceConflict ? "The ad doesn't give one clear price for this car." : "The advertised price isn't the cash price." };
  }
  // Nothing material in the way: the history report first, then the inspection.
  if (i.level === "investigate") return i.historyRead ? { label: "Plan the inspection", to: "before-you-buy", why: null } : { label: "Get the history report", to: "history-report", why: null };
  if (i.level === "thin" || i.priceMissing) return { label: `Ask the ${who} for the VIN and price`, to: "ask-seller", why: null };
  if (i.level === "stop" && i.sellerStop) return { label: `What to tell the ${who}`, to: "ask-seller", why: null };
  return { label: `Message the ${who}`, to: "ask-seller", why: null };
}

/** What the first screen showed, for "what changed since the last message". */
export type Snapshot = {
  level: Level;
  title: string;
  /** "the ad says 98,000 mi; the seller says 198,000 mi" while the miles are disputed, else null. */
  dispute: string | null;
  /** The seller-reported total when a required charge was said to be removed, and the ad's total. */
  revised: number | null;
  total: number | null;
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * A short note after a consequential change, or null. A simple correction (a new price, a ZIP) changes no level, hold
 * or scenario, so it gets no note: the chat's own acknowledgment covers it.
 */
export function changeNote(before: Snapshot, after: Snapshot): { title: string; text: string } | null {
  if (!before.dispute && after.dispute) {
    const m = /^the ad says ([^;]+); the seller says (.+)$/.exec(after.dispute);
    const d = m ? `The seller reports ${m[2]}. The ad says ${m[1]}` : after.dispute.charAt(0).toUpperCase() + after.dispute.slice(1);
    return { title: "Pricing paused", text: `${d}. The fair price and offer are hidden until the real reading is confirmed.` };
  }
  if (before.dispute && !after.dispute) return { title: "Pricing back", text: "The mileage dispute is gone, so the estimate and offer are shown again." };
  if (after.revised != null && after.revised !== before.revised && after.total != null) {
    return { title: "Seller-reported price", text: `${usd(after.revised)} before tax and registration if the seller confirms the removal in writing. The ad's ${usd(after.total)} stays until then.` };
  }
  if (before.revised != null && after.revised == null && after.total != null) return { title: "Back to the ad's price", text: `${usd(after.total)} before tax and registration, as the ad states it.` };
  if (before.level !== after.level) return { title: after.title, text: `Was: ${before.title}.` };
  return null;
}
