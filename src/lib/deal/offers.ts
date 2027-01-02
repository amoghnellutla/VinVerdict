/**
 * One car's offers side by side (2026-12-26, a 2017 Accord Hybrid at $11,966 on the dealer's site and $12,861 on TrueCar).
 * Each offer keeps its own terms: what it asks, what its page puts on top, what it says it already includes, its
 * conditions and its dates. Offers are only compared once each is on the same money, the price before tax and
 * registration. They are never averaged, neither is called the real one, and what's left between them is a question for
 * the seller, never a named fee. The order they were read in changes nothing. Pure.
 */
import { STATES } from "@/lib/geo/zip";
import { isDealerFee, offerDates, type PriceTerms } from "./price-terms";
import { byStateWords } from "./page-fee";
import { LEAST } from "@/lib/searches/real-price";
import type { MarketCar } from "./market";

export type Side = {
  price: number;
  site: string;
  url: string | null;
  /** The page says the dealer's fees are already in its price: nothing is added to it. */
  feesIncluded: boolean;
  private: boolean;
  /** Where this offer sells the car. */
  state: string | null;
  /** The dealer's fee it states in dollars. A state's legal maximum isn't one. */
  fee: number | null;
  /** Other charges it requires on top. */
  charges: { label: string; amount: number }[];
  /** Before tax and registration, when everything it adds is stated; else null. */
  total: number | null;
  /** When it was read, in words. */
  seen: string | null;
  terms: PriceTerms | null;
  /** Read by him and pasted, not by a search. */
  pasted?: true;
};

const usd = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const stateName = (s: string) => (STATES as Record<string, string>)[s.toUpperCase()] ?? s;

/**
 * An advertised number that came down by exactly what the listing now adds on top (its fee, a required charge, or all of
 * them): the same money moved out of the price, so never called a price drop.
 */
export function feeMoved(c: Pick<MarketCar, "seller" | "fee" | "feesIncluded" | "priceTerms">, was: number, now: number): boolean {
  if (now >= was || c.feesIncluded === true) return false;
  const fee = c.seller !== "private" && c.fee?.amount && c.fee.source !== "cap" && c.fee.source !== "included" ? c.fee.amount : 0;
  const charges = (c.priceTerms?.charges ?? []).filter((x) => !fee || !isDealerFee(x.label)).map((x) => x.amount);
  return [fee, ...charges, charges.reduce((a, b) => a + b, fee)].some((x) => x > 0 && Math.abs(was - now - x) <= 1);
}

/**
 * A lower number that isn't a price drop: a fee moved out of the price, or one of the two was never the car's price
 * (lib/searches/real-price: an ad that showed $15,900 and now shows its $895 down payment).
 */
export const notADrop = (c: Parameters<typeof feeMoved>[0], was: number, now: number): boolean => now < LEAST * was || feeMoved(c, was, now);

/** An offer from a found listing. */
export function sideOf(x: { price: number; url: string; car: MarketCar }, site: string, seen: string | null): Side {
  const c = x.car;
  const fee = c.feesIncluded !== true && c.seller !== "private" && c.fee?.amount != null && c.fee.source !== "cap" && c.fee.source !== "included" ? c.fee.amount : null;
  const charges = c.feesIncluded === true ? [] : (c.priceTerms?.charges ?? []).filter((y) => fee == null || !isDealerFee(y.label));
  const base = c.feesIncluded === true || c.seller === "private" || fee != null;
  return {
    price: x.price, site, url: x.url, feesIncluded: c.feesIncluded === true, private: c.seller === "private", state: c.state ?? null, fee, charges,
    total: base ? x.price + (fee ?? 0) + charges.reduce((s, y) => s + y.amount, 0) : null, seen, terms: c.priceTerms ?? null,
  };
}

/** What it costs as far as its page says: the total, or its price when what it adds isn't known. */
export const knownCost = (s: Pick<Side, "price" | "total">) => s.total ?? s.price;

