/**
 * VinVerdict's free check of a found listing's own words (the same scam rules as pasting it), as one input to the shared
 * decision (lib/searches/eligibility `decide`). It used to run on the run card alone, after the decision, so a car it
 * took off that card could still be a pick on the board and the phone. Pure: no request, nothing paid.
 */
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { parseListing } from "@/lib/listing/parse";
import type { RuleHit } from "@/lib/scam/rules";
import { buildVerdict } from "@/lib/verdict";
import { checkText } from "./check-text";
import type { Reviewed } from "./review";

/** Findings said elsewhere on the card, or not about this car being unsafe to consider. */
export const NOT_SERIOUS = new Set(["no-vin", "no-price", "manual", "accident-unknown"]);

export type ListingCheck = {
  /** Serious findings: any one takes the car out everywhere. */
  serious: string[];
  /** The words report an accident or damage: judged with the car's other history, not here. */
  accident: boolean;
};

/** Every finding in the listing's words, with NHTSA's decode of its VIN when there is one. */
export function listingHits(r: Pick<Reviewed, "car" | "price" | "url">, decoded: DecodedVin | null): RuleHit[] {
  const text = checkText(r);
  return buildVerdict({ text, listing: parseListing(text), decoded }, {}).hits;
}

/** Judged on their own by the decision: an accident with the car's other history, a mistyped VIN by NHTSA's match (a pick needs it). */
const JUDGED_APART = new Set(["accident-reported", "vin-invalid"]);

/**
 * Answers already worked out, by everything they're worked out from: the words, NHTSA's decode, and the day (a car's age
 * is in the rules). The same words were read again for every car on every look at the board (2026-12-26). The oldest go first.
 */
const known = new Map<string, ListingCheck>();
const KEEP = 3_000;

/** The check's answer, or null when it couldn't run: then the car isn't complete, and never passed. */
export function listingCheck(r: Pick<Reviewed, "car" | "price" | "url">, decoded: DecodedVin | null = null): ListingCheck | null {
  try {
    const key = JSON.stringify([new Date().toDateString(), decoded, checkText(r)]);
    const before = known.get(key);
    if (before) return before;
    const hide = listingHits(r, decoded).filter((h) => h.action === "hide" && !NOT_SERIOUS.has(h.id));
    const answer = { serious: hide.filter((h) => !JUDGED_APART.has(h.id)).map((h) => h.title), accident: hide.some((h) => h.id === "accident-reported") };
    if (known.size >= KEEP) known.delete(known.keys().next().value!);
    known.set(key, answer);
    return answer;
  } catch (e) {
    console.error("listing check", r.url.slice(0, 80), String(e).slice(0, 160));
    return null;
  }
}
