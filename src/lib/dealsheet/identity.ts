/**
 * Which car and which seller a dealer's paper is for, and how two papers relate (overnight brief NIGHT-01). A
 * comparison of two papers only means something when they're quotes for the same car: a 2019 Fit's paper is not a
 * "$2,000 lower" revision of a 2021 RAV4's, and VinVerdict's made-up example is never a revision of the buyer's own.
 *
 *  - Different VINs, a year, make or model that disagree, or the example against a personal paper: a different
 *    vehicle. Never compared; the earlier paper stays as it was.
 *  - The same VIN from two different sellers: two offers, side by side, with neutral differences.
 *  - The same VIN and the same seller, or a link the buyer made ("an updated quote for the same car"): a revision,
 *    compared line by line.
 *  - Anything less certain (no VIN, a seller not named, a paper kept before this was stored): the buyer is asked.
 *    Never linked automatically.
 *
 * Pure. Reads only the paper's own text (the year, make and model line, a VIN that passes its check digit, and the
 * dealer's name on the first line or after "Dealer:").
 */

import { KNOWN_MAKES, modelNamed } from "@/lib/listing/parse";
import { checkVin } from "@/lib/vin";

export type PaperVehicle = { vin: string | null; year: number | null; make: string | null; model: string | null };
export type PaperIdentity = { vehicle: PaperVehicle; seller: string | null };

/** The made-up examples on /deal say so on their first line; an edited copy still does. */
export const SAMPLE_MARK = /\(a made-up example\)/i;
export const isSamplePaper = (text: string) => SAMPLE_MARK.test(text);

const MAKE_ALIASES: Record<string, string> = { chevy: "Chevrolet", vw: "Volkswagen", mercedes: "Mercedes-Benz", benz: "Mercedes-Benz" };
const makeOf = (word: string): string | null => {
  const w = word.toLowerCase();
  return KNOWN_MAKES.find((m) => m.toLowerCase() === w) ?? MAKE_ALIASES[w] ?? null;
};
const YEAR = String.raw`(19[89]\d|20[0-4]\d)`;
/** VINs on the paper that pass their check digit. */
const vinsOf = (text: string) => [...new Set(text.toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/g) ?? [])].filter((v) => /\d/.test(v) && /[A-Z]/.test(v) && checkVin(v).ok);