/** Why an advertised price can't be taken as the cash price today, from the page's own words; null when nothing says so. */
export function offerDoubt(t: PriceTerms | null | undefined, now: Date): string | null {
  if (!t) return null;
  if (t.condition) return `The advertised price needs ${t.condition}`;
  const dates = offerDates(t, now);
  if (dates === "ended") return `The page's own date for this price has passed (${dateWords(t)})`;
  if (dates === "conflict") return `The page gives dates for this price that disagree (${dateWords(t)})`;
  return t.promo && t.maybe ? `The page's discount may need ${t.maybe}` : null;
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dateWords = (t: PriceTerms) => (t.dates ?? []).map((d) => (d.from && d.to && d.from !== d.to ? `${day(d.from)} to ${day(d.to)}` : day((d.to ?? d.from)!))).join("; ");

const NAMES: Record<string, string> = {
  "truecar.com": "TrueCar", "cargurus.com": "CarGurus", "cars.com": "Cars.com", "autotrader.com": "Autotrader", "edmunds.com": "Edmunds", "carfax.com": "Carfax", "autolist.com": "Autolist",
  "carsforsale.com": "Carsforsale.com", "kbb.com": "Kelley Blue Book", "iseecars.com": "iSeeCars", "autotempest.com": "AutoTempest", "carvana.com": "Carvana", "carmax.com": "CarMax", "capitalone.com": "Capital One",
  "facebook.com": "Facebook", "offerup.com": "OfferUp", "ebay.com": "eBay", "craigslist.org": "Craigslist",
};
const marketName = (site: string) => Object.entries(NAMES).find(([k]) => site === k || site.endsWith(`.${k}`))?.[1] ?? null;
/** On the seller's own site: the one place its fee and its conditions are its own words. */
const ownSite = (s: Side) => !marketName(s.site) && !s.private;

/** The dealer's own site first, then by site name and price: never by which was read first, or which is cheaper. */
export const inOrder = (sides: Side[]): Side[] =>
  [...sides].sort((a, b) => Number(ownSite(b)) - Number(ownSite(a)) || (a.site < b.site ? -1 : a.site > b.site ? 1 : a.price - b.price || knownCost(a) - knownCost(b)));

export type PriceCard = {
  /** "Confirm the cash price before traveling." */
  head: string;
  /** "Dealer estimate $12,965 before tax and registration. TrueCar shows $12,861 with dealer fees included." */
  estimate: string;
  /** "The internet discount has conditions. The two prices differ by $104." */
  why: string;
  ask: string;
  /** The arithmetic, when each was read, the restrictions and the links, for one section that opens. */
  rows: { label: string; value: string; href?: string }[];
  /** For the message to the seller: what each shows, and what to confirm. */
  shows: string;
  confirm: string | null;
};

const feeName = (s: Side) => (s.terms?.feeByState && s.state ? `${stateName(s.state)} dealer fee` : "dealer fee");
const feeUnknown = (s: Side) => (s.terms?.feeByState && s.fee == null ? `its fee depends on where the car is sold (${byStateWords(s.terms.feeByState)})` : "its dealer fee isn't stated");

function says(s: Side, first: boolean): string {
  const name = marketName(s.site);
  if (s.private) return `${name ?? s.site} shows ${usd(s.price)}, a private sale.`;
  if (s.feesIncluded) return `${name ?? "The dealer's site"} shows ${usd(s.price)} with dealer fees included.`;
  if (s.total == null) return `${name ?? "The dealer's site"} shows ${usd(s.price)}; ${feeUnknown(s)}.`;
  return !name && first ? `Dealer estimate ${usd(s.total)} before tax and registration.` : `${name ?? s.site} comes to ${usd(s.total)} before tax and registration.`;
}

/** "$13,966 less the $2,000 internet discount = $11,966. + $999 Virginia dealer fee = $12,965". */
function arithmetic(s: Side): string {
  const p = s.terms?.promo;
  const lead = p && p.price === s.price ? `${usd(p.from)} less the ${usd(p.off)} ${p.label ?? "discount"} = ${usd(s.price)} (the discount is already taken off)` : usd(s.price);
  if (s.private) return `${lead}, a private sale: no dealer fee`;
  if (s.feesIncluded) return `${lead} with dealer fees included: nothing is added`;
  const adds = [...(s.fee != null ? [`${usd(s.fee)} ${feeName(s)}`] : []), ...s.charges.map((c) => `${usd(c.amount)} ${c.label}`)];
  if (s.total == null) return `${lead}${adds.length ? ` + ${adds.join(" + ")}` : ""}; ${feeUnknown(s)}`;
  return adds.length ? `${lead} + ${adds.join(" + ")} = ${usd(s.total)}` : lead;
}

/** What the page asks for in return for its price, each as a sentence. */
function restrictions(s: Side, now: Date): string[] {
  const t = s.terms;
  if (!t) return [];
  const dates = offerDates(t, now);
  return [
    t.condition ? `The price needs ${t.condition}` : null,
    t.maybe ? `The page says some cars or offers need ${t.maybe}: ask if this one does` : null,
    dates === "ended" ? `The page dates the price ${dateWords(t)}. That has passed, and reading the page again doesn't renew it`
      : dates === "conflict" ? `The page gives dates that disagree: ${dateWords(t)}`
      : dates === "current" && t.dates?.length ? `The page dates the price ${dateWords(t)}` : null,
  ].filter((x) => x != null);
}

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");

/** The card for a price that isn't settled. `open`: this car's offers, any order. `held`: why the price has no rating. */
export function priceCard(open: Side[], now: Date, held: string | null): PriceCard {
  const sides = inOrder(open);
  const discount = sides.find((s) => s.terms?.promo && offerDoubt(s.terms, now));
  const doubted = discount ?? sides.find((s) => offerDoubt(s.terms, now));
  const totals = sides.map((s) => s.total);
  const known = totals.every((t) => t != null);
  const [lo, hi] = [Math.min(...sides.map(knownCost)), Math.max(...sides.map(knownCost))];
  const gap = Math.round((hi - lo) * 100) / 100;
  const spread = sides.length < 2 ? null
    : !known ? "The prices can't be compared until every fee is known."
      : gap === 0 ? null : sides.length === 2 ? `The two prices differ by ${usd(gap)}.` : `The prices run from ${usd(lo)} to ${usd(hi)}, ${usd(gap)} apart.`;
  const doubt = !doubted ? null
    : doubted.terms?.condition || doubted.terms?.maybe ? `The ${discount ? discount.terms!.promo!.label ?? "discount" : "advertised price"} has conditions.` : `${offerDoubt(doubted.terms, now)}.`;
  const rows: PriceCard["rows"] = sides.flatMap((s) => {
    const label = marketName(s.site) ?? (s.private ? s.site : `The dealer's site (${s.site})`);
    const seen = s.seen ? `. ${s.pasted ? "Pasted by you" : "Read"} ${s.seen}` : "";
    const limits = restrictions(s, now);
    const others = Object.fromEntries(Object.entries(s.terms?.feeByState ?? {}).filter(([k]) => s.fee != null && k !== s.state?.toUpperCase()));
    return [
      { label, value: `${arithmetic(s)}${seen}`, ...(s.url ? { href: s.url } : {}) },
      ...(limits.length ? [{ label: "Its conditions", value: `${limits.join(". ")}.` }] : []),
      ...(Object.keys(others).length ? [{ label: "Fee not used", value: `The page also lists ${byStateWords(others)}. This car is sold in ${stateName(s.state!)}.` }] : []),
    ];
  });
  if (known && gap > 0) rows.push({ label: "The difference", value: `${usd(hi)} less ${usd(lo)} = ${usd(gap)}. No page explains it, so it isn't put down to any fee.` });
  if (held) rows.push({ label: "Price rating", value: held });
  const shown = sides.map((s) => {
    const name = marketName(s.site) ?? "your site";
    return `${name} shows ${usd(s.price)}${s.feesIncluded ? " including dealer fees" : s.private ? "" : s.fee != null ? ` plus the ${usd(s.fee)} ${feeName(s)}` : ", with the dealer fee not stated"}`;
  });
  const shows = `${list(shown).replace(/ and (?=[^,]* shows )/, ", and ")}.`;
  return {
    head: "Confirm the cash price before traveling.",
    estimate: sides.slice(0, 3).map((s, k) => says(s, k === 0)).join(" "),
    why: [doubt, spread].filter(Boolean).join(" "),
    ask: "Ask for a written quote",
    rows,
    shows: shows[0].toUpperCase() + shows.slice(1),
    confirm: doubted ? `whether the ${doubted.terms?.promo ? "discount" : "price"} requires financing, a trade-in or a printed page${offerDates(doubted.terms, now) === "ended" ? ", and still applies" : ""}` : null,
  };
}

/** Whether plausible prices for one car fall on both sides of a line that matters, as the sentence that says so. */
export function ratingHeld(sides: Side[], now: Date, lines: { budget?: number | null; typical?: number | null; cuts?: number[] | null }): string | null {
  const between = (costs: number[], hiWords = "") => {
    const [lo, hi] = [Math.min(...costs), Math.max(...costs)];
    const over = (n: number | null | undefined) => n != null && n > 0 && lo <= n && hi > n;
    const top = `${usd(hi)}${hiWords}`;
    if (over(lines.budget)) return `On hold: ${usd(lo)} is within your ${usd(lines.budget!)} limit and ${top} isn't.`;
    if (over(lines.typical)) return `On hold: ${usd(lo)} and ${top} fall on either side of a typical price.`;
    return lines.cuts?.some(over) ? `On hold: ${usd(lo)} and ${top} would get different ratings.` : null;
  };
  const costs = sides.map(knownCost);
  // Then what it would cost without a discount that may not apply.
  const without = sides.flatMap((s) => (s.terms?.promo && offerDoubt(s.terms, now) ? [knownCost(s) + s.terms.promo.off] : []));
  return between(costs) ?? (without.length ? between([...costs, ...without], " without the discount") : null);
}
