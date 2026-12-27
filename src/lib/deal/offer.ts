/**
 * The Deal finder's negotiation side, read from the ad's own words: whether the price already includes the dealer's
 * fees, which extras the ad leaves out of the price (to refuse), how long it has sat and how far it has dropped
 * (leverage), the searches to find more cars like it, and a message to the dealer. Pure.
 */

import type { RankedCar } from "./rank";

/** A price that isn't the asking price: a fee in the total, or out the door, is still on top of what the ad asks. */
export const TOTAL_PRICE = /\b(?:out[- ]the[- ]door|otd|total|final|drive[- ]?(?:away|off|out|home)|walk[- ]?out|all[- ]?in)\b/i;

/** Whether a sentence is about such a price: it says so, or it's "That price includes…" right after one that does. */
export const aboutTotal = (s: string, before = "") => TOTAL_PRICE.test(s) || (/^\W*(?:that|this|it|which|the price)\b/i.test(s) && TOTAL_PRICE.test(before));

/**
 * "Price includes fees" (CarGurus), "includes all dealer fees", "price includes all costs … except …", and a price's
 * own footnote line "*Includes Dealer Fees" (dealer sites). Not Autotrader's "Estimate includes dealer fees: $799",
 * which is a payment estimate adding a fee the price leaves out. TrueCar's card line "Dealer fees/add-ons included"
 * (since May 2026 its advertised prices carry the dealer's mandatory fees, doc and prep fees included). Never from a
 * sentence about the total or the out-the-door price: that isn't the price the ad asks.
 */
export function feesIncluded(text: string): boolean {
  return FEES_IN.test(text) && text.split(/\n+|(?<=[.!?])\s+/).some((s, k, all) => FEES_IN.test(s) && !aboutTotal(s, all[k - 1]));
}
/** Fees said to be in some price, the out-the-door one included: words an older reading took for the asking price's. */
export const saysFeesIn = (text: string) => FEES_IN.test(text);
const FEES_IN = /\bprice includes (?:all )?(?:dealer |doc(?:umentation)? )?fees\b|\bincludes all (?:dealer |doc(?:umentation)? )?fees\b|\bprice includes all costs\b|(?:^|\*)[ \t]*includes (?:all )?dealer fees\b(?![ \t]*:)|^[ \t]*dealer fees(?:\/add-ons)? included[ \t]*$/im;

// Extras dealers add at signing that a buyer can refuse (not taxes or the state's own fees).
const ADD_ONS: [RegExp, string][] = [
  [/theft (?:protection|deterrent|package)|anti-?theft|etch(?:ing)?/i, "theft protection / VIN etching"],
  [/nitrogen/i, "nitrogen-filled tires"],
  [/paint (?:protection|sealant)|fabric protection|interior protection|ceramic coating|appearance (?:package|protection)/i, "paint or fabric protection"],
  [/reconditioning|recon fee|certification fee|dealer prep|prep fee/i, "reconditioning or prep fee"],
  [/gap\b|service contract|extended warranty|maintenance plan|tire (?:and|&) wheel/i, "warranty, GAP or service plans"],
  [/market adjustment|addendum|add-?ons?/i, "dealer add-ons or market adjustment"],
];

/** Extras the ad names as not included in its price ("except for licensing costs, registration fees, theft protection…"). */
export function excludedAddOns(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b(?:except(?: for)?|excludes?|excluding|not included:?|plus)\b([^.]{0,220})/gi)) {
    for (const [re, name] of ADD_ONS) if (re.test(m[1])) found.add(name);
  }
  return [...found];
}

/** How long it has been listed and how much it has dropped, in the ad's own words. */
export function leverage(text: string): { days: number | null; dropped: number | null } {
  const days = [...text.matchAll(/\b(\d{1,4}) days? (?:at this dealership|on (?:cargurus|the market|market|the lot|lot|cars\.com|autotrader)|listed)\b|\blisted (\d{1,4}) days? ago\b/gi)].map((m) => Number(m[1] ?? m[2]));
  const drop = /\bprice (?:went down|dropped|decreased|reduced|cut)(?: by)?:? \$\s?(\d{1,3}(?:,\d{3})*)/i.exec(text) ?? /\$\s?(\d{1,3}(?:,\d{3})*) price (?:drop|cut|reduction)\b/i.exec(text);
  return { days: days.length ? Math.max(...days) : null, dropped: drop ? Number(drop[1].replace(/,/g, "")) : null };
}

/**
 * The listing site's own deal rating, as the ad shows it ("Great Deal · $2,429 below market" on CarGurus,
 * "$1,200 below market" on Cars.com): a second opinion quoted as the site's word, never as VinVerdict's.
 */
export function siteRating(text: string, price: number | null): { label: string | null; diff: number | null; marketValue: number | null } | null {
  const m = /\$\s?(\d{1,3}(?:,\d{3})*) (below|above|under|over) (?:market|the market|average|imv)\b/i.exec(text);
  const label = /\b(great deal|good deal|fair deal|high price|overpriced|no price analysis)\b/i.exec(text)?.[1] ?? null;
  if (!m && !label) return null;
  const diff = m ? Number(m[1].replace(/,/g, "")) * (/below|under/i.test(m[2]) ? -1 : 1) : null;
  return {
    label: label ? label.replace(/\b\w/g, (c) => c.toUpperCase()) : null,
    diff,
    marketValue: diff != null && price != null ? price - diff : null,
  };
}

