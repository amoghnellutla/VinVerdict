/**
 * The "Collect" bookmark: on a search results page the buyer has open (Facebook Marketplace, Craigslist, CarGurus,
 * Cars.com, Autotrader, CarMax, Carvana…), one click reads every listing card on the page, in the buyer's own
 * browser, and hands them to VinVerdict's Deal finder in the URL fragment (never sent to any server). It's the same
 * as the buyer copying each card by hand: no server visits those sites, nothing runs automatically, and it reads
 * only the page the buyer is looking at.
 *
 * Pure and browser-safe, apart from the bookmark's own code (a string).
 */

import { alwaysHybrid } from "@/lib/cars/generations";
import { parseListing, reviewsSayBranded, thisCarPart, withoutSellerReviews } from "@/lib/listing/parse";
import { pageHistory, readHistoryFacts } from "@/lib/evidence/history-facts";
import { abroadText } from "@/lib/geo/abroad";
import { isStateCode } from "@/lib/geo/zip";
import { checkVin } from "@/lib/vin";
import { HYBRID_BADGE, hybridFrom, withoutNotHybrid, type MarketCar } from "./market";
import { seedNamed } from "@/lib/profile/seeds";
import { feesIncluded, saysFeesIn } from "./offer";
import { feeOnPage, feeOpenWords, readFee, settledFee } from "./page-fee";
import { addressVin, pageCar } from "@/lib/evidence/page-car";
import { readPriceTerms, type PriceTerms } from "./price-terms";

export const COLLECT_HASH = "#collect=";
export const COLLECT_MAX = 80;
/** A listing's own page sent by the bookmark: up to this many characters of its text (a card is 400). */
export const COLLECT_PAGE_CHARS = 6_000;
export const COLLECTED_KEY = "vv-collected-v1";

// A listing's own page on each site: lib/deal/listing-link (Lens bundles it without the rest of this file).
import { LISTING_LINK } from "./listing-link";
import { isListingSite, onSite } from "@/lib/host";
export { LISTING_LINK };

// The PC collector sets window.__vvMax to read up to 400 cards a page (it sends them 80 a call); the bookmark keeps
// COLLECT_MAX, which its link can carry. It also sets window.__vvPhotos: each card then carries its thumbnail's
// address (i), for the photo memory (lib/photos).
// Plain ES5, one statement per line (the lines are joined when it's turned into a javascript: URL). A listing is
// kept by its address without the query (tracking codes like "?sid=…" dropped, and the same car linked twice
// counted once). Its card is the nearest box around the link that has a price and holds no other listing.
// Some sites name the listing only after the "?" or "#", so dropping that made every card on the page one listing:
// Autolist's links all go to "/listings" with the car's VIN in the fragment (kept as "/listings/<VIN>"), CarGurus'
// search page to itself with "#listing=<number>" (kept as "/Cars/listing/<number>"), Autotrader's older links to
// "vehicledetails.xhtml?listingId=<number>" (kept as "/cars-for-sale/vehicle/<number>").
// Autotrader prints a card's price with no "$" ("3,499" on a line of its own, which cardToCar reads): only its cards with
// a monthly payment or a price drop had one, and the others were left out (2027-01-01: 55 of a page's 60 cars).
// It's handed on with its "$", so every reader after this one takes it as the price.
// On a listing's own page (a Facebook item, a Craigslist post), the page itself is collected too, with its whole
// text (marked p: 1): search cards on some sites leave out the miles, the listing page has them.
// What the last page left in window.__vv is cleared first: on a site that changes its list without loading a page, a
// page with no cars yet handed the collector the page before's (an older collector is covered too: it runs this code).
// A collector that sets window.__vvId (the page it's reading) gets its answer in window.__vvOut under that same id, with
// every card left out and why: no price (with its words: its own page may say it), only a photo, a price and nothing else (malformed), past the most it may take
// (over: asked for again with the ones it has in window.__vvHave), or the same listing in a second card (n.dup).
// Nothing is left out without being counted.
const SOURCE = String.raw`(function(){
  var W = window, O = __ORIGIN__, MAX = Math.min(Number(W.__vvMax) || __MAX__, 400), RE = new RegExp(__RE__, "i"), AT = /(^|\.)autotrader\.com$/i.test(location.hostname), P = AT ? /\$\s?\d|^\s*\d{1,3},\d{3}\s*$/m : /\$\s?\d/, ID = W.__vvId, HAVE = (ID && W.__vvHave) || {}, seen = {}, lost = {}, out = [], left = [], n = { dup: 0 };
  if (W.__vv) W.__vv = null;
  if (ID) W.__vvOut = null;
  function key(a){ var h = a.hostname, q = (a.search || "") + (a.hash || ""), v;
  if (/(^|\.)autolist\.com$/i.test(h) && (v = /[#&]vin=([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])/i.exec(a.hash || ""))) return a.origin + "/listings/" + v[1].toUpperCase();
  if (!/\d{6}/.test(a.pathname)) {
  if (/(^|\.)cargurus\.com$/i.test(h) && (v = /[#&?\/]listing(?:Id)?=(\d{6,})/i.exec(q))) return a.origin + "/Cars/listing/" + v[1];
  if (/(^|\.)autotrader\.com$/i.test(h) && (v = /[?&]listingId=(\d{6,})/i.exec(q))) return a.origin + "/cars-for-sale/vehicle/" + v[1]; }
  return a.origin + a.pathname; }
  function many(el){ var n = {}, c = 0, as = el.querySelectorAll("a[href]"); for (var j = 0; j < as.length; j++) { var k = key(as[j]); if (RE.test(as[j].href) && !n[k]) { n[k] = 1; c++; if (c > 1) return true; } } return false; }
  function box(a){ var el = a; for (var up = 0; up < 8 && el.parentElement && !many(el.parentElement); up++) el = el.parentElement; return el; }
  if (RE.test(location.href)) { seen[key(location)] = []; out.push({ u: key(location), t: (document.body.innerText || "").slice(0, __PAGE__), p: 1 }); }
  var links = document.querySelectorAll("a[href]");
  for (var i = 0; i < links.length && (ID || out.length < MAX); i++) {
    var a = links[i], u = key(a);
    if (!RE.test(a.href) || HAVE[u]) continue;
    if (seen[u]) {
      if (ID && seen[u].length) { for (var d = 0, b = null; d < seen[u].length && !seen[u][d].contains(a); d++); if (d === seen[u].length) { b = box(a); n.dup++; seen[u].push(b); } }
      continue;
    }
    if (out.length >= MAX) { lost[u] = { u: u, why: "over" }; continue; }
    var el = a, t = "";
    for (var up = 0; up < 8 && el; up++) { if (up > 0 && many(el)) break; t = (el.innerText || "").replace(/\s+\n/g, "\n").trim(); if (P.test(t) && t.length > 15) break; el = el.parentElement; }
    var why = !/[A-Za-z0-9]/.test(t) ? "image-only" : !P.test(t) ? "no-price" : !/[A-Za-z]{2}|\b(19|20)\d\d\b/.test(t) ? "malformed" : "";
    if (why && !ID) continue;
    if (why) { el = box(a); t = why === "no-price" ? (el.innerText || "").trim() : ""; }
    t = t.split("\n").filter(function (x) { return /[A-Za-z0-9$]/.test(x); }).join("\n");
    if (AT) t = t.replace(/^\s*(\d{1,3},\d{3})\s*$/m, "$$$1");
    var card = { u: u, t: t.slice(0, 400) }, im = W.__vvPhotos && el ? el.querySelector("img") : null, src = im ? (im.currentSrc || im.src || "") : "";
    if (src.indexOf("https://") === 0 && src.length < 2000) card.i = src;
    if (why) { if (!lost[u]) { card.why = why; lost[u] = card; } continue; }
    seen[u] = ID ? [box(a)] : [];
    out.push(card);
  }
  for (var z in lost) { if (!seen[z]) { left.push(lost[z]); n[lost[z].why] = (n[lost[z].why] || 0) + 1; } }
  if (ID) { W.__vvKey = key; W.__vvOut = { id: ID, from: location.hostname, items: out, left: left, n: n }; return; }
  if (!out.length) { alert("VinVerdict: no car listings with a price found on this page yet. Open a search results page (a list of cars), scroll so the cars load, and try again."); return; }
  W.open(O + "/collect#collect=" + encodeURIComponent(JSON.stringify({ from: location.hostname, items: out })), "_blank", "noopener,noreferrer");
})();`;

