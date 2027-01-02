/**
 * Saved searches (Phase B, Amogh 2026-12-06): what the buyer is shopping for, and whether a car found anywhere
 * (MarketCheck, Auto.dev, Facebook Marketplace, Craigslist) matches it. Pure.
 */

import { alwaysHybrid } from "@/lib/cars/generations";
import { carAgeYears } from "@/lib/car-age";
import type { MarketCar } from "@/lib/deal/market";
import type { HistoryFacts } from "@/lib/evidence/history-facts";
import { abroad } from "@/lib/geo/abroad";
import { checkVin } from "@/lib/vin";
import { whyNotProfile } from "@/lib/profile/card";
import { isProfileSearch } from "@/lib/profile/policy";

export type Seller = "all" | "dealer" | "private";

/** The national price picture from a search's last daily run: every similar car for sale in the US. */
export type SearchMarket = { n: number; p10: number; p25: number; median: number; at: string };

export type SavedSearch = {
  id: number;
  name: string;
  make: string;
  model: string;
  /** true = hybrids only, false = engine only, null = either. */
  hybrid: boolean | null;
  minYear: number;
  maxYear: number;
  maxPrice: number | null;
  maxMiles: number | null;
  /** Miles a year at most (Amogh: over 15,000 is heavy use). */
  maxPerYear: number | null;
  seller: Seller;
  cleanTitle: boolean;
  zip: string | null;
  active: boolean;
  lastDealerRun: string | null;
  lastCollectorRun: string | null;
  market?: SearchMarket | null;
};

export type SearchInput = Omit<SavedSearch, "id" | "active" | "lastDealerRun" | "lastCollectorRun" | "market">;

const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");