export type FindLinks = { site: string; href: string; note: string }[];

/** A make or model as Cars.com writes it in a search address ("CR-V" → "cr_v", "Land Rover" → "land_rover"). */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Searches for more cars like it, already filtered (nationwide where the site allows it). */
export function findLinks(c: { year: number; make: string; model: string; hybrid: boolean | null; miles: number; maxPrice: number }): FindLinks {
  const model = `${c.model}${c.hybrid ? " Hybrid" : ""}`;
  const lowMiles = Math.max(0, c.miles - 15_000);
  const highMiles = c.miles + 15_000;
  const at = new URL("https://www.autotempest.com/results");
  at.searchParams.set("make", c.make.toLowerCase());
  at.searchParams.set("model", c.model.toLowerCase());
  at.searchParams.set("minyear", String(c.year));
  at.searchParams.set("maxyear", String(c.year));
  at.searchParams.set("maxmiles", String(highMiles));
  at.searchParams.set("maxprice", String(c.maxPrice));
  if (c.hybrid) at.searchParams.set("keywords", "hybrid");
  const fb = new URL("https://www.facebook.com/marketplace/search/");
  fb.searchParams.set("query", `${c.year} ${c.make} ${model}`);
  fb.searchParams.set("minYear", String(c.year));
  fb.searchParams.set("maxYear", String(c.year));
  fb.searchParams.set("minMileage", String(lowMiles));
  fb.searchParams.set("maxMileage", String(highMiles));
  fb.searchParams.set("maxPrice", String(c.maxPrice));
  return [
    { site: "AutoTempest", href: at.toString(), note: "Many sites at once (Carvana, Cars.com, Autotrader, eBay…): the fastest page to Collect from" },
    { site: "Facebook Marketplace", href: fb.toString(), note: "Near your Facebook location; widen the distance on Facebook for more" },
    { site: "Craigslist (pick your area)", href: "https://www.craigslist.org/about/sites#US", note: "Then search cars+trucks for the same words, with title status: clean" },
    // CarGurus's search addresses use its own model codes (a keyword address returns raw data, checked 2026-12-05).
    { site: "CarGurus", href: "https://www.cargurus.com/", note: `Search "${c.year} ${c.make} ${model}": dealer deal ratings and price history` },
    // Cars.com's keyword search shows almost nothing; its make/model codes work ("toyota-camry_hybrid", "honda-cr_v"),
    // checked in a browser 2026-12-05. Scroll the page so the cars load before using the Collect bookmark.
    { site: "Cars.com", href: `https://www.cars.com/shopping/results/?stock_type=used&makes[]=${slug(c.make)}&models[]=${slug(c.make)}-${slug(c.model)}${c.hybrid ? "_hybrid" : ""}&year_min=${c.year}&year_max=${c.year}&mileage_max=${highMiles}&maximum_distance=all`, note: "Every dealer in the US; scroll so all the cars load" },
  ];
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** A message to the dealer: the offer as an out-the-door number, backed by similar cars and the ad's own history. */
export function dealerMessage(o: {
  car: string;
  vinTail: string | null;
  offerOtd: number;
  offerPrice: number;
  evidence: RankedCar[];
  addOns: string[];
  days: number | null;
  dropped: number | null;
  /** A private seller: an offer on the price (the buyer pays tax and fees at the DMV), no buyer's order. */
  privateSeller?: boolean;
}): string {
  const lines = [
    `Hi, I'm interested in the ${o.car}${o.vinTail ? ` (VIN ending ${o.vinTail})` : ""} and ready to buy this week.`,
    o.privateSeller
      ? `I can offer ${money(o.offerPrice)}, paid at a bank once I've seen the car and the title in your name.`
      : `I can do ${money(o.offerOtd)} out the door: that's ${money(o.offerPrice)} for the car plus the state's tax, title and registration, with no add-ons${o.addOns.length ? ` (no ${o.addOns.join(", ")})` : ""}.`,
  ];
  if (!o.evidence.length) {
    lines.push(o.privateSeller ? "From what's listed across the US, yours is already one of the cheapest, so that's close to your price." : "From what's listed across the US, yours is already one of the cheapest, so I'm not asking for a lower price: just that out-the-door total, with nothing added.");
  } else {
    lines.push("Similar cars listed right now, for less:");
    for (const c of o.evidence.slice(0, 3)) lines.push(`- ${[c.year, c.make, c.model, c.hybrid ? "Hybrid" : null, c.trim].filter(Boolean).join(" ")}, ${c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "miles not listed"}, ${money(c.price)}${c.city ? ` (${c.city}${c.state ? `, ${c.state}` : ""})` : ""}: ${c.url}`);
  }
  if (o.days && o.days >= 30) lines.push(`It's been listed ${o.days} days${o.dropped ? ` and already dropped ${money(o.dropped)}` : ""}.`);
  lines.push(o.privateSeller ? "If that works, when could I see it? I'd like my mechanic to look at it before we finish." : "If that works, please send a buyer's order with the out-the-door total and I'll come in to sign.");
  return lines.join("\n");
}
