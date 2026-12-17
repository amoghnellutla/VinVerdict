/** Small display helpers shared by pages. */

import type { Unsure, UnsureField } from "@/lib/listing/parse";

export const usd = (n: number | null | undefined) => (n == null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`);
/** The dealer's own fee the ad adds on top of its price (Autotrader: "Listing Price $21,298 / Dealer Fee + $799 / Total Price $22,097"), or 0. */
export const dealerFee = (l: { docFee?: number | null; sellerType: string }) => (l.sellerType === "dealer" && l.docFee && l.docFee > 0 ? l.docFee : 0);

/** The price the way the ad totals it: "$22,097 ($21,298 + $799 dealer fee)", or just "$21,298" with no fee. Null with no price. */
export function priceWithFee(l: { price: number | null; docFee?: number | null; sellerType: string }): string | null {
  return l.price == null ? null : usdWithFee(l.price, dealerFee(l));
}

/** A saved price and its dealer fee: "$22,097 ($21,298 + $799 dealer fee)", "$21,298", or "—". */
export const usdWithFee = (price: number | null | undefined, fee?: number | null) =>
  price == null ? "—" : fee && fee > 0 ? `${usd(price + fee)} (${usd(price)} + ${usd(fee)} dealer fee)` : usd(price);

export const mi = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n).toLocaleString("en-US")} mi`);

/**
 * What the ad says for a fact it gives two answers for ("$15,990 or $14,990"), or null when it doesn't.
 * Shown instead of a guess wherever that fact appears.
 */
export function adSays(l: { unsure?: Unsure[] }, field: UnsureField): string | null {
  const u = l.unsure?.find((x) => x.field === field);
  if (!u || !u.values.length) return null;
  // The seller's readings aren't the ad's: only the ad's own figure.
  if (u.said?.length) return field === "miles" ? mi(Number(u.values[0])) : String(u.values[0]);
  const vals = u.values.map((v) => (typeof v === "number" ? (field === "price" ? usd(v) : field === "miles" ? mi(v) : String(v)) : v));
  return vals.length === 1 ? vals[0] : `${vals.slice(0, -1).join(", ")} or ${vals[vals.length - 1]}`;
}

/** "the ad says 98,000 mi; the seller says 198,000 mi, then 148,000 mi", when the seller disputes the ad, or null. */
export function disputeLine(l: { unsure?: Unsure[] }, field: UnsureField): string | null {
  const u = l.unsure?.find((x) => x.field === field);
  if (!u?.said?.length) return null;
  const show = (v: number | string) => (typeof v === "number" ? (field === "price" ? usd(v) : field === "miles" ? mi(v) : String(v)) : v);
  return `the ad says ${show(u.values[0])}; the seller says ${u.said.map(show).join(", then ")}`;
}

/** "Not sure: the ad shows $15,990 or $14,990" ("Disputed: the ad says …; the seller says …"), or null. */
export const notSure = (l: { unsure?: Unsure[] }, field: UnsureField) => {
  const dispute = disputeLine(l, field);
  if (dispute) return `Disputed: ${dispute}`;
  const said = adSays(l, field);
  return said ? `Not sure: the ad shows ${said}` : null;
};
/** The fuel economy shown: the EPA's when the lookup answered, else the listing's own figure, said to be the listing's. */
export function mpgLine(fuel: { mpg: string } | null, l: { adMpg?: { city: number; hwy: number } | null }): string | null {
  return fuel ? `${fuel.mpg} (EPA)` : l.adMpg ? `${l.adMpg.city} city / ${l.adMpg.hwy} highway MPG (the listing's figure)` : null;
}
export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// Saved cars keep the rule engine's verdict; these labels match the result page's wording, and never say "safe".
/** Makes whose usual spelling isn't plain title case ("BMW", not "Bmw"; "McLaren"). */
const MAKE_SPELLING: Record<string, string> = { bmw: "BMW", gmc: "GMC", mini: "MINI", mclaren: "McLaren", "mclaren automotive": "McLaren" };

/** A make as people write it, from NHTSA's capitals ("LAND ROVER" → "Land Rover", "BMW" stays "BMW"). */
export function makeName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const k = raw.trim().toLowerCase();
  return MAKE_SPELLING[k] ?? k.replace(/(^|[\s-])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());
}

export const VERDICT_TEXT = { hide: "Serious warning", verify: "Verify in person", caution: "Check with the seller", clear: "Nothing found so far" } as const;
export const VERDICT_TAG = { hide: "bg-bad-soft text-bad", verify: "bg-warn-soft text-warn", caution: "bg-warn-soft text-warn", clear: "bg-surface-muted text-foreground" } as const;