export function collectSource(origin: string): string {
  const safeOrigin = new URL(origin).origin;
  return SOURCE.replace("__ORIGIN__", JSON.stringify(safeOrigin)).replace("__MAX__", String(COLLECT_MAX)).replace("__PAGE__", String(COLLECT_PAGE_CHARS)).replace("__RE__", JSON.stringify(LISTING_LINK));
}

export function collectHref(origin: string): string {
  return `javascript:${encodeURIComponent(collectSource(origin).split("\n").map((l) => l.trim()).join(""))}`;
}

export type CollectedPage = { from: string; items: { u: string; t: string; page?: true }[] };

/** The fragment the bookmark sends, checked: at most COLLECT_MAX cards, http(s) links, text only. */
export function readCollectHash(hash: string): CollectedPage | null {
  if (!hash.startsWith(COLLECT_HASH)) return null;
  try {
    const raw = JSON.parse(decodeURIComponent(hash.slice(COLLECT_HASH.length))) as { from?: unknown; items?: unknown };
    const from = typeof raw.from === "string" ? raw.from.slice(0, 80) : "";
    const items = Array.isArray(raw.items) ? raw.items : [];
    const ok = items.slice(0, COLLECT_MAX).flatMap((x) => {
      const it = x as { u?: unknown; t?: unknown; p?: unknown };
      if (typeof it.u !== "string" || typeof it.t !== "string") return [];
      try {
        const url = new URL(it.u);
        if (url.protocol !== "https:" && url.protocol !== "http:") return [];
        return it.p === 1 ? [{ u: url.toString(), t: it.t.slice(0, COLLECT_PAGE_CHARS), page: true as const }] : [{ u: url.toString(), t: it.t.slice(0, 400) }];
      } catch {
        return [];
      }
    });
    return { from, items: ok };
  } catch {
    return null;
  }
}