/** The form's fields, checked: a name, a make and model, years, and optional limits. */
export function readSearchForm(get: (k: string) => string | null, now = new Date()): { ok: true; value: SearchInput } | { ok: false; error: string } {
  const text = (k: string, max: number) => (get(k) ?? "").trim().slice(0, max);
  const int = (k: string, min: number, max: number) => {
    const raw = text(k, 12).replace(/[,$\s]/g, "");
    const n = Number(raw);
    return raw && Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  const thisYear = now.getFullYear();
  const make = text("make", 40);
  let model = text("model", 60);
  const hybridWord = /\s+hybrid$/i.test(model);
  model = model.replace(/\s+hybrid$/i, "");
  if (!/^[a-z][a-z -]{1,39}$/i.test(make)) return { ok: false, error: "Enter the make, like Toyota." };
  if (!/^[a-z0-9][a-z0-9 .-]{0,59}$/i.test(model)) return { ok: false, error: "Enter the model, like Camry or Camry Hybrid." };
  const minYear = int("minYear", 1990, thisYear + 1) ?? thisYear - 5;
  const maxYear = int("maxYear", 1990, thisYear + 1) ?? thisYear;
  if (minYear > maxYear || maxYear - minYear > 15) return { ok: false, error: "Pick a year range of up to 15 years, oldest first." };
  const zip = text("zip", 5);
  if (zip && !/^\d{5}$/.test(zip)) return { ok: false, error: "The ZIP code is 5 digits." };
  const hybridField = get("hybrid");
  const seller = get("seller");
  const value: SearchInput = {
    name: text("name", 80) || `${make} ${model}${hybridWord || hybridField === "yes" ? " Hybrid" : ""} ${minYear}–${maxYear}`,
    make,
    model,
    hybrid: hybridWord || hybridField === "yes" ? true : hybridField === "no" ? false : null,
    minYear,
    maxYear,
    maxPrice: int("maxPrice", 1_000, 500_000),
    maxMiles: int("maxMiles", 1_000, 400_000),
    maxPerYear: int("maxPerYear", 5_000, 40_000),
    seller: seller === "dealer" || seller === "private" ? seller : "all",
    cleanTitle: get("cleanTitle") === "on",
    zip: zip || null,
  };
  return { ok: true, value };
}

/**
 * Whether a found car fits the search. A card that doesn't show its miles is kept (its listing page is read later
 * for them) unless the search limits miles; a car of unknown powertrain isn't a match for a hybrids-only search.
 */
export function matches(c: MarketCar, s: SearchInput, now = new Date()): boolean {
  return whyNot(c, s, now) === null;
}

/** Why a found car doesn't fit the search (the first reason), or null when it does: said when few or none fit. */
export type Miss = "manual" | "body" | "model" | "year" | "price" | "powertrain" | "plugIn" | "seller" | "title" | "accident" | "miles" | "perYear" | "abroad";
export const MISS_TEXT: Record<Miss, string> = {
  manual: "a manual gearbox",
  body: "not a sedan",
  model: "a different model",
  year: "outside your years",
  price: "over your price",
  powertrain: "not stated as a hybrid",
  plugIn: "a plug-in hybrid (a different car, with its own prices)",
  seller: "a different kind of seller",
  title: "the listing says the title is branded",
  accident: "an accident reported",
  miles: "over your miles",
  perYear: "over your miles a year",
  abroad: "for sale outside the United States",
};
const PLUG_IN = /\bplug-?in\b|\bphev\b/i;

/**
 * A plug-in hybrid (the Accord Plug-in, a Prius Prime): its own car, with a battery several times bigger and its own
 * prices, never priced against the plain hybrid (collector run of Dec 11, 7:48 PM: a 2014 Accord Plug-in Hybrid at
 * $11,450 was a "Good deal" among Accord Hybrids). Read from the model and trim, a Craigslist address's title words,
 * and the listing's opening lines (its title), not a dealer's text further down.
 */
export function plugIn(c: Pick<MarketCar, "model" | "trim" | "url" | "adText">): boolean {
  const slug = c.url ? (/craigslist\.org\/(?:view\/)?d\/([^/]+)\//.exec(c.url)?.[1] ?? "") : "";
  return PLUG_IN.test(`${c.model ?? ""} ${c.trim ?? ""}`) || PLUG_IN.test(slug) || PLUG_IN.test((c.adText ?? "").slice(0, 400));
}

/**
 * Miles a year since January 1 of the model year, not rounded: what a limit is compared with (the page's rounded figure
 * let 15,049 pass a 15,000 limit). Null when the ad gives no miles or year.
 */
export const yearlyMiles = (c: Pick<MarketCar, "miles" | "year">, now = new Date()): number | null => (c.miles != null && c.year != null ? c.miles / carAgeYears(c.year, now) : null);

export function whyNot(c: MarketCar, s: SearchInput, now = new Date()): Miss | null {
  // A car whose ad names no make or model the reader knows is never one of the search's cars (run of Dec 16, 1:34 PM:
  // a Facebook "2014 Lincoln mkz Hybrid Sedan 4D" fit the Camry Hybrid search, its year, price and "Hybrid" read).
  if (!key(c.make) && !key(c.model)) return "model";
  // The nationwide sedan profile's marker search names no car: its policy judges, and only by what's known to fail.
  if (isProfileSearch(s)) return whyNotProfile(c);
  if (key(c.model) && key(c.model) !== key(s.model) && !key(c.model).startsWith(key(s.model))) return "model";
  if (c.make && key(c.make) !== key(s.make)) return "model";
  if (abroad(c)) return "abroad";
  if (c.year == null || c.year < s.minYear || c.year > s.maxYear) return "year";
  if (s.maxPrice != null && c.price > s.maxPrice) return "price";
  // A 2025+ Camry is a hybrid whatever its ad or feed says (lib/cars/generations).
  const hybrid = c.hybrid === true || alwaysHybrid(c.make, c.model, c.year);
  if (s.hybrid === true && !hybrid) return "powertrain";
  if (s.hybrid === false && hybrid) return "powertrain";
  if (plugIn(c) && !PLUG_IN.test(s.model)) return "plugIn";
  if (s.seller !== "all" && c.seller !== s.seller) return "seller";
  // "Clean title only" leaves out a car whose listing says its title is branded. A title not stated isn't a reason:
  // search cards almost never show it (the live run of 2026-12-11 left out every Facebook and Craigslist card that
  // way, real Camry Hybrids included, before the collector could open them). Such a car is kept, opened, and never
  // recommended until a clean title is on record (lib/searches/review `cleanTitleFrom`).
  if (s.cleanTitle && c.titleBranded) return "title";
  // A reported accident isn't outside the search (Best so far fix, 2026-12-24): such a car used to vanish from every
  // surface, its report with it. It is kept, and lib/searches/eligibility puts it under "Needs history review", or
  // "Excluded by your accident filter" when his rules say no accidents; the run card leaves it out with that reason.
  if (c.miles != null) {
    if (s.maxMiles != null && c.miles > s.maxMiles) return "miles";
    if (s.maxPerYear != null && yearlyMiles(c, now)! > s.maxPerYear) return "perYear";
  }
  return null;
}

/**
 * A car just outside the search (over the miles a year or miles, or up to 10% over the price) and nothing else
 * wrong: kept and shown after the ones that fit, with the reason, so strict filters don't leave the buyer with nothing.
 */
export function nearMiss(c: MarketCar, s: SearchInput, now = new Date()): "perYear" | "miles" | "price" | null {
  const m = whyNot(c, s, now);
  // Just outside means close: at most 25% over the miles a year, 15% over the miles (a car driven twice as hard
  // isn't "just outside").
  if (m === "perYear") return s.maxPerYear != null && (yearlyMiles(c, now) ?? Infinity) <= s.maxPerYear * 1.25 ? m : null;
  if (m === "miles") return c.miles != null && s.maxMiles != null && c.miles <= s.maxMiles * 1.15 ? m : null;
  if (m === "price" && s.maxPrice != null && c.price <= s.maxPrice * 1.1) {
    // Over the price only: the rest must fit.
    return whyNot({ ...c, price: s.maxPrice }, s, now) === null ? "price" : null;
  }
  return null;
}

/** One of a search's own limits, changed in a "Why didn't this match?" preview. */
export type LimitPreview = { limit: "maxPrice" | "maxMiles" | "maxPerYear" | "minYear" | "maxYear"; from: number; to: number; text: string };

/**
 * "Why didn't this match?" (overnight brief AS-04): the one limit of the search that, changed alone, would let this car
 * in, or null. Only the buyer's own limits (price, miles, miles a year, years) are ever moved: a different model, a
 * powertrain, a plug-in, a seller kind, a branded title or a reported accident is never previewed away, nor a car
 * that's outside two limits at once. A preview only: nothing is saved (the search changes only from its own form).
 */
export function oneLimitPreview(c: MarketCar, s: SearchInput, now = new Date()): LimitPreview | null {
  // Never invite raising a limit for a car with an accident reported: it would only land under "Needs history review".
  if (c.accident === "reported") return null;
  const m = whyNot(c, s, now);
  const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
  const mi = (n: number) => `${n.toLocaleString("en-US")} miles`;
  const p: LimitPreview | null =
    m === "price" && s.maxPrice != null
      ? { limit: "maxPrice", from: s.maxPrice, to: Math.ceil(c.price / 100) * 100, text: "a top price of" }
      : m === "miles" && s.maxMiles != null && c.miles != null
        ? { limit: "maxMiles", from: s.maxMiles, to: Math.ceil(c.miles / 1_000) * 1_000, text: "at most" }
        : m === "perYear" && s.maxPerYear != null && c.miles != null && c.year != null
          ? { limit: "maxPerYear", from: s.maxPerYear, to: Math.ceil(yearlyMiles(c, now)! / 500) * 500, text: "at most" }
          : m === "year" && c.year != null
            ? c.year < s.minYear
              ? { limit: "minYear", from: s.minYear, to: c.year, text: "years from" }
              : { limit: "maxYear", from: s.maxYear, to: c.year, text: "years up to" }
            : null;
  if (!p || whyNot(c, { ...s, [p.limit]: p.to }, now) !== null) return null;
  const said =
    p.limit === "maxPrice" ? `${p.text} ${usd(p.to)} (yours: ${usd(p.from)})`
      : p.limit === "maxMiles" ? `${p.text} ${mi(p.to)} (yours: ${mi(p.from)})`
        : p.limit === "maxPerYear" ? `${p.text} ${mi(p.to)} a year (yours: ${mi(p.from)})`
          : `${p.text} ${p.to} (yours: ${p.from})`;
  return { ...p, text: `Would fit with ${said}. A preview only: your search isn't changed.` };
}

/** What's stored for a found car (its listing's own text only when it was collected from its page). */
export function toRow(c: MarketCar, source: string): { url: string; source: string; car: MarketCar; price: number; vin: string | null } | null {
  if (!c.url || !/^https?:\/\//.test(c.url) || c.url.length > 2_000) return null;
  return { url: c.url, source: source.slice(0, 40), car: c, price: Math.round(c.price), vin: c.vin };
}

/**
 * The daily dealer search's rows and the collector's cards, keeping what a listing's own page said: a car the
 * collector opened has its page's words stored (`adText`), and the feed's or the search page's next copy mustn't
 * overwrite the page's miles, VIN, words, powertrain, seller or bad news with its own (Dec 15: MarketCheck's 2022 Camry
 * Hybrid at $17,000 was a "Good deal"; Queensboro Toyota's page said 131,782 miles. Overnight brief D1: a Facebook
 * card saying hybrid, read again on the next run, made the car its opened page called gasoline a hybrid again, and a
 * card would drop a rebuilt title the page disclosed). The copy's price stays: it's the newer one. A copy that is
 * itself an opened page (its own words) replaces the older page read. Another VIN at the same address is another car (a
 * dealer reused the address, or one of the two is wrong): it takes nothing from the old one, good or bad, and is opened again.
 * "Newer" is when each was read (`seenAt`), not which arrived last: a reading that arrives late is the older one.
 */
export function keepPageReads<R extends { url: string; car: MarketCar; vin: string | null }>(rows: R[], stored: { url: string; car: MarketCar }[]): R[] {
  const before = new Map(stored.map((s) => [s.url, s.car]));
  return rows.map((sent) => {
    const was = before.get(sent.url);
    const late = !!was?.seenAt && !!sent.car.seenAt && Date.parse(sent.car.seenAt) < Date.parse(was.seenAt);
    const row = late ? { ...sent, vin: was.vin, car: { ...was, miss: undefined } } : sent;
    const prev = late ? sent.car : was;
    const page = prev?.adText ? prev : undefined;
    // Bad news already on record stays, whatever a later card or a re-read that didn't show it says (Best so far fix,
    // 2026-12-24: never overwrite prior damage with a blank response).
    // An address used again for another car: nothing the old one said is this one's.
    if (otherCar(row.vin ?? row.car.vin, prev?.vin)) return row;
    const r = prev ? { ...row, car: stickyAdverse(row.car, prev) } : row;
    if (!page || r.car.adText) return r;
    const vin = page.vin ?? r.vin;
    // Its page's price box added fees to the price a card shows ("$8,500", total $9,395): they're still on top of the card's,
    // or every next card would read as an $895 price drop with the fee forgotten.
    const price = page.boxAdds && r.car.feesIncluded !== true && r.car.price !== page.price ? r.car.price + page.boxAdds : r.car.price;
    return {
      ...r,
      vin,
      ...(price !== r.car.price && "price" in r ? { price: Math.round(price) } : {}),
      car: {
        ...r.car, miles: page.miles ?? r.car.miles, vin, adText: page.adText, miss: undefined,
        hybrid: page.hybrid ?? r.car.hybrid, seller: page.seller ?? r.car.seller, accident: page.accident === "reported" ? "reported" : r.car.accident,
        ...(page.titleBranded ? { titleBranded: true as const } : {}), ...(page.reviewsBranded ? { reviewsBranded: true as const } : {}), ...(page.dealerSigns ? { dealerSigns: page.dealerSigns } : {}),
        ...(page.priceTerms ? { priceTerms: page.priceTerms } : {}),
        // The fee its page states, over a card's guess (the state's legal maximum).
        ...(page.fee?.source === "ad" && page.fee.amount != null && r.car.feesIncluded !== true && r.car.fee?.source !== "ad" ? { fee: page.fee } : {}),
        ...(page.boxAdds ? { price, boxAdds: page.boxAdds, ...(page.feesIncluded === true ? { feesIncluded: true, ...(page.fee ? { fee: page.fee } : {}) } : {}) } : {}),
      },
    };
  });
}

/** Two real VINs, each passing its check digit, that aren't the same: two cars. A mistyped VIN proves nothing. */
const otherCar = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toUpperCase() !== b.toUpperCase() && checkVin(a).ok && checkVin(b).ok;

const histBad = (h: HistoryFacts | undefined) => !!h && ((h.accidents != null && h.accidents > 0) || h.accidents === null || !!h.damageReported || h.title === "branded" || !!h.odometerProblem || !!h.totalLoss);

/**
 * Which of two reads of a listing's history to keep, the same whichever came first: bad news before none, then the
 * marketplace's own history section before the listing's words (a search card's "Clean title" badge doesn't replace the
 * section read from the page), then a section seen but unread, then the later report date, then the newer read.
 */
function strongerHistory(prev: HistoryFacts | undefined, next: HistoryFacts | undefined): HistoryFacts | undefined {
  if (!prev || !next) return next ?? prev;
  const rank = (h: HistoryFacts) => [histBad(h) ? 1 : 0, h.channel === "history-section" && !h.unread ? 2 : h.unread ? 1 : 0, h.asOf ? Date.parse(h.asOf) || 0 : 0, h.accidents ?? 0];
  const [a, b] = [rank(prev), rank(next)];
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] > b[k] ? prev : next;
  return next;
}

/**
 * A newer read of a listing, keeping the bad news an older read of it found: an accident reported, a history summary
 * reporting accidents or damage (a later summary that reports none, or none at all, doesn't erase it: the two are kept
 * as a conflict by lib/searches/eligibility only when both come from records), a branded title.
 */
export function stickyAdverse(next: MarketCar, prev: MarketCar): MarketCar {
  const kept = strongerHistory(prev.history, next.history);
  // Prior-use labels add up: "taxi" on an older read and "personal" on a newer one is a disagreement to explain, not a
  // correction (release review: keep it visible until the full history explains it).
  const use = [...new Set([...(prev.history?.use ?? []), ...(next.history?.use ?? [])])].sort();
  // An odometer or total-loss record, and the report's own miles a year (the higher), stay whichever read is kept.
  const [a, b] = [prev.history, next.history];
  const stay: Partial<HistoryFacts> = {
    ...(use.length ? { use } : {}),
    ...(a?.odometerProblem || b?.odometerProblem ? { odometerProblem: true as const } : {}),
    ...(a?.totalLoss || b?.totalLoss ? { totalLoss: true as const } : {}),
    ...(a?.milesPerYear || b?.milesPerYear ? { milesPerYear: Math.max(a?.milesPerYear ?? 0, b?.milesPerYear ?? 0) } : {}),
  };
  return {
    ...next,
    // Where it's sold: a card names the town and its opened page only has the map point, so neither blanks the other's.
    ...(!next.state && prev.state ? { city: prev.city ?? next.city, state: prev.state } : {}),
    ...(next.lat == null && prev.lat != null ? { lat: prev.lat, lng: prev.lng } : {}),
    ...(prev.adSays && !next.adSays && !(prev.adSays === "abroad" && next.state) ? { adSays: prev.adSays } : {}),
    ...(prev.accident === "reported" && next.accident !== "reported" ? { accident: "reported" as const } : {}),
    ...(kept ? { history: { ...kept, ...stay } } : {}),
    ...(prev.titleBranded && !next.titleBranded ? { titleBranded: true as const } : {}),
  };
}

/** Where a found car came from, by its link. */
export function sourceOf(url: string): string {
  const h = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  if (/facebook\.com$/.test(h)) return "facebook";
  if (/craigslist\.org$/.test(h)) return "craigslist";
  return h.slice(0, 40) || "web";
}

/** Where things stand with one car's seller (the negotiation tracker). */
export const TRACK_STATUS = ["contacted", "replied", "offer", "test-drive", "bought", "passed"] as const;
export type TrackStatus = (typeof TRACK_STATUS)[number];
export const TRACK_TEXT: Record<TrackStatus, string> = { contacted: "Contacted", replied: "Replied", offer: "Offer made", "test-drive": "Test drive booked", bought: "Bought", passed: "Passed" };
/**
 * The owner's own history check of a car (NICB VINCheck, a web search of the VIN, the dealer's Carfax or AutoCheck):
 * "clean" (clean title, no accidents) makes it one that can be recommended; "problem" (a salvage, rebuilt, total-loss
 * or accident record) takes it out for good.
 */
export const HISTORY = ["clean", "problem"] as const;
export type History = (typeof HISTORY)[number];
export const HISTORY_TEXT: Record<History, string> = { clean: "Clean title, no accidents", problem: "Problem found (salvage, rebuilt, total loss or accident)" };
/** The owner's NICB VINCheck result: a total-loss or theft record, or none found (not proof of a clean title). */
export const NICB = ["record", "none"] as const;
export type Nicb = (typeof NICB)[number];
export const NICB_TEXT: Record<Nicb, string> = { record: "Total-loss or theft record found", none: "No record found (not proof it's clean)" };
/**
 * `kept`: the owner's "Put it back" on a car Best so far had taken off as no longer listed (lib/searches/listed
 * `carGone`): a take-down first seen before `at` is ignored; a later one counts again.
 */
/**
 * A history report he pasted for one car (app/actions/searches `attachReportAction`): only the facts read from it
 * (lib/evidence/history-facts) and the VIN it named, never the report's text. A report naming another VIN is refused.
 */
export type AttachedReport = {
  facts: HistoryFacts;
  at: string;
  label: string;
  vin: string | null;
  /** The listing the text was copied from, when it was a listing's page: its site, and the price and miles it showed. */
  offer?: { url: string | null; site: string; price: number | null; miles: number | null; feesIncluded: boolean | null } | null;
};
export type Track = { status: TrackStatus | null; quote: number | null; note: string; at: string; history?: History | null; historyAt?: string | null; nicb?: Nicb | null; kept?: { at: string } | null; reports?: AttachedReport[] | null; /** "Watch price" on Have a look: when, and the asking price then. It pins the car and says what changed; no check depends on it. */ watch?: { at: string; price: number } | null; /** The deep check he asked for from the website (lib/searches/own-deep), checked again when it's read. */ deep?: unknown };

/** `historyAt`: when he marked the history, kept when he later edits a note or a quote (an edit never makes it fresher). */
/** The tracker's fields, checked (plain text note, at most 500 characters; a quote from $500 to $500,000). */
export function readTrack(raw: { status?: unknown; quote?: unknown; note?: unknown; history?: unknown; nicb?: unknown; kept?: unknown }, now = new Date()): Track {
  const status = TRACK_STATUS.find((x) => x === raw.status) ?? null;
  const q = typeof raw.quote === "number" ? raw.quote : typeof raw.quote === "string" ? Number(raw.quote.replace(/[$,\s]/g, "")) : NaN;
  const note = typeof raw.note === "string" ? raw.note.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 500) : "";
  const history = HISTORY.find((x) => x === raw.history) ?? null;
  const nicb = NICB.find((x) => x === raw.nicb) ?? null;
  // "Put it back": a real date, not in the future.
  const k = raw.kept && typeof raw.kept === "object" ? (raw.kept as { at?: unknown }).at : undefined;
  const keptAt = typeof k === "string" && k.length <= 40 && !Number.isNaN(Date.parse(k)) && Date.parse(k) <= now.getTime() + 60_000 ? new Date(k).toISOString() : null;
  return { status, quote: Number.isFinite(q) && q >= 500 && q <= 500_000 ? Math.round(q) : null, note, at: now.toISOString(), history, nicb, ...(keptAt ? { kept: { at: keptAt } } : {}) };
}