/** The first "2021 Toyota RAV4 XLE" on the paper (or "Year 2021 / Make Toyota / Model RAV4"). */
function vehicleOf(text: string): Omit<PaperVehicle, "vin"> {
  for (const m of text.matchAll(new RegExp(String.raw`\b${YEAR}\s+([A-Za-z][A-Za-z-]*(?:\s+[A-Za-z][A-Za-z-]*)?)\s*(.{0,30})`, "g"))) {
    const words = m[2].split(/\s+/);
    // Two-word makes first ("Land Rover"), then one word.
    const two = words.length > 1 ? makeOf(words.join(" ")) : null;
    const make = two ?? makeOf(words[0]);
    if (!make) continue;
    const rest = two ? m[3] : `${words.slice(1).join(" ")} ${m[3]}`;
    return { year: Number(m[1]), make, model: modelNamed(make, rest.trim()) };
  }
  const year = new RegExp(String.raw`\b(?:model\s+)?year\s*[:#]?\s*${YEAR}\b`, "i").exec(text)?.[1];
  const makeWord = /\bmake\s*[:#]?\s*([A-Za-z][A-Za-z-]*)/i.exec(text)?.[1];
  const make = makeWord ? makeOf(makeWord) : null;
  const modelWords = /\bmodel\s*[:#]?\s*([A-Za-z0-9][\w -]{0,30})/i.exec(text)?.[1];
  return { year: year ? Number(year) : null, make, model: make && modelWords ? modelNamed(make, modelWords) : null };
}

const DEALER_WORD = /\b(motors?|auto(?:s|motive|mall|plex)?|cars?|dealership|dealer|group|toyota|honda|lexus|acura|ford|chevrolet|nissan|hyundai|kia|mazda|subaru|volkswagen|jeep|dodge|chrysler|buick|gmc|cadillac|bmw|mercedes|audi)\b/i;
const tidySeller = (s: string) => s.toLowerCase().replace(/\b(inc|llc|ltd|co|corp)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** The dealer's name: after "Dealer:" or "Seller:", or the first line's name before " - " when it reads like a dealer's. */
function sellerOf(text: string): string | null {
  const labeled = /^\s*(?:dealer(?:ship)?|seller|sold by|selling dealer)\s*(?:name)?\s*[:#]\s*([^\n$]{2,60})$/im.exec(text)?.[1];
  if (labeled) return tidySeller(labeled) || null;
  const first = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const head = first.split(/\s+[-–—|]\s+/)[0];
  if (head.length > 60 || /\$|\d{3}/.test(head) || !DEALER_WORD.test(head)) return null;
  // A vehicle line isn't a dealer's name.
  if (new RegExp(String.raw`\b${YEAR}\b`).test(head)) return null;
  return tidySeller(head) || null;
}

/** The car and the dealer on a paper. `car` (the listing's "2021 Toyota RAV4") fills in a year, make or model the paper doesn't show. */
export function paperIdentity(text: string, car?: string | null): PaperIdentity {
  const vins = vinsOf(text);
  const own = vehicleOf(text);
  const fallback = car ? vehicleOf(car) : { year: null, make: null, model: null };
  return {
    // Two different VINs on one paper (a trade-in's, say): neither is taken as this car's.
    vehicle: { vin: vins.length === 1 ? vins[0] : null, year: own.year ?? fallback.year, make: own.make ?? fallback.make, model: own.model ?? fallback.model },
    seller: sellerOf(text),
  };
}

export type RelationKind = "revision" | "offers" | "different" | "ask";
export type Relation = { kind: RelationKind; why: string };
/** What the buyer answered to "Is this an updated quote for the same car?". */
export type Decision = "revision" | "offers";

type Side = { id: string; vehicle?: PaperVehicle | null; seller?: string | null; sample?: boolean; parent?: string | null };

const differ = <T>(a: T | null | undefined, b: T | null | undefined) => a != null && b != null && a !== b;

/** How the later paper relates to the earlier one: what may be compared, and how. */
export function relate(before: Side, after: Side, decision: Decision | null = null): Relation {
  if (!!before.sample !== !!after.sample) return { kind: "different", why: "One of these is VinVerdict's made-up example, the other your own paper." };
  const known = (v: PaperVehicle | null | undefined) => (v && (v.vin || v.year || v.make || v.model) ? v : null);
  const a = known(before.vehicle);
  const b = known(after.vehicle);
  if (differ(a?.vin, b?.vin)) return { kind: "different", why: "The papers show different VINs." };
  const clash = (["year", "make", "model"] as const).filter((k) => differ(a?.[k], b?.[k]));
  if (clash.length) {
    const name = (v: PaperVehicle) => [v.year, v.make, v.model].filter(Boolean).join(" ");
    return { kind: "different", why: `The earlier paper is for a ${name(a!)}, this one for a ${name(b!)}.` };
  }
  const sameVin = !!a?.vin && a.vin === b?.vin;
  if (sameVin && differ(before.seller, after.seller)) return { kind: "offers", why: "The same VIN, from two different sellers: two offers, side by side." };
  if (sameVin && before.seller && before.seller === after.seller) return { kind: "revision", why: "The same VIN and the same seller." };
  if (after.parent === before.id || decision === "revision") return { kind: "revision", why: "You said this is an updated quote for the same car." };
  if (decision === "offers") return { kind: "offers", why: "You chose to compare them as separate offers." };
  return {
    kind: "ask",
    why: sameVin
      ? "The same VIN, but the seller isn't named on both papers."
      : !a && !b ? "Neither paper shows which car it's for." : !a ? "The earlier paper was kept before VinVerdict noted which car a paper is for." : "Without a VIN on both papers, VinVerdict can't tell whether they're for the same car.",
  };
}