/** The trim in a card's title ("2023 Toyota Camry Hybrid LE" → "LE"), when it's a common trim name. */
export function trimFrom(text: string): string | null {
  const lines = text.split("\n").map((l) => l.trim());
  const at = lines.findIndex((l) => /\b(?:19|20)\d\d\b/.test(l));
  const TRIM = /\b(XLE|XSE|LE|SE|LX|EX-L|EX|Sport|Touring|Limited|Platinum|Premium|SR5|SR|TRD(?: [A-Z][a-z]+)?|Nightshade|SEL|SXT|LTZ|LT|RS|Premier|SV|SL)\b/;
  // The title line, then (CarMax, Autotrader) a short line of its own right after it.
  const own = TRIM.exec(at >= 0 ? lines[at] : text)?.[1];
  if (own) return own;
  const next = at >= 0 ? lines[at + 1] ?? "" : "";
  return next.length <= 24 ? TRIM.exec(next)?.[1] ?? null : null;
}

/**
 * A Facebook seller's reviews: what buyers said about earlier sales, other cars. They can say a seller sells like a
 * dealer (`dealerSignsOf`), never a fact about this car (run of Dec 16, 1:34 PM: a review of "a 2026 Honda Civic Hybrid
 * with salvaged tittle" made a 2018 Accord Hybrid's title read as branded).
 */
export const withoutReviews = withoutSellerReviews;



/** Where an opened Facebook listing's own words end: the suggestions and other listings Facebook adds below it. */
const FB_NOT_THIS_CAR = /\n\s*(?:Today[’']s picks|Related listings|Similar listings|Sponsored|More from this seller|See more on Facebook)\s*\n/i;
/**
 * Where an opened OfferUp listing's own words end: its "Related searches", "Similar items" (other cars, with their own
 * prices and places) and the seller's other offers (with their miles) follow it (live check 2026-12-11).
 */
const OFFERUP_NOT_THIS_CAR = /\n\s*(?:Related searches|Similar items|Item location map)\s*\n/i;
/** A shop's name where Craigslist puts the place: "(Future Ford Lincoln of Roseville)" isn't a city. */
const SHOP = /\b(?:toyota|honda|ford|lexus|nissan|hyundai|kia|mazda|subaru|chevrolet|chevy|motors?|auto(?:s|motive)?|cars?|dealer(?:ship)?|sales|wholesale(?:rs?)?|imports|inc|llc)\b/i;
/** A whole price on its own line ("$8,999"). */
const MONEY_LINE = /^\$\s?(\d{1,3}(?:,\d{3})*)$/;

/**
 * The listing's own fuel type, as Facebook's vehicle details ("Fuel type: Gasoline") or Craigslist's attributes
 * ("fuel: gas") state it: it settles hybrid or not when the listing's title doesn't say. A title that says hybrid
 * wins: the fuel field is a menu pick, often wrong (Dec 11: a Craigslist 2016 Camry Hybrid LE, VIN 4T1BD1FK...,
 * "fuel: gas"; a 2014 one "fuel: other").
 */
function fuelHybrid(text: string): boolean | undefined {
  const fuel = /^\s*(?:Fuel type|fuel):\s*(.+)$/im.exec(text)?.[1] ?? null;
  if (!fuel) return undefined;
  const title = withoutNotHybrid(text.split("\n").find((x) => /\b(?:19|20)\d\d\b/.test(x)) ?? "");
  if (/\bhybrid\b/i.test(title) || HYBRID_BADGE.test(title) || /hybrid|electric/i.test(fuel)) return true;
  return /gas|diesel|flex/i.test(fuel) ? false : undefined;
}

/**
 * Miles too few to be the odometer: under 1,000 on a car two or more model years old. Private sellers type the miles
 * in thousands (Dec 11, OfferUp: "2014 Toyota Camry Hybrid | $7,500 | 95 miles"); read as 95 miles, the car looked
 * nearly new and joined the price model's comparisons at zero miles. Such miles are unknown, not guessed as 95,000.
 */
export function tooFewMiles(miles: number | null | undefined, year: number | null | undefined, now = new Date()): boolean {
  return miles != null && year != null && miles < 1_000 && now.getFullYear() - year >= 2;
}

/** A saved car with miles too few to be the odometer (`tooFewMiles`), its miles unknown. */
export function fewMilesFixed<C extends { miles?: number | null; year?: number | null } | null>(car: C, now = new Date()): C {
  return car && tooFewMiles(car.miles, car.year, now) ? { ...car, miles: null } : car;
}

/**
 * Whether this car's own words say the dealer's fee is in the price: as a plain line, or in a sentence naming the fee
 * ("The advertised price includes the $895 dealer documentation fee") while that price is on the page.
 */
function saysIncluded(own: { mixed: boolean; raw: string }, price: number | null | undefined): boolean {
  if (own.mixed) return false;
  return feesIncluded(own.raw) || (!!price && own.raw.includes("$" + price.toLocaleString("en-US")) && readFee(own.raw).kind === "included");
}

/**
 * An opened page's fee words, from this car's part of it only: "Price includes fees" on a similar car isn't this car's.
 * One this car's own page says counts while the asking price is still the page's (a later search card, silent on fees,
 * had erased it: audit of the Dec 25 runs).
 */
function feeWordsFixed<C extends { adText?: string; price?: number; feesIncluded?: boolean | null }>(car: C): C {
  const own = thisCarPart(car.adText ?? "");
  const says = saysIncluded(own, car.price);
  if (car.feesIncluded && !says && saysFeesIn(car.adText ?? "")) return { ...car, feesIncluded: null };
  return !car.feesIncluded && says && car.price && own.raw.includes(`$${car.price.toLocaleString("en-US")}`) ? { ...car, feesIncluded: true } : car;
}

/**
 * Listings saved before Dec 11, read the way new ones are saved: a Facebook listing kept Facebook's suggestions in
 * its words (and could read as a hybrid from them): its saved words up to the suggestions, hybrid settled again; a
 * Craigslist post "for sale by dealer" was saved as a private seller's; a listing that sells like a dealer's
 * (`dealerSignsOf`) was saved as a private seller's, unsaid.
 */
export function pageWordsFixed<C extends Pick<MarketCar, "adText" | "hybrid" | "make" | "model" | "year"> & { seller?: MarketCar["seller"]; dealerSigns?: string; titleBranded?: true; reviewsBranded?: true; accident?: MarketCar["accident"]; price?: number; feesIncluded?: boolean | null }>(car: C, url: string): C {
  if (!car?.adText) return car;
  if (/craigslist\.org/.test(url) && car.seller === "private" && /^for sale by dealer\b/im.test(car.adText)) return { ...car, seller: "dealer" };
  let out = feeWordsFixed(car);
  // Saved before the reader knew its make (Dec 25: four Lincoln MKZ Hybrids): with no name at all it was never shown.
  if (!car.make && !car.model) {
    const l = parseListing(car.adText.split(FB_NOT_THIS_CAR)[0]);
    // Or one the ad reader has no name for, and the nationwide list does ("2016 Scion ia").
    const line = car.adText.split(FB_NOT_THIS_CAR)[0].split("\n").slice(0, 8).find((x) => x.trim().startsWith(`${car.year} `));
    const seed = line ? seedNamed(line) : null;
    if (l.make && l.model && l.year === car.year) out = { ...out, make: l.make, model: l.model };
    else if (seed) out = { ...out, ...seed };
  }
  if (/facebook\.com/.test(url)) {
    const own = car.adText.split(FB_NOT_THIS_CAR)[0];
    if (own !== car.adText) {
      const f = fuelHybrid(own);
      out = { ...out, adText: own, hybrid: alwaysHybrid(car.make, car.model, car.year) ? true : f === undefined ? hybridFrom(own) : f };
    }
  }
  if (/facebook\.com|craigslist\.org/.test(url) && out.seller === "private" && !out.dealerSigns) {
    const signs = dealerSignsOf(out.adText!);
    if (signs) out = { ...out, seller: "dealer", dealerSigns: signs };
  }
  // Saved with its seller's reviews: the car's title and accident read again from its own words only.
  if (/facebook\.com/.test(url)) {
    const words = withoutReviews(out.adText!);
    if (words !== out.adText) {
      const fromReviews = reviewsSayBranded(out.adText!);
      const read = parseListing(words);
      const branded = read.titleStatus !== "clean" && read.titleStatus !== "unknown";
      const { titleBranded: _drop, ...rest } = out;
      void _drop;
      out = { ...(rest as C), adText: words, ...(branded ? { titleBranded: true as const } : {}), ...(fromReviews ? { reviewsBranded: true as const } : {}), ...(out.accident === "reported" && read.accident !== "reported" ? { accident: null } : {}) };
    }
  }
  return out;
}

/**
 * A listing's map point as the collector sends it ([lat, lng], from a Craigslist post's map): kept only when it is two
 * numbers inside the US (the 50 states and Puerto Rico), rounded to about a tenth of a mile.
 */
export function mapPoint(g: unknown): { lat: number; lng: number } | null {
  if (!Array.isArray(g) || g.length !== 2) return null;
  const [lat, lng] = g;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < 17.5 || lat > 71.5 || lng < -179.9 || lng > -65) return null;
  return { lat: Math.round(lat * 1_000) / 1_000, lng: Math.round(lng * 1_000) / 1_000 };
}

/**
 * An opened Facebook or Craigslist listing that sells like a dealer's, from strong signs only: it offers financing, or
 * its seller's reviews name a dealership (Dec 11: two 2015 Accord Hybrids, "finance available", from a seller with 82
 * reviews, one calling them "Gentle Drive Auto Group ... one of the best dealerships"). Many reviews alone isn't one.
 * Dec 16 (the 1:48 AM run): a 2021 Camry Hybrid SE "we ... offer financing options ... plus a negotiable $200 doc fee
 * ... Stock #69552A", reviews praising "Jason our salesman"; a 2014 Camry Hybrid LE "$10,900 out the door total ...
 * Check us out at Sky Auto Sales", a review "I'll buy his twin brothers first car from this dealer". Both were saved as
 * a private seller's. A doc fee and a stock number are a dealership's paperwork; "no doc fee" isn't one.
 */
export function dealerSignsOf(text: string): string | null {
  const signs: string[] = [];
  if (/\b(?:financ(?:e|ing) (?:is )?available|we finance|in-house financing|buy here,? pay here|easy financing|bad credit,? no problem|(?:we )?offer(?:s|ing)? financing|financing options)\b/i.test(text)) signs.push("it offers financing");
  if (/(?<!\bno\s)(?<!\bno\s\$?\d{1,4}\s)\b(?:doc|documentation) fees?\b/i.test(text)) signs.push("it charges a doc fee");
  if (/\bstock\s*(?:#|no\.?|number)\s*:?\s*[A-Z0-9-]*\d[A-Z0-9-]*\b/i.test(text)) signs.push("it gives a stock number");
  // "Thank you DLR" at the end of a line (Dec 27: a 2013 Camry in Auburn, WA, saved as a private seller's).
  if (/(?<!\b(?:no|non|not a)[ -])\bDLR\b(?=[ \t]*(?:#|\d|[.!)*]|\r?$))/m.test(text)) signs.push("it's marked DLR (dealer)");
  const reviews = text.split(/\n\s*Seller reviews\s*\n/i)[1] ?? "";
  if (/\b(?:dealership|auto group|auto sales|car lot)\b/i.test(reviews)) signs.push("its seller's reviews name a dealership");
  else if (/\b(?:this dealer|(?:our|the|car) sales(?:man|person|woman))\b/i.test(reviews)) signs.push("its seller's reviews call them a dealer");
  return signs.length ? (signs.length > 1 ? `${signs.slice(0, -1).join(", ")} and ${signs.at(-1)}` : signs[0]) : null;
}

/** The VIN a listing's own address names: every Autolist card ("autolist.com/listings/<VIN>", the bookmark's form of its
 * links) and every TrueCar one ("truecar.com/used-cars-for-sale/listing/<VIN>/2014-honda-accord/") links to its car by VIN.
 * Only a VIN whose check digit is right. Null for any other site. */
export function linkVin(url: string): string | null {
  const m = /^https:\/\/(?:www\.)?(?:autolist\.com\/listings|truecar\.com\/used-cars-for-sale\/listing|autotempest\.com\/vehicle\/[a-z]+\/\w+)\/([A-HJ-NPR-Z0-9]{17})(?:[-/?#]|$)/i.exec(url);
  const c = m ? checkVin(m[1]) : null;
  return c?.ok ? c.vin : null;
}

/** A listing page's own history section, as the collector marks it (tools/auto_collect.py `with_history`). */
export const HISTORY_BLOCK = /^Vehicle history \(this car\):\n([\s\S]{0,3000}?)\nEnd of vehicle history \(this car\)\.\n?/;

/**
 * Why a collected page can't be used for the link it was opened from: the link names one car's VIN and the page's own
 * section another's (a sold car's link that opens the next one). Null when it's fine, or the link names no VIN.
 */
export function cardAside(card: { u: string; t: string }): string | null {
  const want = addressVin(card.u);
  const own = want ? pageCar({ text: card.t }).vins : [];
  return own.length && !own.includes(want!) ? `its page is about another car (VIN ${own[0]})` : null;
}

/**
 * A price box whose lines add up to its printed total exactly ("Listing Price $14,876 / Documentation Charge + $85 /
 * Electronic Filing Fee + $37 / Total Price $14,998"): what he'd pay the dealer is the total, and its fees are in it. Read
 * as the first line with "Dealer fees ($122) included", the car looked $122 cheaper than it is. Nothing is taken
 * off for a line that names a tag or title: dealers' own filing charges do too ("Private Tag - Electronic Filing"). A box
 * with tax, a discount or an optional item is left to the other readers. `first`: the price its lines start from; `fee`:
 * one of them is the dealer's own fee.
 */
export function boxTotal(text: string): { price: number; first: number; lines: number[]; fee: boolean } | null {
  const flat = text.toLowerCase().replace(/\s+/g, " ");
  const num = (x: string) => Number(x.replace(/,/g, ""));
  for (const m of flat.matchAll(/\bprice:? \$(\d{1,3}(?:,\d{3})+) ((?:[a-z][a-z &/().-]{2,60}?:? ?\+? ?\$\d{1,3}(?:,\d{3})* ){1,8})total(?: price)?:? \$(\d{1,3}(?:,\d{3})+)(?![\d,])/g)) {
    const items = [...m[2].matchAll(/([a-z][a-z &/().-]{2,60}?):? ?\+? ?\$(\d{1,3}(?:,\d{3})*) /g)].map((x) => ({ name: x[1], n: num(x[2]) }));
    const total = num(m[3]);
    if (!items.length || items.some((x) => /\b(?:tax(?:es)?|optional|discount|rebate|savings?|trade|down|msrp|month)\b/.test(x.name)) || num(m[1]) + items.reduce((n, x) => n + x.n, 0) !== total) continue;
    return { price: total, first: num(m[1]), lines: items.map((x) => x.n), fee: items.some((x) => /\b(?:doc\w*|processing|admin\w*|pre-?delivery)\b|\bdealer(?:ship)? (?:fee|charge)s?\b/.test(x.name)) };
  }
  return null;
}

/** One collected card as a market car: year, make, model, price and miles read from its text. */
export function cardToCar(raw: { u: string; t: string }, from: string, now = new Date()): MarketCar | null {
  // The history block is read on its own (below), and the rest of the page as before.
  const card = { u: raw.u, t: raw.t.replace(HISTORY_BLOCK, "") };
  const block = HISTORY_BLOCK.exec(raw.t);
  // Photo-gallery dots and other lines with no letters or digits (Craigslist cards start with a row of "•").
  // An opened Facebook listing ends with Facebook's suggestions ("Today's picks": an electric scooter, a gas string
  // trimmer, a "$123,456" yard sale) and its log-in box: not this car's words (Dec 11: "electric" in a suggestion made
  // three gasoline Camrys read as hybrids).
  const offerup = /offerup\.com/.test(card.u);
  // An opened OfferUp listing starts below the site's menus, at "Take action": with the menus kept, its title sat late
  // enough in the page to read as another car's card, and its miles were dropped with it.
  const ouPage = offerup ? card.t.split(OFFERUP_NOT_THIS_CAR)[0] : "";
  const own = /facebook\.com/.test(card.u) ? card.t.split(FB_NOT_THIS_CAR)[0] : offerup ? ouPage.slice(Math.max(0, ouPage.search(/^Take action$/m))) : card.t;
  const page = own.split("\n").filter((x) => /[A-Za-z0-9$]/.test(x)).join("\n");
  // The car's own words: a Facebook seller's reviews (other sales) say how the seller sells, never what this car is.
  const text = onSite(card.u, "facebook.com") ? withoutReviews(page) : page;
  const l = parseListing(text);
  if (cardAside(card)) return null;
  // Several cars' VINs in the part about this one: its fees and its history could be any of theirs.
  const several = card.t.length > 600 && pageCar({ text, url: card.u }).vins.length > 1;
  // Up to "Similar cars to consider": those cars' "Price includes fees" made a CarGurus car whose own page says "Fees
  // not disclosed" read as fees included (audit of the Dec 25 runs).
  const part = thisCarPart(text);
  const about = several ? { ...part, mixed: true } : part;
  // A price that needs the dealer's financing, a trade-in, a down payment or a required product isn't the cash price. The
  // car stays, with that price and why it isn't settled (`priceTerms`, which no pick may have): left out, its page's bad
  // news went with it (2026-12-26: "Price requires financing" lost a car's 4 accidents).
  const conditional = !l.price && l.advertised != null ? l.advertised + (l.priceTerms?.down ?? 0) : null;
  if (conditional != null) l.price = conditional;
  // Autotrader's cards print the price without "$" ("Great Price / 21,591"): on a card, a line that is only a
  // comma number (not miles) is its price.
  if (!l.price) {
    // Never the odometer: a dealer's own page puts "209,489" on its own line under "MILES:" (Dec 30, a $5,796 car).
    const own = text.split("\n").map((x) => x.trim()).filter(Boolean);
    const bare = own.find((x, k) => /^\d{1,3},\d{3}$/.test(x) && !/\b(?:miles|mileage|odometer)\b/i.test(own[k - 1] ?? "") && !/^(?:mi|miles)\b/i.test(own[k + 1] ?? ""));
    const n = bare ? Number(bare.replace(",", "")) : 0;
    if (n >= 1_000 && n <= 250_000 && n !== l.miles) l.price = n;
  }
  // A "Price drop" card showing the new and the old price ("$20,998 / $21,998", CarMax): the lower is the price now.
  // Facebook Marketplace prints the two on the card's first two lines, the new one first ("$3,200 / $3,700"); an
  // opened OfferUp listing on two lines of their own below the site's menus ("$8,999 / $9,999", Dec 11).
  const two = l.unsure?.find((u) => u.field === "price")?.values.filter((v): v is number => typeof v === "number");
  if (!l.price && two?.length === 2) {
    const lines = text.split("\n").map((x) => x.trim());
    const at = offerup ? Math.max(0, lines.findIndex((x, i) => MONEY_LINE.test(x) && MONEY_LINE.test(lines[i + 1] ?? ""))) : 0;
    const [first, second] = lines.slice(at, at + 2);
    const top = [first, second].map((x) => MONEY_LINE.exec(x ?? "")?.[1]).map((x) => (x ? Number(x.replace(/,/g, "")) : null));
    if (/\bprice (?:drop|cut|reduced)\b|\breduced\b/i.test(text)) l.price = Math.min(...two);
    else if (top[0] != null && top[1] != null && top[0] < top[1]) l.price = top[0];
  }
  // An opened Craigslist post: its title line ("2014 Toyota Camry Hybrid LE Sedan - $12,950 (mount joy)") is the
  // price asked now; a dealer's description can carry an older one (Dec 11: "Price: $13,400" below, and the car was
  // dropped as having no price).
  const craigslist = /craigslist\.org/.test(card.u);
  const head = craigslist ? /^.{6,160}? - \$(\d{1,3}(?:,\d{3})+|\d{3,6})(?:\.\d\d)?(?: \(([^)]{1,60})\))?$/m.exec(text) : null;
  if (head) l.price = Number(head[1].replace(/,/g, ""));
  // An opened Facebook listing: its price field sits just above "Listed ... in <place>" (the price now first when it
  // was dropped). The seller's description, opened whole, can name another ("$9750" under a $9,950 listing, Dec 15),
  // which made the price unsure and dropped the car, so its "Prior salvage title" never reached the check.
  if (/facebook\.com\/marketplace\/item\//.test(card.u)) {
    const lines = text.split("\n").map((x) => x.trim());
    const at = lines.findIndex((x) => /^Listed\b.{1,60}\bin\b/.test(x));
    const field = at > 0 ? lines.slice(Math.max(0, at - 2), at).map((x) => MONEY_LINE.exec(x)?.[1]).find((x) => x != null) : undefined;
    if (field) l.price = Number(field.replace(/,/g, ""));
  }
  // Only a box that starts from (or ends at) the asking price read above: a private seller's "Purchase price $6,000, new
  // engine $2,500, total $8,500" under a $7,500 ad adds up too.
  const found = conditional == null && !about.mixed ? boxTotal(about.raw) : null;
  const box = found && (!l.price || l.price === found.first || l.price === found.price) ? found : null;
  if (box) l.price = box.price;
  // "$1", "$299": a placeholder or a payment, not a car's price.
  if (l.price != null && l.price < 500) return null;
  if (!l.price || !l.year) return null;
  const host = (() => {
    try {
      return new URL(card.u).hostname.replace(/^www\./, "");
    } catch {
      return from;
    }
  })();
  const privateSite = /(?:^|\.)(?:facebook\.com|craigslist\.org|offerup\.com|privateauto\.com)$/i.test(host);
  // A card's own place line ("Miami, FL" on Facebook, "Edison, NJ" elsewhere).
  // An opened Facebook listing says it as "Listed 2 days ago in Edison, NJ". TrueCar puts the dealer first
  // ("Smith Toyota - Edison, NJ"), AutoTempest the distance after ("Gardena, CA (2422 mi. from 08540)"): the dealer
  // and the distance aren't part of the city (the live audit of 2026-12-11 found them stored as the city).
  const placeOf = (line: string): { city: string; state: string; dealer: string | null } | null => {
    const x = line.trim().replace(/\s*\(\d[\d,]* mi\.? from \d{5}\)$/, "");
    const dash = /^(.{2,60}) - ([A-Z][A-Za-z .'-]{1,40}), ([A-Z]{2})$/.exec(x);
    if (dash && isStateCode(dash[3])) return { city: dash[2], state: dash[3], dealer: dash[1].trim() };
    // "Listed ... in" first: "Listed a day ago in Riverside, CA" also reads as one city name otherwise (Dec 11).
    // An opened OfferUp listing: "Posted in Bay Shore, NY", "Posted 13 days ago in Dumfries, VA", "Last updated 5 days
    // ago in East Haven, CT".
    const m = /^(?:Listed|Posted|Last updated)(?: .{1,40}?)? in ([A-Z][A-Za-z .'-]{1,40}), ([A-Z]{2})$/.exec(x) ?? /^([A-Z][A-Za-z .'-]{1,40}), ([A-Z]{2})$/.exec(x);
    return m && isStateCode(m[2]) ? { city: m[1], state: m[2], dealer: null } : null;
  };
  const place = text.split("\n").map(placeOf).find((p) => p != null) ?? null;
  // An opened OfferUp listing names a dealer seller under "Sold by", marked "Verified Auto Dealer" (Dec 11: a rebuilt
  // title Camry from "C&A Autos" and AR Motorsports' Camry were both read as private sales).
  const verified = offerup && /^Verified Auto Dealer$/m.test(text);
  const saysDealer = (craigslist && /^for sale by dealer\b/im.test(text)) || verified;
  // Only an opened listing's page (a card is too short to tell), and not one that says it's a dealer's.
  const asDealer = privateSite && card.t.length > 600 && !saysDealer ? dealerSignsOf(page) : null;
  // This car's own history summary (other cars' cards cut off first: a TrueCar page's "Recommended for you" cards carry
  // their own "No accidents" and "Clean title" badges), or the provider's footnote when the summary didn't load.
  // The collector puts a TrueCar page's own history section first, between marker lines (tools/auto_collect.py
  // `with_history`): read as this car's history, and never as its year or price (its "10/24/2026" isn't the model year).
  // Each summary keeps where it was captured (lib/evidence/history-facts `Channel`): the marked section is the
  // marketplace's own history component; anything read from the rest of the page is the listing's words. A section
  // naming another VIN is not this car's and is dropped.
  const ownVin = (l.vin ?? linkVin(card.u))?.toUpperCase() ?? null;
  const blockVin = block ? (/\b([A-HJ-NPR-Z0-9]{17})\b/.exec(block[1].toUpperCase())?.[1] ?? null) : null;
  const blockOk = !!block && !(blockVin && ownVin && blockVin !== ownVin);
  const read = blockOk ? readHistoryFacts(block![1]) : null;
  const seenAt = now.toISOString();
  const blockFacts = read && Object.keys(read).length ? { ...read, channel: "history-section" as const, vin: blockVin ?? ownVin, seenAt } : null;
  const fromPage = blockFacts || several ? null : pageHistory(thisCarPart(text).raw, card.t);
  const hist = blockFacts ?? (fromPage ? { ...fromPage, channel: "listing-text" as const, vin: ownVin, seenAt } : null);
  // An opened page's own words about the dealer's fee: its amount for the state the car is sold in, or why it isn't settled.
  const feeWords = !privateSite && !about.mixed ? readFee(text) : null;
  // A box with the dealer's fee in it settles it. One without ("Electronic Filing Fee + $37") doesn't when the page says the
  // fee is on top ("Price does not include $899 dealer documentation fee").
  const boxed = !!box && (box.fee || !feeWords || ["none", "zero", "included", "financing"].includes(feeWords.kind) || (feeWords.kind === "amount" && box.lines.includes(Math.floor(feeWords.amount ?? 0))));
  const feeRead = boxed ? null : feeWords;
  const feeSaid = feeRead ? feeOnPage(settledFee(feeRead), [], { price: l.price, state: place?.state ?? null }) : null;
  const feeOpen = feeRead ? feeOpenWords(feeRead, place?.state ?? null) : null;
  // The box's own lines are in its total: read again as required charges they'd be added twice.
  const inBox = (x: string) => !!box?.lines.some((n) => x.includes("$" + n.toLocaleString("en-US")));
  const termsRead = readPriceTerms(box ? about.raw.split("\n").filter((x) => !inBox(x)).join("\n") : about.raw);
  const said = conditional != null && !termsRead?.condition && !termsRead?.charges?.length && !termsRead?.maybe ? { ...termsRead, maybe: "dealer financing" as const } : termsRead;
  const terms: PriceTerms | null = said || feeOpen || (feeRead?.kind === "by-state") ? { ...said, ...(feeRead?.kind === "by-state" ? { feeByState: feeRead.byState } : {}), ...(feeOpen ? { feeOpen } : {}) } : null;
  const histBad = !!hist && ((hist.accidents != null && hist.accidents > 0) || hist.accidents === null || !!hist.damageReported);
  return {
    id: `you:${card.u}`,
    source: "you",
    vin: l.vin ?? linkVin(card.u),
    year: l.year,
    make: l.make,
    model: l.model,
    trim: trimFrom(text),
    // A 2025+ Camry is a hybrid whatever the ad says (lib/cars/generations).
    hybrid: alwaysHybrid(l.make, l.model, l.year) ? true : (() => {
      const f = fuelHybrid(about.raw);
      return f === undefined ? hybridFrom(about.raw) : f;
    })(),
    price: l.price,
    miles: tooFewMiles(l.miles, l.year, now) ? null : l.miles,
    feesIncluded: boxed || saysIncluded(about, l.price) ? true : null,
    color: l.exteriorColor,
    // Autolist's card cuts the dealer's name short ("Bud Clary Toyota of Yaki..."), and its address names Autolist, not
    // the dealer: no name, so the car still joins its own listing on another site (review's sameSeller). The same for
    // every listing site whose card doesn't name its dealer; a dealer's own website is a name.
    dealer: /(?:^|\.)autolist\.com$/.test(host) ? null : place?.dealer ?? (verified ? /^Sold by\n(.{2,60})$/m.exec(text)?.[1].trim() : null) ?? (isListingSite(host) ? null : host),
    // A Craigslist post's own place, in its title ("(mount joy)"), when nothing else names one.
    city: place?.city ?? (head?.[2] && /^[A-Za-z .'-]{2,40}$/.test(head[2].trim()) && !SHOP.test(head[2]) ? head[2].trim().replace(/\b[a-z]/g, (x) => x.toUpperCase()) : null),
    state: place?.state ?? null,
    ...(!place && abroadText(text) ? { adSays: "abroad" as const } : {}),
    lat: null,
    lng: null,
    url: card.u,
    carfaxUrl: null,
    cleanTitle: l.titleStatus === "clean" ? true : null,
    ...(l.titleStatus !== "clean" && l.titleStatus !== "unknown" ? { titleBranded: true as const } : {}),
    accident: histBad ? "reported" : l.accident === "reported" ? "reported" : l.accident === "none" ? "none" : null,
    ...(hist ? { history: hist } : {}),
    ...(terms ? { priceTerms: terms } : {}),
    ...(box ? { boxAdds: box.price - box.first } : {}),
    ...(feeSaid && "amount" in feeSaid && !saysIncluded(about, l.price) ? { fee: { amount: feeSaid.amount, source: "ad" as const } } : {}),
    daysListed: null,
    // Craigslist says who posts on the post itself ("for sale by dealer >"): many of its cars are dealers' (Dec 11: all
    // six Camry Hybrids opened), and a dealer is judged as one (fees, its own warnings).
    // A Facebook or Craigslist "by owner" listing that sells like a dealer's is judged as a dealer's, and said.
    seller: saysDealer || asDealer ? "dealer" : privateSite ? "private" : l.sellerType === "private" ? "private" : "dealer",
    ...(asDealer ? { dealerSigns: asDealer } : {}),
    ...(/facebook\.com/.test(card.u) && reviewsSayBranded(page) ? { reviewsBranded: true as const } : {}),
    seenAt: now.toISOString(),
    // A listing's whole page (not a card): keep its words for the scam checks.
    ...(card.t.length > 600 ? { adText: about.raw.slice(0, 4_000) } : {}),
  };
}

/** Collected cars kept on this device: the newest page first, the same link once, at most 300. */
export function mergeCollected(old: MarketCar[], added: MarketCar[]): MarketCar[] {
  const seen = new Set<string>();
  return [...added, ...old].filter((c) => {
    const k = c.url ?? c.id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 300);
}

/** Collected listings older than this are dropped: by then many have sold or changed price. */
export const COLLECTED_MAX_DAYS = 21;

/** Collected cars still fresh enough to compare (collected within COLLECTED_MAX_DAYS). */
export function freshCollected(cars: MarketCar[], now = new Date()): MarketCar[] {
  const cutoff = now.getTime() - COLLECTED_MAX_DAYS * 86_400_000;
  return cars.filter((c) => c && typeof c.price === "number" && typeof c.url === "string" && (!c.seenAt || Date.parse(c.seenAt) >= cutoff));
}

export function loadCollected(): MarketCar[] {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLECTED_KEY) ?? "[]");
    return Array.isArray(raw) ? freshCollected(raw as MarketCar[]) : [];
  } catch {
    return [];
  }
}

export function saveCollected(cars: MarketCar[]): boolean {
  try {
    localStorage.setItem(COLLECTED_KEY, JSON.stringify(cars));
    window.dispatchEvent(new Event("vv-collected"));
    return true;
  } catch {
    return false;
  }
}
