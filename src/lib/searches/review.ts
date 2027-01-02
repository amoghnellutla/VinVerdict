/**
 * Every car a saved search found, checked and ranked (Amogh: "always be able to check listings with VIN number and
 * check whether it also looks legitimate… easily whether listing is correct and genuine"). Pure.
 *
 * Genuine?
 * - serious: the VIN fails its check digit, the VIN decodes (NHTSA) to a different car than the ad, the seller's own
 *   words show a scam pattern or a branded title, or the price is far under a typical one for its year and miles;
 * - check: no VIN (ask for it), the same VIN listed elsewhere at another price, heavy use (over 15,000 miles a year),
 *   listed 150+ days, miles not shown;
 * - good: the VIN matches the ad, the price has dropped, one owner, a stated clean title.
 * Ranked by how far under a typical price for its own year and miles it is, out the door with its dealer's fee (asking
 * price against asking prices when its fee isn't known).
 */

import { decide, POLICY, twinsByVin, type DecideContext } from "./eligibility";
import type { DeepOf } from "./deep-lookup";
import { byValue, HEAVY_USE_PER_YEAR, milesPerYear } from "@/lib/deal/insights";
import { notADrop } from "@/lib/deal/offers";
import type { MarketCar } from "@/lib/deal/market";
import { carName } from "@/lib/deal/market";
import { isVinFormat, normalizeVin, vinCheckDigit } from "@/lib/vin";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { modelUsable, outsideModel, predictPrice, trainPriceModels, type PriceModel } from "./price-model";
import { carLinks, modelGroups } from "@/lib/profile/groups";
import { slopesFrom } from "@/lib/deal/rank";
import { pricedLikeBranded, salvageSellerOf, shareUnder, TITLE_RISK_SHARE } from "@/lib/deal/title-risk";
import { dealerWarning, titleRiskScore, type TitleModel } from "./title-model";
import { parseListing } from "@/lib/listing/parse";
import { tooFewMiles } from "@/lib/deal/collect";
import { evaluateScamRules, type RuleHit } from "@/lib/scam/rules";
import { listingCheck, type ListingCheck } from "./listing-check";
import { nearMiss, stickyAdverse, whyNot, yearlyMiles, type SearchInput, type SearchMarket, type Track } from "./match";
import { listingKey } from "./run-view";
import { remember } from "./remember";
import { idOf, remembered, sigOf } from "./model-memory";
import { LEAST, notPriceText, priceReader, type NotPrice } from "./real-price";
import { isProfileSearch, NATIONWIDE_SEDAN } from "@/lib/profile/policy";
import { decodedName, sameModel, type BuyerRow } from "@/lib/profile/spec";
import type { Stamp } from "@/lib/profile/stamp";
import type { HistoryFacts } from "@/lib/evidence/history-facts";
import { generationOf, noHybridThatYear } from "@/lib/cars/generations";
import { genCompare, genPlace, type GenPrice } from "./generation-price";
import type { FoundListing } from "./store";
import { carGone, goneText, goneWords, listedKey, listedNote, type GoneMark, type Ledger } from "./listed";

export type Flag = { level: "stop" | "check" | "good"; text: string };
/**
 * Another listing of a VIN (any of the owner's searches): its link, price, site and miles. `news`: the bad news its page
 * or its feed gave about the car, whatever happened to the listing since (outside this search, paused, not seen for weeks).
 */
export type Sighting = { vin: string; url: string; price: number; source: string; miles?: number | null; firstSeen?: string | null; lastSeen?: string | null; news?: HistoryFacts | null; /** Its owners, uses, auction sales and service gaps, which hold for the car wherever it was listed: only ./place reads them. */ past?: HistoryFacts | null; track?: Pick<Track, "history" | "nicb" | "status" | "reports"> | null };
/** The searches' own rows as sightings: how every review that has only its searches' rows makes them. */
export const sightingsOf = (rows: Pick<FoundListing, "vin" | "url" | "price" | "source" | "car" | "firstSeen" | "lastSeen" | "track">[]): Sighting[] =>
  rows.filter((x) => x.vin).map((x) => ({ vin: x.vin!, url: x.url, price: x.price, source: x.source, miles: x.car.miles, firstSeen: x.firstSeen, lastSeen: x.lastSeen, news: badNews(x.car), past: pastOf(x.car), track: x.track }));
/** What a listing's history section says of the car's past owners and use: true of every later offer of it. Null when it says nothing. */
export function pastOf(car: { history?: HistoryFacts | null }): HistoryFacts | null {
  const h: HistoryFacts = car.history && !car.history.unread ? car.history : {};
  const out: HistoryFacts = { ...(h.owners != null ? { owners: h.owners } : {}), ...(h.detail ? { detail: h.detail } : {}) };
  return Object.keys(out).length ? out : null;
}
/** Only what a listing says against its car: its good words are never carried to another listing. Null when there's nothing. */
export function badNews(car: { history?: HistoryFacts | null; accident?: MarketCar["accident"] | null; titleBranded?: boolean | null }): HistoryFacts | null {
  const h: HistoryFacts = car.history && !car.history.unread ? car.history : {};
  const out: HistoryFacts = {
    ...(h.accidents === null || (h.accidents ?? 0) > 0 ? { accidents: h.accidents } : car.accident === "reported" ? { accidents: null } : {}),
    ...(h.damageReported ? { damageReported: true as const } : {}),
    ...(h.title === "branded" || car.titleBranded ? { title: "branded" as const } : {}),
    ...(h.use?.some((u) => u !== "personal") ? { use: h.use } : {}),
    ...(h.odometerProblem ? { odometerProblem: true as const } : {}),
    ...(h.totalLoss ? { totalLoss: true as const } : {}),
    ...(h.lastReading ? { lastReading: h.lastReading } : {}),
    ...(h.milesPerYear ? { milesPerYear: h.milesPerYear } : {}),
  };
  return Object.keys(out).length ? { ...out, provider: h.provider ?? null, asOf: h.asOf ?? null, channel: h.channel, vin: h.vin } : null;
}
/** This row is the sighting's own listing and says the same against the car: counted once. */
export const saysAsMuch = (r: Pick<FoundListing, "url" | "car" | "track">, s: Sighting): boolean =>
  listingKey(r.url) === listingKey(s.url) && (!s.news || JSON.stringify(badNews(r.car)) === JSON.stringify(s.news)) && (s.track?.reports ?? []).every((a) => r.track?.reports?.some((b) => b.at === a.at));
/**
 * One listing saved under several links (a results page adds its own tracking to the address: Dec 24, four cars) is one
 * listing: as it was last read, with every bad word ever read on it, its whole price history, and the tracker of the row he
 * worked on (its id too, so Undo reaches that row). An old copy's price is this listing's past, never another offer.
 *
 * Only when it's plainly the same car: some dealer sites name the car after the "?", so two cars can share the rest.
 */
function oneRow(found: FoundListing[]): FoundListing[] {
  const by = new Map<string, FoundListing[][]>();
  const vinIn = (x: FoundListing) => (x.vin ?? x.car.vin ?? "").toUpperCase();
  const same = (a: FoundListing, b: FoundListing) =>
    vinIn(a) && vinIn(b) ? vinIn(a) === vinIn(b) : a.car.year === b.car.year && a.car.model === b.car.model && a.car.miles != null && b.car.miles != null && Math.abs(a.car.miles - b.car.miles) < ODOMETER_GAP;
  for (const f of found) {
    const cars = by.get(listingKey(f.url)) ?? [];
    const mine = cars.find((c) => same(c[0], f));
    if (mine) mine.push(f);
    else by.set(listingKey(f.url), [...cars, [f]]);
  }
  return [...by.values()].flat().map((rows) => {
    if (rows.length === 1) return rows[0];
    const [now, ...old] = [...rows].sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || b.id - a.id);
    const mine = [now, ...old].find((x) => x.track?.status) ?? [now, ...old].find((x) => x.track) ?? now;
    return {
      ...now, id: mine.id, track: mine.track, vin: now.vin ?? old.find((x) => x.vin)?.vin ?? null,
      car: old.reduce((car, x) => stickyAdverse(car, x.car), now.car),
      firstSeen: rows.reduce((a, x) => (Date.parse(x.firstSeen) < Date.parse(a) ? x.firstSeen : a), now.firstSeen),
      prices: rows.flatMap((x) => x.prices ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    };
  });
}

/** How many more miles another listing of the same VIN must show before this ad's miles are doubted. */
export const ODOMETER_GAP = 3_000;
export const ODOMETER_FLAG = "Miles went down";
export const VIN_MATCH_TEXT = "The VIN matches the ad (NHTSA)";
/** NHTSA decoded only part of it (no year, make or model): not a match, not a mismatch. */
export const VIN_PARTIAL_FLAG = "NHTSA's record of this VIN is incomplete";

/**
 * A fraud doubt about this exact car: its miles went down against an older listing of the VIN, or a dealer lists the
 * VIN of this "private seller", or what looks like its car. Such a car is still listed (with its warning) but never recommended: not in Top picks,
 * the new-deal notices or phone alerts.
 */
export const fraudDoubt = (r: Pick<Reviewed, "flags">) => (r.flags ?? []).some((f) => f.text.startsWith(ODOMETER_FLAG) || f.text.startsWith(DEALER_TOO_FLAG) || f.text.startsWith(DEALER_COPY_FLAG));
export const DEALER_TOO_FLAG = "A dealer lists this same VIN";
/** The same, when one of the two ads shows no VIN (`looksSame`). */
export const DEALER_COPY_FLAG = "A dealer lists what looks like this same car";

/** The shared "priced like a rebuilt or salvage car" rule (lib/deal/title-risk.ts). */
export { TITLE_RISK_SHARE } from "@/lib/deal/title-risk";
export const PAGE_WORDS_FLAG = "The dealer's own page says";
/** What's known, and no more: a low price can't say a title is branded (Amogh, 2026-12-31). */
export const TITLE_RISK_FLAG = "Unusually low price, title not on record yet";
export const BRANDED_COPY_FLAG = "Another ad for what looks like this car says its title is branded";
/** Why this car's title has to be checked before anything else (`titleRisk`, or cheaper than worse cars: `askedByWorse`), or null. */
export const titleDoubt = (r: Pick<Reviewed, "titleRisk" | "flags">): string | null =>
  !r.titleRisk && !r.flags.some((f) => f.text.startsWith(TITLE_RISK_FLAG)) ? null : r.flags.some((f) => f.text.startsWith(BRANDED_COPY_FLAG)) ? BRANDED_COPY_FLAG
    // Its dealer's other cars, the dealer page's words or the title model can ask too: then the price isn't the reason, and isn't said to be.
    : r.flags.some((f) => f.text.startsWith(TITLE_RISK_FLAG)) ? "Price is unusually low, and its title isn't on record yet" : "Its title is in question: check it before anything else";
/**
 * A clean title in a listing's own dated Carfax or AutoCheck section, with no accident, under `POLICY.titleDays` old: what `decide` already
 * takes as documented for a car at an ordinary price. TITLE_RECORD=on (Vercel) lets it answer the low-price question too. Off until four
 * runs in a row have counted what it would free (`WorkCounts.settles`): it changes which cars can be picks.
 */
export const TITLE_RECORD_ON = process.env.TITLE_RECORD === "on";
export function titleRecorded(car: Pick<MarketCar, "history">, now: Date): boolean {
  const h = car.history;
  const at = Date.parse(h?.asOf ?? "");
  return h?.title === "clean" && h.channel === "history-section" && !!h.provider && h.accidents === 0 && !h.damageReported && !h.totalLoss && !h.odometerProblem && at <= now.getTime() + 86_400_000 && now.getTime() - at < POLICY.titleDays * 86_400_000;
}
/**
 * Its title is an open question and nothing says it's branded: a low price, or a pattern, asked and no record has answered.
 * Such a car is never a pick, and its research goes on (./deep-plan, ./dealer-pages): on Dec 25, 2026 50 active cars, the
 * cheapest of all, had no place in any line of checks.
 */
export const titleOpen = (r: Pick<Reviewed, "titleRisk" | "stop" | "flags">): boolean =>
  r.titleRisk && !r.stop && !r.flags.some((f) => f.text.startsWith(BRANDED_COPY_FLAG) || f.text.startsWith(PAGE_WORDS_FLAG));
/** A car held for its low price alone whose dated clean title would free it with `TITLE_RECORD=on`; another reason to ask stays. */
export const recordSettles = (r: Reviewed, now: Date): boolean =>
  titleOpen(r) && r.flags.some((f) => f.text.startsWith(TITLE_RISK_FLAG)) && !r.flags.some((f) => f.text.startsWith(DEALER_PATTERN_FLAG) || f.text.startsWith("Title-risk model")) && titleRecorded(r.car, now);
export const DEALER_PATTERN_FLAG = "Every car this dealer lists here is priced well under typical";
export const NEW_ACCOUNT_FLAG = "A new Facebook account selling well under typical";
/**
 * Days until a car of the profile's marker search that wasn't seen again counts as "not seen": its searches go round every
 * model and area in days, not hours, so 3 days says nothing. The offer still has to be confirmed in the last 24 hours
 * to be recommended (lib/searches/eligibility), whatever this says.
 */
export const ROUND_DAYS = 14;
/** The `source` of a car from Auto.dev's feed (./feed-run), and the days until one it didn't show again counts as "not seen": its list goes round in five. */
export const FEED_SOURCE = "dealer feed";
export const FEED_DAYS = 6;
/** A new account selling well under typical (NEW_ACCOUNT_FLAG): a check on the page, never a phone alert of any kind. */
export const newAccountDoubt = (r: Pick<Reviewed, "flags">) => r.flags.some((f) => f.text.startsWith(NEW_ACCOUNT_FLAG));
/** A dealer's cars in one search, with a typical price, before its pattern counts (DEALER_PATTERN_FLAG). */
export const DEALER_PATTERN_MIN = 4;

/**
 * Who sells it, to see a dealer's pattern across a search: the dealer's name, else its own website's address (the
 * daily dealer search links each car to the dealer's site). Null for a private seller or an unnamed seller on a
 * marketplace.
 */
export function dealerOf(f: Pick<FoundListing, "url" | "car">): string | null {
  if (f.car.seller === "private") return null;
  const name = f.car.dealer?.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (name) return name;
  try {
    const host = new URL(f.url).hostname.replace(/^www\./, "");
    return /(?:^|\.)(?:facebook|craigslist|offerup|autotrader|cars|cargurus|carmax|carvana|truecar|autotempest|autolist|ebay|edmunds|privateauto)\.(?:com|org)$/.test(host) ? null : host;
  } catch {
    return null;
  }
}

/**
 * The clean title in words, by where it comes from: only a record (the owner's history check, Carfax via the feed) is
 * "on record"; the listing's own "clean title" is the seller's word (Dec 11: the board's tag, the phone alert and the
 * board's AI comparison all called it "on record").
 */
export function cleanTitleWords(from: "you" | "carfax" | "listing" | null): string {
  return from === "you" || from === "carfax" ? "clean title on record" : from === "listing" ? "the ad says clean title, not on record yet" : "no clean title on record yet";
}

/** Where this car's clean title is on record: the owner's own history check, Carfax via the dealer feed, or the listing. */
export function cleanTitleFrom(r: Pick<Reviewed, "source" | "car" | "track">): "you" | "carfax" | "listing" | null {
  if (r.track?.history === "problem" || r.track?.nicb === "record") return null;
  if (r.track?.history === "clean") return "you";
  if (r.car.cleanTitle !== true) return null;
  return r.source === "dealer" || r.source === "private seller" ? "carfax" : "listing";
}

/** In both "too cheap" warnings (lib/searches/deep-plan `nearMissOffer`). */
export const TOO_CHEAP = "too cheap to trust";

/**
 * The lowest believable asking price for a search's cars: below it, the review calls a car "too cheap to trust" (under
 * half of what the cheapest tenth of similar cars in the US ask), rounded down to $500 so the floor never cuts a car the
 * review would believe. The PC collector starts its Facebook and Craigslist searches here instead of at $1,000 (Amogh's
 * Dec 10 run: 16 of 23 cars were $1,000-$3,000 bait, because those searches sort cheapest first). Null without the
 * national picture (5+ cars). Never over half of the most he'll pay: the picture covers every year of the search, so a
 * search from 2014 to 2027 was never read below $9,000, where its older cars' best offers are (2026-12-27).
 */
export function baitFloor(s: { market?: SearchMarket | null; maxPrice?: number | null }): number | null {
  if (!s.market || s.market.n < 5 || !(s.market.p10 > 0)) return null;
  const low = s.maxPrice != null && s.maxPrice > 0 ? Math.min(s.market.p10, s.maxPrice) : s.market.p10;
  return Math.max(1_000, Math.floor((0.5 * low) / 500) * 500);
}

/**
 * Which cards from a Facebook or Craigslist page the collector should open (for their miles, VIN and words), each with
 * a score: lowest first, the most promising. Only cards that fit (a near miss, say over the price, stays over it on
 * its page) and are at or above the bait floor. The score is the asking price against the search's most he'll pay, so
 * the collector can rank cards from every page of a run together and spend its few opens a run on the cheapest real
 * cars (the Dec 11 run read 1,124 listings and could open 20, the first pages' cards in page order).
 */
export function openOrder(
  rows: { url: string; price: number; car: { miss?: unknown } }[],
  s: { maxPrice?: number | null; market?: SearchMarket | null },
): { u: string; score: number }[] {
  const floor = baitFloor(s);
  const top = s.maxPrice != null && s.maxPrice > 0 ? s.maxPrice : null;
  return rows
    .filter((r) => !r.car.miss && (floor == null || r.price >= floor))
    .map((r) => ({ u: r.url, score: top ? Math.round((r.price / top) * 1_000) / 1_000 : r.price }))
    .sort((a, b) => a.score - b.score);
}

/**
 * Nothing to settle but the VIN (and, with `title`, the title): every "check" on the car is the missing VIN, a title
 * question, or a plain fact (heavy use, days listed). A lien, a title in someone else's name, a payment app, a rushed
 * sale, a new account, dealer signs or miles not shown are more to settle, so the car isn't "only the VIN missing"
 * (overnight brief C2: a lien and a relative's title showed as a closest call).
 */
export function onlyVinMissing(r: Pick<Reviewed, "flags">, title = false): boolean {
  const plain = [/^No VIN in the listing/, /^Heavy use/, /^Listed \d+ days/];
  const titleQ = [new RegExp(`^${TITLE_RISK_FLAG}`), new RegExp(`^${DEALER_PATTERN_FLAG}`), /^Title-risk model/, /^This dealer's researched cars/];
  return r.flags.every((f) => f.level !== "check" || plain.some((x) => x.test(f.text)) || (title && titleQ.some((x) => x.test(f.text))));
}

/** No accident mentioned anywhere we can see (the listing, its feed, or a flag). */
export const noAccidentSeen = (r: Pick<Reviewed, "car" | "flags">) => r.car.accident !== "reported" && !r.flags.some((f) => /accident|record of damage/i.test(f.text) && f.level !== "good");

/** A VIN's web research (lib/ai/vin-research), as the review needs it. */
/** `source`: the page the first finding came from (null when nothing was found). */
export type ResearchNote = {
  verdict: "problem" | "damage" | "none";
  headline: string;
  at: string;
  source?: { label: string; url: string } | null;
  /** Facts from pages carrying the VIN: auction-sale records, miles, dates, title documents (lib/ai/vin-research). */
  records?: { site: string; auction: boolean; miles: number | null; date: string | null; doc: { state: string; kind: string } | null; price?: number | null }[];
  /** How many pages the search returned that show this VIN (0: the search didn't see the car at all). */
  seen?: number;
};

/**
 * Whether this car's title has really been checked online: a search answered, and if it found nothing, at least one
 * page it returned showed this VIN. A "nothing found" from a search that never saw the car is no check at all (Amogh,
 * 2026-12-07: the Brothers Camry, searched on Dec 6 when no page showed its VIN, read "No record online" under a green
 * "Good deal" while seven auction sites carried its Copart sale a day later).
 */
export const titleSearched = (r: Pick<Reviewed, "research">) => !!r.research && (r.research.verdict !== "none" || (r.research.seen ?? 0) > 0);

/**
 * `status`: how NHTSA's decode went. "no-answer" is a timeout or a failed request, never a result about the car;
 * "partial" is a decode missing the year, make or model.
 */
export type VinInfo = { valid: boolean; status?: "decoded" | "partial" | "no-answer" | "invalid"; year?: number | null; make?: string | null; model?: string | null; decoded?: DecodedVin };
export type Reviewed = FoundListing & {
  cost: number;
  perYear: number | null;
  typical: number | null;
  below: number | null;
  flags: Flag[];
  stop: boolean;
  /** Its number can't be what the car costs (./real-price): a down payment, most often. Nothing is worked out from it, and its flag is a "stop". */
  notPrice?: NotPrice;
  /** How much the price has come down since it was first seen (null: no drop). */
  drop: number | null;
  /** First found in the last 36 hours. */
  isNew: boolean;
  /** NHTSA's answer for its VIN this time (`VinInfo` status); missing when it wasn't asked. */
  vinStatus?: VinInfo["status"] | null;
  /** The search's price limit, for charges on top of the asking price (lib/searches/eligibility). */
  budget?: number | null;
  /** The search's miles-a-year limit, for a report's own figure next to the ad's (lib/searches/eligibility `mileageBasis`). */
  maxPerYear?: number | null;
  /** When this review was worked out (its clock): the decision's freshness rules are measured from it. */
  checkedAt?: string;
  /** The same car on other sites (same year, miles and price): one row, these links too. */
  alsoOn: { source: string; url: string; price: number }[];
  /** The listings folded into this one (`alsoOn`), whole: their own history facts still count (lib/searches/eligibility). */
  merged?: Reviewed[];
  /** This VIN's other listings with bad news, wherever they are now (`Sighting.news`): counted against it, never for it. */
  outside?: Sighting[];
  /** What this VIN's listings elsewhere, or his reports on them, say of its past (`Sighting.past`). */
  past?: HistoryFacts[];
  /** Some saved listings couldn't be read when this was worked out: another listing's bad news may be missing. */
  unread?: boolean;
  /**
   * Its deal among everything this search found, by how far under a typical price for its year and miles it is
   * (Amogh's lines: Great = top 1% with 20+ cars, Good = top quarter, Fair = middle half, Overpay = priciest quarter).
   * Null when it can't be judged (a serious warning, or no typical price).
   */
  tier: "great" | "good" | "fair" | "overpay" | null;
  /** The costs at which its label would change, for a car with two prices (lib/deal/offers `ratingHeld`). */
  cuts?: number[];
  /** Not seen in the latest searches: it may have sold. Also true for a car taken down (`gone`). */
  maybeSold: boolean;
  /**
   * Taken down: one of its listings' own page showed it's gone (lib/searches/listed `carGone`: a 404, the site's removed
   * or sold words), with when and what showed it. Never recommended or alerted; shown under "No longer listed".
   */
  gone?: GoneMark | null;
  /** When its page was last re-opened and still showed the car for sale (the collector's ledger). Says nothing about its price. */
  stillAt?: string | null;
  /** The price that listing's own page showed then (./page-ask), and when it came back after being taken down. */
  pageAsk?: { price: number; at: string } | null;
  backAt?: string | null;
  /** The last check of its listing's page, for a car still shown ("Couldn't check the listing on Dec 17 ..."). */
  listedNote?: string | null;
  /**
   * Priced like a rebuilt or salvage car (TITLE_RISK_SHARE or more under a typical price) with no clean title on
   * record: no deal label, never recommended, until the owner's history check says clean.
   */
  titleRisk: boolean;
  /** The free Carfax or AutoCheck report the dealer links from its listing page (found when the results open). */
  dealerReport?: { url: string; label: "Carfax" | "AutoCheck" } | null;
  /** Why its dealer's page was set aside: it isn't clearly this car's (lib/evidence/page-car). */
  pageAside?: string | null;
  /** What a web search for this VIN found (owners only), or null when it hasn't been researched. */
  research: ResearchNote | null;
  /**
   * The full free VinVerdict check, run by itself on good and great deals (app/searches/[id]): "ok" nothing serious,
   * "ask" no VIN yet, "stop" a serious finding; with the model year's recall count.
   */
  check?: { level: "ok" | "ask" | "stop"; text: string; recalls: number | null };
  /** VinVerdict's free check of its own words (lib/searches/listing-check); null when it couldn't run. */
  listing?: ListingCheck | null;
  /** What owners of its model year most report, with the maker's fix, as a question for the seller (lib/breaks). */
  breaksAsk?: string | null;
  /** He said Not interested to another listing of this VIN (another site or search): the car is passed here too. */
  passedElsewhere?: boolean;
  /** What his buyer policy needs to judge it, only while it's on (lib/profile/stamp): `decide` then always applies the policy. */
  buyer?: BuyerRow;
};

/** Not interested: on this listing, or on another listing of the same VIN (`passedElsewhere`). */
export const isPassed = (r: Pick<Reviewed, "track" | "passedElsewhere">) => r.track?.status === "passed" || !!r.passedElsewhere;

/** The last word in every ranking: by VIN, else listing address. Equal cars come out in one order, whatever order they arrived in. */
export const byCarKey = (a: Pick<Reviewed, "vin" | "car" | "url">, b: Pick<Reviewed, "vin" | "car" | "url">) => {
  const ka = (a.vin ?? a.car.vin ?? a.url).toUpperCase();
  const kb = (b.vin ?? b.car.vin ?? b.url).toUpperCase();
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

export const SEARCH_TIER_TEXT = { great: "Great deal", good: "Good deal", fair: "Fair price", overpay: "Overpay" } as const;

/** Where a found car came from, in words: MarketCheck's rows, Facebook, Craigslist, or the site's name. */
export function sourceName(f: Pick<FoundListing, "source" | "car">): string {
  if (f.source === "facebook") return "Facebook Marketplace";
  if (f.source === "craigslist") return "Craigslist";
  if (f.source === "dealer") return "Dealer (via MarketCheck)";
  if (f.source === "private seller") return "Private seller (via MarketCheck)";
  if (f.source === FEED_SOURCE) return "Dealer (via Auto.dev)";
  return f.source;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const name = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

// The seller's words that are a scam pattern or a serious problem (not "no VIN" or "no price": those are checks).
// The seller's words to settle before paying (scam-rule flags): shown as checks. A Craigslist post's "title status:
// missing" or "lien" said nothing on Auto search (Dec 11). Price, miles and VIN flags aren't here: the review judges
// those itself.
const AT_PAYING = new Set(["curbstoning", "lien", "title-washing", "pay-app", "rushed", "auction-broker", "carfax-withheld"]);
const SERIOUS = new Set(["pay-gift-card", "pay-wire", "pay-app-upfront", "deposit-first", "shipping-only", "seller-remote", "email-hidden", "title-brand", "odometer-unknown", "no-inspection", "story-title", "auction"]);

/**
 * Dealers whose cars here are all (3 in 4 or more) priced 15%+ under a typical price for their year and miles, with how
 * many cars and how far under. One share per car: a car syndicated on four sites is one car, not a pattern (overnight
 * brief AS-05).
 */
function dealerPatterns(cars: { dealer: string | null; key: string; cost: number; typical: number | null }[]): Map<string, { n: number; under: number }> {
  const pattern = new Map<string, { n: number; under: number }>();
  const byDealer = new Map<string, Map<string, number>>();
  for (const c of cars) {
    if (!c.dealer || !c.typical || c.typical <= 0) continue;
    const its = byDealer.get(c.dealer) ?? new Map<string, number>();
    its.set(c.key, Math.max(its.get(c.key) ?? 0, shareUnder(c.cost, c.typical)));
    byDealer.set(c.dealer, its);
  }
  for (const [d, its] of byDealer) {
    const shares = [...its.values()];
    const under = shares.filter((x) => x >= TITLE_RISK_SHARE).length;
    if (shares.length >= DEALER_PATTERN_MIN && under / shares.length >= 0.75) {
      const sorted = [...shares].sort((a, b) => a - b);
      pattern.set(d, { n: shares.length, under: sorted[Math.floor(sorted.length / 2)] });
    }
  }
  return pattern;
}

// Cars that fit first, then those just outside the search or to title-check first, then anything with a serious
// warning; best value first in each.
const orderOf = (r: Reviewed) => (r.stop ? 2 : r.car.miss || r.titleRisk ? 1 : 0);
const byWorth = (a: Reviewed, b: Reviewed) => orderOf(a) - orderOf(b) || (a.below != null && b.below != null ? b.below - a.below : a.cost - b.cost);

/** The scam rules' findings in an ad's own words, by the words and the day (the rules read a car's age). */
const adHits = new Map<string, RuleHit[]>();

type ReviewOptions = Parameters<typeof reviewFound>[2];
/**
 * The nationwide profile's marker search: every make and model at once. Each model is reviewed as a search of its own,
 * with a price model trained on its own listings (one trained on them all would price a Corolla by Camrys), never the
 * marker's. A dealer's pattern is looked for across all of its models, as in any search.
 */
function reviewEveryModel(found: FoundListing[], search: SearchInput, o: ReviewOptions): Reviewed[] {
  const now = o.now ?? new Date();
  const read = found.map((f) => ({ f, why: whyNot({ ...f.car, price: f.price }, search, now) }));
  // A listing that names a manual gearbox or a branded title is left out, but not when another listing of the same car is
  // here: what it says is about that car too, and dropping it would leave the good-looking ad alone.
  const here = new Set(read.flatMap((x) => (x.why === null ? carLinks(x.f) : [])));
  // So is one that doesn't say hybrid when another ad of the same car does.
  const speaks = new Set<string>(["manual", "title", "powertrain"]);
  const fits = read.flatMap(({ f, why }) => (why === null || (speaks.has(why) && carLinks(f).some((l) => here.has(l))) ? [{ ...f, car: { ...f.car, miss: undefined } }] : []));
  const seen = new Map<string, Sighting[]>();
  for (const s of o.sightings) {
    const same = seen.get(s.vin.toUpperCase());
    if (same) same.push(s);
    else seen.set(s.vin.toUpperCase(), [s]);
  }
  // Once for all models: read again for each of them, it was most of the time a list of thousands took.
  const branded = found.filter(saysBranded);
  // What every model's answer rests on, whatever the model (./model-memory).
  const common = [search.maxPrice, search.maxPerYear, sigOf(branded), !!o.listed?.size, !!o.unread, o.lastDealerRun ?? null, idOf(o.gen), idOf(o.breaks), idOf(o.buyer), idOf(o.title)];
  const groups = modelGroups(fits).map((g) => {
    const vins = new Set(g.rows.map((r) => (r.vin ?? r.car.vin ?? "").toUpperCase()).filter(Boolean));
    const clean = g.rows.filter((r) => (o.research?.[r.vin ?? r.car.vin ?? ""]?.verdict ?? "none") === "none");
    const sightings = [...vins].flatMap((v) => seen.get(v) ?? []);
    const named = [...new Set(g.rows.flatMap((r) => [r.vin, r.car.vin]).filter((v): v is string => !!v))];
    const urls = [...new Set([...g.rows, ...sightings].map((r) => r.url))];
    // Only its own cars' answers are handed on: every model read through all of them.
    const answers = Object.fromEntries([...new Set([...named, ...vins])].flatMap((v) => (o.vins[v] ? [[v, o.vins[v]]] : [])));
    const own = [common, g.model, g.hybrid, g.rows, sightings, [...new Set([...named, ...vins])].map((v) => [o.vins[v], o.research?.[v]]), urls.map((u) => [o.pages?.[u], o.listed?.get(listedKey(u))])];
    // Trained only when it's asked for: nothing is worked out for a model that hasn't changed.
    let options: ReviewOptions | null = null;
    const run = (lots?: ReviewOptions["lots"]) => remembered([own, lots?.size ? [...lots] : null], now, () => reviewFound(g.rows, { model: g.model, hybrid: g.hybrid, maxPrice: search.maxPrice, maxPerYear: search.maxPerYear }, { ...(options ??= { ...o, vins: answers, now, strict: true, branded, sightings, ...trainPriceModels(clean, now) }), lots, everyModel: true }));
    return { run, out: run() };
  });
  const every = (rs: Reviewed[]) => rs.flatMap((r) => [r, ...(r.merged ?? [])]);
  const lots = dealerPatterns(groups.flatMap((g) => every(g.out)).map((r) => ({ dealer: dealerOf(r), key: (r.vin ?? r.car.vin ?? r.url).toUpperCase(), cost: r.cost, typical: r.typical })));
  return groups.flatMap((g) => (lots.size && every(g.out).some((r) => lots.has(dealerOf(r) ?? "")) ? g.run(lots) : g.out)).sort(byWorth);
}

export function reviewFound(
  found: FoundListing[],
  search: Pick<SearchInput, "model" | "hybrid"> & Partial<SearchInput> & { market?: SearchMarket | null },
  o: { vins: Record<string, VinInfo>; sightings: Sighting[]; now?: Date; lastDealerRun?: string | null;
    /** The trained price models (`trainPriceModels`): `model` in price plus known fee, `askModel` in asking prices (for a car whose fee isn't known). */
    model?: PriceModel | null; askModel?: PriceModel | null; research?: Record<string, ResearchNote>; pages?: Record<string, { quote: string; level: "stop" | "check" }>; title?: { dealers: Map<string, { researched: number; records: number }>; model: TitleModel | null };
    /** What a car's own generation asks at similar miles (the market table: lib/searches/generation-price), for a generation with too few cars here. */
    gen?: (c: MarketCar) => GenPrice | null;
    /** The seller question from "What breaks next" for a car (lib/breaks `breaksQuestion`), worked out on the server. */
    breaks?: (c: MarketCar) => string | null;
    /** What the listings' own pages showed when the collector re-opened them (lib/searches/listed): a gone car is taken off. */
    listed?: Ledger;
    /** Some of his saved listings, or what's stored about their VINs, couldn't be read: no car here can be a pick. */
    unread?: boolean;
    /** His buyer policy is on (lib/profile/stamp `stampFor`): its limits replace the search's, and each car carries what its gates need. */
    buyer?: Stamp;
    /**
     * The nationwide profile is on: a listing that was taken down is never vouched for by an ad that may be another
     * seller's (they stay two offers unless both name the same seller), and a car isn't "maybe sold" for not being seen again.
     */
    strict?: boolean;
    /** Dealers with a pattern of far-too-low prices, already worked out across models (`reviewEveryModel`). */
    lots?: Map<string, { n: number; under: number }>;
    /** Every ad here that says its title is branded, of any model (`reviewEveryModel`): their copies are warned about. */
    branded?: FoundListing[];
    /** One model of the marker search (`reviewEveryModel`). */
    everyModel?: boolean },
): Reviewed[] {
  if (search.make && isProfileSearch({ make: search.make, model: search.model })) return reviewEveryModel(found, search as SearchInput, o);
  const now = o.now ?? new Date();
  const everyModel = !!o.everyModel;
  found = oneRow(found);
  // Kept from before the search's own filters: "clean title only" leaves these ads out, and a copy of the same car on
  // another site would never say why (2026-12-30: a 2017 Accord Hybrid branded on Craigslist, a good price on Autotrader).
  const branded = o.branded ?? found.filter(saysBranded);
  const dealers = byLook(found.filter(dealersOwn));
  const brandedLike = byLook(branded);
  // What's known of each VIN elsewhere: looked up for every car below.
  const seenOf = new Map<string, Sighting[]>();
  for (const s of o.sightings) {
    const same = seenOf.get(s.vin.toUpperCase());
    if (same) same.push(s);
    else seenOf.set(s.vin.toUpperCase(), [s]);
  }
  const sightingsFor = (v: string) => seenOf.get(v.toUpperCase()) ?? [];
  // Under the buyer policy only the model, the hybrid and the plug-in still say which cars belong here: a search's years,
  // price, miles and seller aren't requirements any more, and a branded title is shown as the reason it's out.
  const limits = o.buyer ? { ...search, minYear: 0, maxYear: 9_999, maxPrice: NATIONWIDE_SEDAN.hardPriceCeilingUsd, maxMiles: null, maxPerYear: null, seller: "all" as const, cleanTitle: false } : search;
  // NHTSA files a Scion under Toyota: read as the name ads and EPA use, or every Scion's VIN would be "another car's".
  const vins = o.buyer ? Object.fromEntries(Object.entries(o.vins).map(([v, x]): [string, VinInfo] => [v, { ...x, ...decodedName({ make: x.make ?? null, model: x.model ?? null }), ...(x.decoded ? { decoded: { ...x.decoded, ...decodedName(x.decoded) } } : {}) }])) : o.vins;
  // Each car checked against the search as it is now (its filters may have changed since it was found): it fits, it's
  // just outside (said), or it's dropped.
  if (search.make && search.minYear != null && search.maxYear != null) {
    const full = limits as SearchInput;
    found = found.flatMap((f): FoundListing[] => {
      const car = { ...f.car, price: f.price };
      if (whyNot(car, full, now) === null) return [{ ...f, car: { ...f.car, miss: undefined } }];
      const miss = nearMiss(car, full, now);
      return miss ? [{ ...f, car: { ...f.car, miss } }] : [];
    });
  }
  const every = found.map((f) => ({ ...f.car, price: f.price, url: f.url })) as MarketCar[];
  // Before anything is worked out from a price: a down payment shown as one teaches nothing and is compared with nothing.
  const readPrice = priceReader(every.map((c) => ({ price: c.price, car: c })), now);
  const notPrices = new Map(every.flatMap((c) => { const not = readPrice({ price: c.price, car: c }); return not ? [[c.url!, not] as const] : []; }));
  const cars = every.filter((c) => !notPrices.has(c.url!));
  // The simple yardstick: the middle price, moved by miles and model year where those were measured.
  const yardstick = (cs: MarketCar[]) => {
    const withMiles = cs.filter((c) => c.miles != null && c.year != null);
    const base = {
      middle: median(cs.map((c) => c.price + (c.fee?.amount ?? 0))),
      miles: median(withMiles.map((c) => c.miles!)),
      year: Math.round(median(withMiles.map((c) => c.year!))),
    };
    const measured = withMiles.length >= 6 ? slopesFrom(withMiles, { price: base.middle, miles: base.miles, year: base.year, hybrid: search.hybrid, model: search.model }) : { per10kMiles: null, perYear: null };
    // No measurable mileage slope (too few cars, or prices that don't fall with miles here): compare with the middle
    // price, moved by model year when that was measured.
    const slopes = cs.length >= 3 && measured.per10kMiles == null ? { per10kMiles: 0, perYear: measured.perYear ?? 0 } : measured;
    // The middle asking price, for a car whose dealer fee isn't known (like for like, as with the trained model).
    return { base, measured, slopes, askMiddle: median(cs.map((c) => c.price)) };
  };
  // A car far outside the miles of the cars it's compared with can't be judged against them: the yardstick would be
  // stretched past them (audit of the Dec 13 run: a 231,149-mile 2019 Accord Hybrid at $9,975 was a "Good deal" against
  // cars with far fewer miles). Like the trained model (`outsideModel`), no typical price: said, not guessed.
  const MILES_REACH = 25_000;
  const beyond = (c: MarketCar, span: [number, number] | null) => c.miles != null && span != null && (c.miles > span[1] + MILES_REACH || c.miles < span[0] - MILES_REACH);
  // Worked out per generation when a search spans several and a generation has 6+ cars (Amogh 2026-12-10: judge each
  // car against its own generation). Otherwise a 2016 was compared with the middle of 2016s and 2022s: older cars
  // looked priced like salvage ones and newer ones like overpays.
  // Looked up once for each model and year: thousands of cars are compared with each other below.
  const genKeys = new Map<string, string>();
  const genKey = (c: MarketCar) => {
    const k = `${c.make}|${c.model}|${c.year}`;
    let v = genKeys.get(k);
    if (v === undefined) {
      const g = generationOf(c.make, c.model, c.year);
      genKeys.set(k, (v = g ? `${g.make} ${g.model} ${g.name}` : ""));
    }
    return v;
  };
  const byGen = new Map<string, MarketCar[]>();
  for (const c of cars) {
    const same = byGen.get(genKey(c));
    if (same) same.push(c);
    else byGen.set(genKey(c), [c]);
  }
  /**
   * The middle asking price of cars here that should ask less: no newer, with MORE_MILES or more on top of this one's
   * miles (its own generation's, or any when that has too few). A search with a price limit never sees what low-mile cars
   * really ask, so its typical price stops near the limit whatever the miles: a 2026 Camry with 4,030 miles at $16,800
   * read "good" against $18,970 (loop, 2026-12-30). The limit only lowers this figure too, so it never accuses too much.
   */
  const MORE_MILES = 40_000;
  const once = new Set<string>();
  const byPrice = cars.filter((x) => {
    const k = x.vin ?? `${x.year}|${x.miles}|${x.price}`;
    return x.miles != null && x.year != null && !once.has(k) && !!once.add(k);
  }).sort((a, b) => a.price - b.price).map((x) => ({ price: x.price, miles: x.miles!, year: x.year!, vin: x.vin, url: x.url, fees: x.feesIncluded === true, gen: genKey(x) }));
  const askedByWorse = (c: MarketCar): { n: number; middle: number } | null => {
    if (c.miles == null || c.year == null) return null;
    // A price without the dealer's fees is never set against prices that include them.
    const worse = byPrice.filter((x) => x.url !== c.url && !(x.vin && x.vin === c.vin) && x.year <= c.year! && x.miles >= c.miles! + MORE_MILES && (c.feesIncluded === true || !x.fees));
    const mine = genKey(c);
    const own = worse.filter((x) => x.gen === mine);
    const use = own.length >= 5 ? own : worse;
    return use.length >= 5 ? { n: use.length, middle: use[(use.length - 1) >> 1].price } : null;
  };
  const whole = yardstick(cars);
  const valued = new Map<string, ReturnType<typeof byValue<MarketCar>>[number]>();
  const measuredOf = new Map<string, { per10kMiles: number | null }>();
  /** Cars judged against their generation in the market table (too few of them in this search to rank among). */
  const fromMarket = new Map<string, GenPrice>();
  for (const [k, cs] of byGen) {
    // A generation with too few cars in a search that spans several never borrows the others' prices (a 2023 Accord
    // got a 2015's typical price, $11,527, and its $11,858 looked fair; a believable $7,500 2013 Camry looked like
    // bait). It's judged against what its own generation asks at similar miles in the market table (`o.gen`), and
    // otherwise has no typical price: said, not guessed.
    if (k && byGen.size > 1 && cs.length < 6) {
      for (const c of byValue(cs, whole.base, { per10kMiles: null, perYear: null })) {
        const g = o.gen?.(c) ?? null;
        if (g) {
          fromMarket.set(c.url!, g);
          // Like for like: its price plus fee against the listings' price plus fee; else asking against asking (the
          // typical is then their middle asking price plus its own fee, so `below` is asking against asking).
          const b = genCompare(g, c);
          c.typical = b.withFee ? b.mid : g.mid + (c.fee?.amount ?? 0);
          c.below = c.typical - c.cost;
        }
        valued.set(c.url!, c);
        // "Too cheap to trust" from it only when it rests on 20+ listings.
        measuredOf.set(c.url!, { per10kMiles: g && !g.assumption ? 0 : null });
      }
      continue;
    }
    const y = k && cs.length >= 6 && byGen.size > 1 ? yardstick(cs) : whole;
    // The lowest and highest miles among the other listings: from the two ends of the list, not every row again for each car.
    const byMiles = cs.filter((x) => x.miles != null && x.year != null).sort((a, b) => a.miles! - b.miles!);
    const [low, high] = [byMiles.findIndex((x) => x.url !== byMiles[0].url), byMiles.findLastIndex((x) => x.url !== byMiles[byMiles.length - 1].url)];
    const ends = low < 0 ? byMiles : [...new Set([0, low, high, byMiles.length - 1])].sort((a, b) => a - b).map((k) => byMiles[k]);
    for (const c of byValue(cs, y.base, y.slopes)) {
      // Its own miles are part of the span, so a car only counts as beyond when the others are far from it.
      const others = ends.filter((x) => x.url !== c.url).map((x) => x.miles!);
      if (others.length && beyond(c, [others[0], others[others.length - 1]])) {
        c.typical = null;
        c.below = null;
      } else if (c.typical != null && c.fee?.amount == null && y.base.middle > 0) {
        // Its fee isn't known: its asking price against the middle asking price (moved the same way), never against a
        // middle that includes other cars' fees (its bare price would read about a fee under typical).
        c.typical = Math.round((c.typical * y.askMiddle) / y.base.middle);
        c.below = c.typical - c.cost;
      }
      valued.set(c.url!, c);
      measuredOf.set(c.url!, y.measured);
    }
  }
  for (const c of byValue(every.filter((x) => notPrices.has(x.url!)), { middle: 1, miles: 0, year: 0 }, { per10kMiles: null, perYear: null })) valued.set(c.url!, { ...c, typical: null, below: null });
  // The trained price model (age, miles, trim, region, seller), when it's good enough: its typical price replaces the
  // simpler yardstick, so each car is judged against its own trim and region. Like for like: a car with a known dealer
  // fee by its price plus fee against the model of price plus fee; one whose fee isn't known by its asking price
  // against the model of asking prices. Its bare price is only the floor of what it costs: against a typical that
  // includes fees it read about the fee under typical, and a car at the typical asking price could rank a Good deal.
  // Without a usable asking-price model it keeps the simpler yardstick.
  const model = modelUsable(o.model ?? null) ? o.model! : null;
  const askModel = modelUsable(o.askModel ?? null) ? o.askModel! : null;
  const modelFor = (c: Pick<MarketCar, "fee">) => (c.fee?.amount != null ? model : askModel);
  for (const c of valued.values()) {
    const m = modelFor(c);
    // A car outside the years and miles the model learned from keeps the simpler yardstick (no extrapolating).
    if (!m || notPrices.has(c.url!) || outsideModel(m, c)) continue;
    const t = predictPrice(m, { year: c.year, miles: c.miles, trim: c.trim, state: c.state, seller: c.seller }, now);
    if (t != null) {
      c.typical = t;
      c.below = t - c.cost;
    }
  }
  // The yardstick for "too cheap to trust": the national picture from the last daily search, else the dealer prices
  // this search has found (MarketCheck: the cheapest in the US, so a low yardstick, never a harsh one).
  const dealerPrices = found.filter((f) => !/facebook|craigslist/.test(f.source) && f.car.seller === "dealer" && !notPrices.has(f.url)).map((f) => f.price).sort((a, b) => a - b);
  const ref: { p10: number; said: string } | null =
    search.market && search.market.n >= 5
      ? { p10: search.market.p10, said: `10% of ${search.market.n.toLocaleString("en-US")} similar cars for sale in the US are listed under ${usd(search.market.p10)}` }
      : dealerPrices.length >= 5
        ? { p10: dealerPrices[Math.floor(dealerPrices.length * 0.1)], said: `10% of the ${dealerPrices.length} cheapest dealer listings this search found nationwide are under ${usd(dealerPrices[Math.floor(dealerPrices.length * 0.1)])}` }
        : null;

  // "Too cheap to trust" hides a car, and a real top-1% deal looks cheap: when the market table's own figure for the
  // car's generation at similar miles (20+ listings) puts its price within 30% of that generation's middle, the
  // search's yardstick isn't trusted alone (the live audit of 2026-12-11: a $7,500 2013 Camry Hybrid LE with 132,000
  // miles was called bait against a typical of $11,140 worked out from 2013-2017 cars).
  const marketSaysNormal = (c: MarketCar) => {
    const g = fromMarket.get(c.url!) ?? o.gen?.(c) ?? null;
    return !!g && !g.assumption && c.price >= 0.7 * g.mid;
  };
  // A dealer whose cars in this search are all (3 in 4 or more) priced 15%+ under a typical price for their year and
  // miles: the live run of 2026-12-13 had one dealer supply 13 of 57 "good deals", every one far under the market,
  // its pages saying "Fees Not Disclosed". That's the pattern of a lot selling rebuilt, auction or flood cars; a clean
  // title in a listing feed doesn't clear it (feeds only add bad news), his own history check does.
  const pattern = o.lots ?? dealerPatterns(found.flatMap((f) => {
    const c = valued.get(f.url);
    return c ? [{ dealer: dealerOf(f), key: (f.vin ?? c.vin ?? f.url).toUpperCase(), cost: c.cost, typical: c.typical }] : [];
  }));
  const out = found.map((f): Reviewed => {
    const c = valued.get(f.url)!;
    const flags: Flag[] = [];
    const perYear = c.miles != null && c.year != null ? milesPerYear(c.miles, c.year, now) : null;

    // The VIN.
    const vin = f.vin ?? c.vin;
    if (!vin) flags.push({ level: "check", text: "No VIN in the listing: ask the seller for it before going further" });
    else {
      const info = vins[vin];
      if (info && !info.valid) flags.push({ level: "stop", text: `The VIN ${vin} fails its check digit: it's mistyped or made up` });
      else if (info && (info.year || info.make || info.model)) {
        const off = [
          info.year && c.year && info.year !== c.year ? `year ${info.year}` : null,
          info.make && c.make && name(info.make) !== name(c.make) ? `make ${info.make}` : null,
          info.model && c.model && !sameModel(c.model, info.model, c.make) ? `model ${info.model}` : null,
        ].filter(Boolean);
        flags.push(off.length ? { level: "stop", text: `The VIN decodes to a different car (${off.join(", ")}, NHTSA): it may be copied from another car` }
          // Agreeing on what little it decoded isn't a match: the year, make and model all have to be there.
          : info.year && info.make && info.model ? { level: "good", text: VIN_MATCH_TEXT } : { level: "check", text: `${VIN_PARTIAL_FLAG}: check the VIN on the car itself` });
      }
      const elsewhere = sightingsFor(vin).filter((s) => s.vin === vin && s.url !== f.url);
      /** On another listing, not this one's older link. */
      const others = elsewhere.filter((s) => listingKey(s.url) !== listingKey(f.url));
      // The owner's own history or NICB check is about the VIN, not one listing: a problem it found on any listing of
      // this VIN (any search) takes this one out too (overnight brief AS-02: a "problem" check on the dealer's listing
      // left its copy on another site, in the overlapping search, on Best so far).
      const recorded = sightingsFor(vin).find((s) => s.vin === vin && (s.track?.history === "problem" || s.track?.nicb === "record"));
      if (recorded && f.track?.history !== "problem" && f.track?.nicb !== "record") flags.push({ level: "stop", text: `Your ${recorded.track?.history === "problem" ? "history check" : "NICB VINCheck"} of this VIN (on another listing of it, ${recorded.source}) found a problem: skip it` });
      // Another ad's down payment isn't this car's other price.
      const other = others.find((s) => Math.abs(s.price - f.price) >= 300 && s.price >= LEAST * f.price);
      if (other) flags.push({ level: "check", text: `The same VIN is also listed at ${usd(other.price)} (${other.source}): ask which price is real, and who owns it` });
      // Miles never go down. The same VIN listed elsewhere with clearly more miles than this ad: a rolled-back
      // odometer, or a typo in one of the ads. Either way the buyer must see the odometer before paying.
      // A "private seller" whose car's VIN a dealer also lists: the dealer posing as a private seller (curbstoning), or
      // someone using a dealer's car (its VIN and photos) to take a deposit. MarketCheck's dealer rows count as dealers,
      // and so does a listing that says so itself: its price includes dealer fees, or it sells like a dealer (Dec 24: a
      // "private" 2014 Accord Touring on Facebook, on Autotrader with "price includes dealer fees"). A big site's name
      // alone doesn't: those mix dealers and private sellers.
      const dealerToo = c.seller === "private" ? others.find((s) => s.source === "dealer")
        ?? found.find((x) => x.url !== f.url && (x.vin ?? x.car.vin) === vin && x.car.seller === "dealer" && (x.car.feesIncluded === true || !!x.car.dealerSigns)) : undefined;
      if (dealerToo) flags.push({ level: "check", text: `${DEALER_TOO_FLAG} at ${usd(dealerToo.price)}: the "private seller" may be the dealer, or someone using the dealer's car to take a deposit. Ask to see the title in the seller's name before any money` });
      // Only when the higher-miles listing is the older one: a newer listing with more miles is just a car driven since.
      const older = (s: Sighting) => !!s.firstSeen && Date.parse(s.firstSeen) <= Date.parse(f.firstSeen);
      const more = c.miles != null ? elsewhere.filter((s) => s.miles != null && s.miles - c.miles! >= ODOMETER_GAP && older(s)).sort((a, b) => b.miles! - a.miles!)[0] : undefined;
      if (more) flags.push({ level: "check", text: `${ODOMETER_FLAG}: the same VIN is listed with ${more.miles!.toLocaleString("en-US")} miles (${more.source}), ${(more.miles! - c.miles!).toLocaleString("en-US")} more than this ad. Miles never go down: ask for a photo of the odometer and check a history report's mileage before paying (a rolled-back odometer, or a typo in one ad)` });
    }

    // The same without a VIN on both ads (run audit 2026-12-30: a "private" 2014 Camry Hybrid on Facebook at $4,950 with no
    // VIN and 191,200 miles was a dealer's in the same town, with its VIN, 191,176 miles and $5,398 with fees).
    // The ad that names the dealer, or gives the VIN, before a copy that does neither.
    const known = (d: FoundListing) => 2 * Number(!!d.car.dealer) + Number(!!(d.vin ?? d.car.vin));
    const atDealer = c.seller === "private" && !flags.some((x) => x.text.startsWith(DEALER_TOO_FLAG)) ? (dealers.get(lookKey(f)) ?? []).filter((d) => d.url !== f.url && looksSame(f, d)).sort((a, b) => known(b) - known(a))[0] : undefined;
    if (atDealer) {
      const itsVin = atDealer.vin ?? atDealer.car.vin;
      flags.push({ level: "check", text: `${DEALER_COPY_FLAG}: ${atDealer.car.dealer ?? sourceName(atDealer)}, ${usd(atDealer.price)}${atDealer.car.miles != null ? `, ${atDealer.car.miles.toLocaleString("en-US")} miles` : ""}. The "private seller" may be the dealer, or someone using the dealer's car to take a deposit.${itsVin ? ` The VIN there is ${itsVin}: make sure this car has the same one.` : ""} Ask to see the title in the seller's name before any money` });
    }

    // A hybrid in a model year that had none (FuelEconomy.gov lists no 2013 or 2016 Accord Hybrid): a gas car sold as
    // a hybrid, or the wrong year.
    if (c.hybrid === true && noHybridThatYear(c.make, c.model, c.year)) {
      flags.push({ level: "check", text: `${c.make} made no ${c.model} Hybrid for ${c.year} (FuelEconomy.gov): it's a gas ${c.model} sold as a hybrid, or the year is wrong. Check the VIN and the badge` });
    }

    // The seller's own words (collected listing pages).
    let newAccount = false;
    if (c.adText) {
      const text = c.adText;
      for (const h of remember(() => evaluateScamRules({ text, listing: parseListing(text), now }).hits, `${now.toDateString()}|${text}`, adHits)) {
        if (h.id === "new-account") newAccount = true;
        if (SERIOUS.has(h.id)) flags.push({ level: "stop", text: h.title });
        else if (h.id === "accident-reported") flags.push({ level: "check", text: "The listing mentions an accident" });
        else if (h.id === "ebay-checkout") flags.push({ level: "check", text: "Asks you to buy through eBay: open its eBay page yourself (not from a link or an emailed invoice), check the VIN and seller match this ad, and pay only in eBay's own checkout" });
        else if (AT_PAYING.has(h.id)) flags.push({ level: "check", text: `${h.title}: ${h.reason}` });
      }
    } else if (c.titleBranded) flags.push({ level: "stop", text: "The listing says the title is branded (salvage, rebuilt or similar)" });
    // A Facebook or Craigslist "private" listing that sells like a dealer's (lib/deal/collect `dealerSignsOf`).
    if (c.dealerSigns) flags.push({ level: "check", text: `Sells like a dealer (${c.dealerSigns}): ask for the dealership's name and license and the out-the-door price with every fee, and make sure the title is in the seller's name or the dealership's` });
    // A seller whose own website name says it sells salvage or wrecked cars (lib/deal/title-risk).
    // A Facebook seller whose reviews say a car they sold had a branded title (lib/deal/collect `reviewsSayBranded`).
    if (c.reviewsBranded) flags.push({ level: "stop", text: "Its seller's reviews say a car they sold had a salvage or rebuilt title: this one's title may be branded too. Ask to see the title and check the VIN's title history before anything else" });
    const salvageSeller = salvageSellerOf(f.url);
    if (salvageSeller) flags.push({ level: "stop", text: `Sold by ${salvageSeller}, whose name says it sells salvage or wrecked cars: its title is likely branded. Check the VIN's title history before anything else` });

    // Price.
    const m = ref;
    // The cheapest tenth is of every year searched: an older car is held to half of its own typical price when that's less.
    const not = notPrices.get(f.url);
    if (not) flags.push({ level: "stop", text: notPriceText(not, c.adText) });
    else if (m && c.price < 0.5 * Math.min(m.p10, c.typical ?? m.p10)) {
      // Under half of what the cheapest tenth of similar cars in the whole US ask: bait, a down payment shown as the
      // price, or a car with a serious problem.
      flags.push({ level: "stop", text: `Under half of what the cheapest similar cars ask (${m.said}): ${TOO_CHEAP}, often bait or a down payment shown as the price` });
    } else if ((modelFor(c) || measuredOf.get(f.url)?.per10kMiles != null) && c.typical != null && c.cost < 0.7 * c.typical && !marketSaysNormal(c)) flags.push({ level: "stop", text: `About ${usd(c.typical - c.cost)} under a typical price for its year and miles: ${TOO_CHEAP} (a branded title, damage, or bait)` });

    // The title. The owner's own history check decides; otherwise a car priced far under typical with no clean title
    // on record is priced like a rebuilt or salvage one (its dealer's page rarely says so).
    // A web search for this exact VIN: a salvage, total-loss, theft, flood or brand record is serious; a damage record
    // is a check (and counts as an accident). Finding nothing adds no flag: it isn't proof of anything.
    const vinNow = f.vin ?? c.vin;
    const research = vinNow ? o.research?.[vinNow] ?? null : null;
    if (research?.verdict === "problem") {
      // A car sold through an insurance auction and now on a dealer's lot: the usual rebuilt flip.
      const sold = research.records?.find((x) => x.auction);
      const soldFor = research.records?.find((x) => x.auction && x.price != null);
      flags.push({ level: "stop", text: sold && c.seller !== "private" ? `${research.headline.replace(/[.\s]+$/, "")}. Sold at auction${sold.date ? ` (${sold.date})` : ""}${soldFor ? ` for ${usd(soldFor.price!)} (${soldFor.site})` : ""} and now on a dealer's lot${soldFor ? ` at ${usd(f.price)}` : ""}: the usual rebuilt flip` : research.headline });
    }
    // Miles on a record of this VIN (an auction sale, another listing) higher than this ad's: miles never go down.
    const higher = c.miles != null ? (research?.records ?? []).filter((x) => x.miles != null && x.miles - c.miles! >= ODOMETER_GAP).sort((a, b) => b.miles! - a.miles!)[0] : undefined;
    // An auction-record page is one car; another page (an inventory list) could hold several, so only a check.
    if (higher) flags.push({ level: higher.auction ? "stop" : "check", text: `${ODOMETER_FLAG}: ${higher.site} recorded ${higher.miles!.toLocaleString("en-US")} miles${higher.date ? ` (${higher.date})` : ""}, ${(higher.miles! - c.miles!).toLocaleString("en-US")} more than this ad. Miles never go down: a rolled-back odometer or a typo; see the odometer and a history report before paying` });
    // A branded title document from one state, the car now for sale in another: brands can drop off when a car is
    // retitled elsewhere (title washing).
    const doc = (research?.records ?? []).map((x) => x.doc ? { ...x.doc, site: x.site, auction: x.auction } : null).find((d) => d && d.kind !== "clean");
    if (doc && c.state && doc.state !== c.state.toUpperCase()) flags.push({ level: doc.auction ? "stop" : "check", text: `Title washing risk: ${doc.site} shows a ${doc.state} ${doc.kind} for this VIN, and it's now for sale in ${c.state}. A brand can drop off when a car is retitled in another state: the title in hand must still say it, and NICB VINCheck shows the loss` });
    // What the dealer's own listing page says about the title, in its words (lib/deal/history-link `pageTitleWords`).
    const pageWords = o.pages?.[f.url] ?? null;
    if (pageWords) flags.push({ level: pageWords.level, text: `${PAGE_WORDS_FLAG}: “${pageWords.quote}”${pageWords.level === "stop" ? ". A branded title: skip it unless you want a rebuilt car" : ". Ask about the title and history before anything else"}` });
    // The owner's NICB VINCheck result (one click in the tracker).
    if (f.track?.nicb === "record") flags.push({ level: "stop", text: "NICB VINCheck (your check): a total-loss or theft record for this VIN: skip it" });
    else if (research?.verdict === "damage") flags.push({ level: "check", text: `${research.headline}: ask the seller about it and see the history report` });
    if (f.track?.history === "problem") flags.push({ level: "stop", text: "Your history check found a problem (salvage, rebuilt, total loss or accident): skip it" });
    else if (f.track?.history === "clean") flags.push({ level: "good", text: "Your history check: clean title, no accidents" });
    const gap = shareUnder(c.cost, c.typical);
    const noStop = !flags.some((x) => x.level === "stop");
    const recorded = titleRecorded(c, now);
    const cleanOnRecord = !!cleanTitleFrom({ source: f.source, car: c, track: f.track }) || (TITLE_RECORD_ON && recorded);
    const priced = noStop && pricedLikeBranded(c.cost, c.typical, cleanOnRecord);
    if (priced) {
      flags.push({
        level: "check",
        text: `${TITLE_RISK_FLAG}: about ${Math.round(gap * 100)}% (${usd(c.typical! - c.cost)}) under a typical price. Cars with a branded title often ask this little, and so do real bargains: before anything else, check the VIN free with NICB VINCheck and search the VIN on the web for salvage-auction photos`,
      });
    }
    // Cheaper than cars that should ask less: said when the typical price above didn't already. That typical price can't be
    // right for this car, so it isn't rated against it. It keeps its turn for a free deep check, which may settle the title.
    const worse = noStop && !cleanOnRecord && !priced ? askedByWorse(c) : null;
    const underWorse = !!worse && f.price < worse.middle;
    if (underWorse) {
      c.typical = null;
      c.below = null;
      flags.push({
        level: "check",
        text: `${TITLE_RISK_FLAG}: ${usd(f.price)} is less than the middle price (${usd(worse.middle)}) of ${worse.n} cars here that are no newer and have at least ${MORE_MILES.toLocaleString("en-US")} more miles. Cars with a branded title often ask this little, and so do real bargains: before anything else, check the VIN free with NICB VINCheck and search the VIN on the web for salvage-auction photos`,
      });
    }
    // What the owner's own research has taught (lib/searches/title-model): a dealer whose researched cars had records,
    // and the title-risk model. Each can only raise a title question, never clear one; a clean title on record wins.
    let learned = false;
    if (noStop && !cleanOnRecord && o.title) {
      const dw = c.seller !== "private" ? dealerWarning(c.dealer, o.title.dealers) : null;
      if (dw) flags.push({ level: "check", text: dw });
      const facts = { under: c.typical ? (c.typical - c.cost) / c.typical : null, cleanTitle: c.cleanTitle === true, year: c.year, source: f.source, seller: c.seller, daysListed: c.daysListed, perYear };
      const score = research ? null : titleRiskScore(o.title.model, facts, now);
      if (score != null && score >= 0.5) flags.push({ level: "check", text: `Title-risk model: about ${Math.round(score * 100)}% of researched cars like this had a salvage, total-loss or damage record online (learned from ${o.title.model!.n} researched VINs). Research this VIN before anything else` });
      learned = !!dw || (score != null && score >= 0.5);
    }
    const lot = noStop && f.track?.history !== "clean" ? pattern.get(dealerOf(f) ?? "") : undefined;
    if (lot) flags.push({ level: "check", text: `${DEALER_PATTERN_FLAG} (${lot.n} cars, typically ${Math.round(lot.under * 100)}% under): a pattern seen with rebuilt, auction or flood cars. Get the title status in writing and check the VIN free with NICB VINCheck before going further` });
    // Another ad of what looks like this car that says its title is branded (one with this VIN is counted by VIN already).
    const copy = f.track?.history !== "clean" && !saysBranded(f) ? brandedLike.get(lookKey(f))?.find((b) => b.url !== f.url && looksSame(f, b)) : undefined;
    if (copy) flags.push({ level: "check", text: `${BRANDED_COPY_FLAG} (salvage, rebuilt or similar): ${sourceName(copy)}, ${usd(copy.price)}, the same year${copy.car.miles != null && copy.car.miles === c.miles ? ` and the same ${c.miles.toLocaleString("en-US")} miles` : `${copy.car.miles != null ? `, about the same miles (${copy.car.miles.toLocaleString("en-US")})` : ""} and the same price`}. Get this one's VIN and check it free with NICB VINCheck before going further` });
    const titleRisk = priced || learned || !!lot || pageWords?.level === "check" || !!copy;
    // A Facebook account joined this year or last, selling 15%+ under a typical price: alone each is common (people join
    // to sell one car; a real bargain happens), together they're how fake listings take a deposit (run of Dec 15, 7:48
    // PM: a 2017 Camry Hybrid XLE at $9,950 from an account joined in 2026). The ad's "clean title" doesn't settle it.
    if (newAccount && noStop && gap >= TITLE_RISK_SHARE && f.track?.history !== "clean") {
      flags.push({ level: "check", text: `${NEW_ACCOUNT_FLAG} (about ${Math.round(gap * 100)}% under): how fake listings take a deposit for a car that isn't theirs. See the car in person and the seller's ID matching the name on the title before any money, and never pay a deposit to hold it` });
    }
    const first = f.prices[0]?.p;
    const drop = first != null && first > f.price && !not && !notADrop(c, first, f.price) ? first - f.price : null;
    if (drop && drop >= 100) flags.push({ level: "good", text: `Price down ${usd(drop)} since first seen` });

    // Just outside the search.
    if (c.miss) flags.push({ level: "check", text: `Just outside your search: ${c.miss === "perYear" ? `over your miles a year${perYear != null ? ` (about ${Math.round(yearlyMiles(c, now)!).toLocaleString("en-US")})` : ""}` : c.miss === "miles" ? "over your miles" : "up to 10% over your price"}` });

    // Use and history.
    if (perYear != null && perYear > HEAVY_USE_PER_YEAR) flags.push({ level: "check", text: `Heavy use: about ${perYear.toLocaleString("en-US")} miles a year` });
    // Miles too few to be the odometer are unknown (lib/deal/collect `tooFewMiles`), but they were shown: "Driven 300 miles"
    // on a 2018 Camry whose other ads said 289,000 (run audit 2026-12-31).
    const few = c.miles == null && c.adText ? parseListing(c.adText).miles : null;
    if (c.miles == null) flags.push({ level: "check", text: tooFewMiles(few, c.year, now) ? `The ad says ${few!.toLocaleString("en-US")} miles, which can't be right for a ${c.year}: sellers often leave off the thousands. Ask for a photo of the odometer` : "Miles not shown: ask, or open the listing" });
    if (c.daysListed != null && c.daysListed > 150) flags.push({ level: "check", text: `Listed ${c.daysListed} days: ask why it hasn't sold, and that it's still there` });
    if (c.oneOwner) flags.push({ level: "good", text: "One owner (Carfax)" });
    if (c.cleanTitle) flags.push({ level: "good", text: "Clean title stated" });

    // Gone from the latest searches: MarketCheck rows not in its last daily run; collected ones (Facebook, Craigslist,
    // the big sites, which the PC visits in turn about daily) not seen for 3 days.
    const fromFeed = f.source === "dealer" || f.source === "private seller";
    const maybeSold = fromFeed
      ? !!o.lastDealerRun && Date.parse(f.lastSeen) < Date.parse(o.lastDealerRun) - 3_600_000
      : now.getTime() - Date.parse(f.lastSeen) > (everyModel ? ROUND_DAYS : f.source === FEED_SOURCE ? FEED_DAYS : 3) * 86_400_000;
    if (maybeSold) flags.push({ level: "check", text: `Not seen in the latest searches (last seen ${f.lastSeen.slice(0, 10)}): it may have sold; check it's still there before going` });
    // Not interested is about the car: another listing of this VIN he passed on (any search) passes this one, unless he
    // is working on this one in the tracker. Undo on the listing he passed brings both back.
    const vinP = f.vin ?? c.vin;
    const passedElsewhere = !f.track?.status && !!vinP && sightingsFor(vinP).some((s) => s.vin === vinP && s.track?.status === "passed");
    return { ...f, ...(not ? { notPrice: not } : {}), cost: c.cost, perYear, typical: c.typical, below: c.below, flags, stop: flags.some((x) => x.level === "stop"), drop, isNew: now.getTime() - Date.parse(f.firstSeen) < 36 * 3_600_000, checkedAt: now.toISOString(), alsoOn: [], tier: null, maybeSold, titleRisk, research, vinStatus: vin ? vins[vin]?.status ?? null : null, budget: limits.maxPrice ?? null, maxPerYear: limits.maxPerYear ?? null, listing: listingCheck({ url: f.url, price: f.price, car: f.car }, vin ? vins[vin]?.decoded ?? null : null), ...(o.buyer ? { buyer: o.buyer(c, vin ? vins[vin]?.decoded ?? null : null) } : {}), ...(passedElsewhere ? { passedElsewhere } : {}) };
  });

  // The same car on several sites (same year and miles, price within $300, or the same VIN): one row, the others as
  // "also listed on" links. The kept one is the one he's working on in the tracker, else the one he said Not interested
  // to (so the car stays passed when it turns up on another site, and Undo reaches that listing), then one that fits the search (a listing just outside it doesn't
  // hide one inside it), then the one with the most to go on (a VIN, a photo, a known fee). Another seller's listing of
  // it stays its own offer (sameSeller).
  // Before a photo or a fee, a listing that still opens: not one that went quiet, was taken down or refused to be read
  // (2026-12-26: a dealer's own ad was folded under the big site's blocked one, so its link, price and age were the blocked one's).
  const opens = (r: Reviewed) => !r.maybeSold && (o.listed?.get(listedKey(r.url))?.state ?? "listed") === "listed";
  // An ad with a real price stands for the car before one that only shows a down payment.
  const score = (r: Reviewed) => (r.notPrice ? -30 : 0) + (r.track?.status ? (r.track.status === "passed" ? 32 : 64) : 0) + (r.car.miss ? 0 : 16) + (r.vin ? 8 : 0) + (opens(r) ? 4 : 0) + (r.car.photo ? 2 : 0) + (r.car.fee?.amount != null || r.car.feesIncluded === true ? 1 : 0);
  const down = (r: Reviewed) => o.listed?.get(listedKey(r.url))?.state === "gone" || (!!r.car.adText && !!goneWords(r.car.adText, r.car.model, r.vin ?? r.car.vin));
  /** With the profile on, a listing taken down joins a live one only when both name one seller: else the live ad would vouch for it. */
  const mayJoin = (a: Reviewed, b: Reviewed) => !o.strict || down(a) === down(b) || (!!a.car.dealer && !!b.car.dealer && sameSeller(a, b));
  const kept: Reviewed[] = [];
  // The ones a listing can be folded into share its VIN or its model year (`sameCar`): looked up, in the order they were kept.
  const keptAt = new Map<Reviewed, number>();
  const keptBy = new Map<string, Reviewed[]>();
  const hold = (k: string, r: Reviewed) => { const same = keptBy.get(k); if (same) same.push(r); else keptBy.set(k, [r]); };
  const near = (r: Reviewed) => [...(keptBy.get(`y${r.car.year}`) ?? []), ...(r.vin ? keptBy.get(`v${r.vin}`) ?? [] : [])].sort((a, b) => keptAt.get(a)! - keptAt.get(b)!);
  // Ties go to the listing with a history summary read, then by link: never to whichever page arrived first.
  const read = (r: Reviewed) => (r.car.history && !r.car.history.unread ? 1 : 0);
  for (const r of [...out].sort((a, b) => score(b) - score(a) || read(b) - read(a) || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))) {
    const twin = near(r).find((k) => k.url !== r.url && (k.vin && r.vin ? k.vin === r.vin : sameCar(k, r) && sureOfIt(k, r)) && sameSeller(k, r) && mayJoin(k, r));
    if (twin) {
      twin.alsoOn.push({ source: sourceName(r), url: r.url, price: r.price });
      (twin.merged ??= []).push(r);
      // Found before under its other listing: not a new car (a repost isn't a new deal to announce).
      if (Date.parse(r.firstSeen) < Date.parse(twin.firstSeen)) {
        twin.firstSeen = r.firstSeen;
        twin.isNew = r.isNew;
      }
      // Still listed elsewhere (or reposted): not "may have sold" because one of its listings went quiet.
      if (twin.maybeSold && !r.maybeSold) {
        twin.maybeSold = false;
        twin.flags = twin.flags.filter((x) => !/^Not seen in the latest searches/.test(x.text));
      }
    } else {
      keptAt.set(r, kept.length);
      kept.push(r);
      hold(`y${r.car.year}`, r);
      if (r.vin) hold(`v${r.vin}`, r);
    }
  }
  for (const k of kept) {
    const other = k.alsoOn.find((a) => Math.abs(a.price - k.price) >= 100);
    if (!other) continue;
    // Only prices on the same money have a lower one: a price with the dealer's fees in it, a known fee on one side or a
    // conditional discount makes them two offers to ask about (lib/deal/offers).
    const o2 = k.merged?.find((x) => x.url === other.url)?.car;
    const alike = (k.car.feesIncluded === true) === (o2?.feesIncluded === true) && (k.car.fee?.amount ?? null) === (o2?.fee?.amount ?? null) && !k.car.priceTerms && !o2?.priceTerms;
    k.flags.push({ level: "good", text: `Also listed on ${other.source} at $${other.price.toLocaleString("en-US")}: ${alike ? "ask for the lower price" : "ask which is the cash price, and what each includes"}` });
  }

  // This search's own rows are its twins (lib/searches/eligibility `twinsByVin`); these are the VIN's listings elsewhere,
  // or an older row of one of them that said something this one no longer does.
  const here = out.filter((r) => r.vin ?? r.car.vin);
  for (const k of kept) {
    const v = (k.vin ?? k.car.vin ?? "").toUpperCase();
    const outside = v ? sightingsFor(v).filter((s) => !here.some((r) => saysAsMuch(r, s)) && (s.news || s.track?.reports?.length)) : [];
    if (outside.length) k.outside = outside;
    const past = v ? sightingsFor(v).flatMap((s) => [s.past, ...(s.track?.reports ?? []).map((a) => pastOf({ history: a.facts }))]).filter((h): h is HistoryFacts => !!h) : [];
    if (past.length) k.past = past;
    if (o.unread) k.unread = true;
  }

  // Taken down (Amogh 2026-12-17): a listing's own page showed it's gone. The whole car leaves every pick and alert (it
  // is also "maybe sold", which they all leave out); another listing brings it back only with the same VIN listed again.
  const said = (r: Reviewed) => {
    const words = r.car.adText && r.car.seenAt ? goneWords(r.car.adText, r.car.model, r.vin ?? r.car.vin) : null;
    return words ? { at: r.car.seenAt!, signal: words } : null;
  };
  if (o.listed?.size || out.some(said)) {
    const byUrl = new Map(out.map((r) => [r.url, r]));
    for (const k of kept) {
      const urls = [k.url, ...k.alsoOn.map((a) => a.url)];
      const listings = urls.flatMap((u) => {
        const r = byUrl.get(u);
        return r ? [{ url: r.url, vin: r.vin ?? r.car.vin ?? null, firstSeen: r.firstSeen, kept: r.track?.kept ?? null, said: said(r) }] : [];
      });
      const g = carGone(listings, o.listed);
      if (g) {
        k.gone = g;
        k.maybeSold = true;
        k.flags = [...k.flags.filter((x) => !/^Not seen in the latest searches/.test(x.text)), { level: "check", text: goneText(g) }];
      } else {
        k.listedNote = urls.map((u) => listedNote(u, o.listed)).find(Boolean) ?? null;
        // A later read that failed doesn't undo the one that worked.
        const seen = urls.flatMap((u) => o.listed?.get(listedKey(u)) ?? []).filter((e) => e.state !== "gone");
        k.stillAt = seen.flatMap((e) => e.listedAt ?? []).sort().at(-1) ?? null;
        k.backAt = seen.flatMap((e) => e.backAt ?? []).sort().at(-1) ?? null;
        const own = o.listed?.get(listedKey(k.url));
        k.pageAsk = own?.price && own.listedAt && own.state !== "gone" ? { price: own.price, at: own.listedAt } : null;
      }
    }
  }

  // Deal labels: rank by how far under typical (as a share of it) among the cars that can be judged. A car priced like
  // a rebuilt or salvage one gets none ("Check title first"): a deal label would vouch for it.
  // Ranked within each generation (Amogh 2026-12-10: price limits by generation, "find top 1% deal"): a 2016 is
  // compared with 2013-2017 cars, a 2022 with 2018-2024 ones. Great (the top 1%) needs 20+ cars of its generation.
  // A car judged against its generation in the market table (unless the trained model priced it) is placed in that
  // generation's asking prices: under the cheapest quarter is Good, the middle half Fair, over it Overpay. Never Great:
  // the table gives quarters, not the top 1%.
  const marketGen = (r: Reviewed) => {
    const m = modelFor(r.car);
    return m && !outsideModel(m, r.car) ? null : fromMarket.get(r.url) ?? null;
  };
  const judged = kept.filter((r) => !r.stop && !r.titleRisk && r.typical != null && r.typical > 0 && !marketGen(r));
  for (const r of kept) {
    const g = marketGen(r);
    // Unknown miles get no label: the generation's prices at every mileage can't say whether it's cheap (audit of the
    // Dec 22 14:05 run: a 2014 Camry XLE Hybrid at $8,149 with no miles in the feed was Good; its page says 183k).
    if (!g || r.stop || r.titleRisk || r.car.miles == null) continue;
    const b = genCompare(g, { price: r.price, fee: r.car.fee });
    const at = genPlace(b.value, b);
    r.tier = at === "below" ? "good" : at === "inside" ? "fair" : "overpay";
    r.cuts = [b.low - 1, b.high];
  }
  const ratio = (r: Reviewed) => r.cost / r.typical!;
  const pools = new Map<string, Reviewed[]>();
  for (const r of judged) {
    const g = generationOf(r.car.make, r.car.model, r.car.year);
    const k = g ? `${g.make} ${g.model} ${g.name}` : "";
    pools.set(k, [...(pools.get(k) ?? []), r]);
  }
  for (const pool of pools.values()) {
    const sorted = [...pool].sort((a, b) => ratio(a) - ratio(b));
    const line = (share: number) => ratio(sorted[Math.floor(share * (sorted.length - 1))]);
    const firstAt = new Map<number, number>();
    const lastAt = new Map<number, number>();
    sorted.forEach((r, k) => { const v = ratio(r); if (!firstAt.has(v)) firstAt.set(v, k); lastAt.set(v, k); });
    sorted.forEach((r) => {
      // Tied cars share their middle place: the same value never gets two labels by arrival order, and a tie at the
      // top isn't the top 1% (overnight brief AS-06).
      const place = (firstAt.get(ratio(r))! + lastAt.get(ratio(r))!) / 2;
      const share = sorted.length > 1 ? place / (sorted.length - 1) : 0.5;
      r.tier = share <= 0.01 && sorted.length >= 20 ? "great" : share <= 0.25 ? "good" : share <= 0.75 ? "fair" : "overpay";
      if (sorted.length > 1) r.cuts = [0.25, 0.75].map((x) => Math.round(line(x) * r.typical! * 100) / 100);
    });
  }

  const sorted = kept.sort(byWorth);
  return o.breaks ? sorted.map((r) => ({ ...r, breaksAsk: o.breaks!(r.car) })) : sorted;
}

export type NewDeal = {
  title: string;
  price: number;
  url: string;
  tier: "great" | "good";
  vin: string | null;
  miles: number | null;
  place: string;
  /** How far under a typical price plus fee it is (null when it can't be judged). */
  under: number | null;
  /** Meets the phone-alert rule (Amogh, 2026-12-06): see phoneWorthy. */
  phone: boolean;
  /** Where its clean title comes from (cleanTitleFrom): the phone alert says "on record" only for a record. */
  titleFrom: "you" | "carfax" | "listing" | null;
};

/**
 * Worth a phone alert: a Great or Good deal whose listing gives a real VIN (17 characters, check digit right) that
 * NHTSA decodes to the car in the ad, with a clean title on record, no accident mentioned, and no serious warning or
 * title question. Good deals count too (Amogh, 2026-12-07: a narrow search, under 20 cars, can never have a "Great"
 * one, so it never alerted): the price bar is lower, the safety bar the same. A clean title on record isn't a history
 * report: the alert says to confirm it. `ctx.deep`: its deep check, without which it's never one (lib/searches/eligibility).
 */
export function phoneWorthy(r: Reviewed, ctx: DecideContext = {}): boolean {
  const v = r.vin ? normalizeVin(r.vin) : "";
  const realVin = isVinFormat(v) && vinCheckDigit(v) === v[8];
  const doubt = !noAccidentSeen(r) || fraudDoubt(r) || newAccountDoubt(r);
  // NHTSA must have decoded the VIN and found it matches the ad (a copied VIN decodes to another car).
  const confirmed = r.flags.some((f) => f.text === VIN_MATCH_TEXT);
  // And the board's own rule (lib/searches/eligibility): a car that isn't a pick there is never a favorable alert here
  // (Dec 24: a Camry with 4 accidents reported, none of them read, was a "Good deal" in the digest and on the board).
  // Under the buyer policy its gates judge the price and the title (from any dated report), not the old rating.
  const rated = !!r.buyer || ((r.tier === "great" || r.tier === "good") && cleanTitleFrom(r) != null);
  return !isPassed(r) && rated && realVin && confirmed && !r.titleRisk && !doubt && !r.stop && r.check?.level !== "stop" && decide(r, ctx).outcome === "best";
}

/**
 * The same car listed twice (a dealer's own site and CarGurus, Autotrader or Cars.com, which often hide the VIN, round
 * the miles and show a different price): the same VIN; or the same year (and trim, when both give one) with either the
 * very same odometer reading (not a round number: a 122,903-mile car is one car, whatever each site asks), or a
 * rounded reading within 1,000 miles of the other at the same price (within $300), and not in two different states.
 */
export function sameCar(a: Pick<Reviewed, "vin" | "price" | "car"> & { url?: string }, b: Pick<Reviewed, "vin" | "price" | "car"> & { url?: string }): boolean {
  if (a.vin && b.vin) return a.vin === b.vin;
  const ma = a.car.miles, mb = b.car.miles;
  if (craigslistRepost(a, b) && (ma == null || mb == null || ma === mb)) return true;
  if (ma == null || mb == null || !a.car.year || a.car.year !== b.car.year) return false;
  if (!trimsAgree(a, b)) return false;
  // Round miles at about the same price are common to many cars: two of them in two states are two cars.
  const apart = !!a.car.state && !!b.car.state && a.car.state !== b.car.state;
  if (ma === mb) return ma % 1000 !== 0 || (!apart && Math.abs(a.price - b.price) <= 300);
  const rounded = ma % 1000 === 0 || mb % 1000 === 0;
  return rounded && !apart && Math.abs(ma - mb) < 1000 && Math.abs(a.price - b.price) <= 300;
}

/**
 * Whether two listings of one car can be the same seller's offer: not when one is a dealer's and the other a private
 * seller's, nor two dealers by different names. Another seller's listing of the same VIN is a separate offer, judged
 * on its own (overnight brief A3: a $11,900 Facebook copy asking for a deposit was merged into a dealer's $14,800 row,
 * its stop lost and its price offered as "ask for the lower price"); the same-VIN flag still names the conflict.
 * An unknown seller or dealer name never splits (a big site's card often hides the dealer).
 */
export function sameSeller(a: Pick<Reviewed, "car">, b: Pick<Reviewed, "car">): boolean {
  if (a.car.seller && b.car.seller && a.car.seller !== b.car.seller) return false;
  // Names only: one site names the dealer where another links its website. A company ending (LLC, Inc, Co, Corp, Ltd)
  // isn't part of the name: one site prints "Autohaus Expo LLC" where another prints "Autohaus Expo" (run audit
  // 2026-12-22: one 2021 Accord Hybrid, VIN 1HGCV3F10MA017852, notified twice in one run, from its dealer's site and
  // CarGurus). Like tidySeller in lib/dealsheet/identity.ts.
  const n = (r: Pick<Reviewed, "car">) => (r.car.seller === "private" ? "" : (r.car.dealer ?? "").toLowerCase().replace(/\b(inc|llc|ltd|co|corp)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim());
  return !n(a) || !n(b) || n(a) === n(b);
}

/**
 * Two dealers' listings joined without a VIN on both, one of them naming no dealer: only on the very same odometer
 * reading, or on rounded miles in the same town or, when one names no town, at the same price to the dollar. A card with rounded miles, no place
 * and only about the same price ("174,000 miles", $7,970) can fit several cars of its year; to the dollar it was never
 * two cars (the Dec 25, 2026 searches: none of 329 VINs, and 35 copies that fit exactly one).
 */
function sureOfIt(a: Pick<Reviewed, "car"> & { url?: string; price: number }, b: Pick<Reviewed, "car"> & { url?: string; price: number }): boolean {
  if (a.car.seller !== "dealer" || b.car.seller !== "dealer" || (a.car.dealer && b.car.dealer) || craigslistRepost(a, b)) return true;
  if (a.car.miles != null && a.car.miles === b.car.miles && a.car.miles % 1000 !== 0) return true;
  return townOf(a) && townOf(b) ? townOf(a) === townOf(b) : a.price === b.price;
}
const townOf = (r: Pick<Reviewed, "car">) => (r.car.city && r.car.state ? `${r.car.city}, ${r.car.state}`.toLowerCase() : null);
/** The same trim, or one of them doesn't say. */
function trimsAgree(a: Pick<Reviewed, "car">, b: Pick<Reviewed, "car">): boolean {
  const [ta, tb] = [a, b].map((r) => (r.car.trim ?? "").replace(/hybrid/i, "").trim().split(/\s+/)[0]?.toUpperCase());
  return !ta || !tb || ta === tb;
}

const saysBranded = (f: Pick<FoundListing, "car">) => badNews(f.car)?.title === "branded";

/** A dealer's ad that shows it is one: a dealer feed's, one naming its dealer, or one that sells like a dealer. A big site's card alone doesn't. */
const ASIDE = new Map<string, FoundListing[]>();
/** Ads by what two of one car always share (`looksSame`): its model and year. The ones that may be another ad's copy, without comparing every pair. */
const lookKey = (f: FoundListing) => `${f.car.make} ${(f.car.model ?? "").split(" ")[0]}|${f.car.year}`.toLowerCase();
function byLook(ads: FoundListing[]): Map<string, FoundListing[]> {
  if (!ads.length) return ASIDE;
  const out = new Map<string, FoundListing[]>();
  for (const f of ads) {
    const same = out.get(lookKey(f));
    if (same) same.push(f);
    else out.set(lookKey(f), [f]);
  }
  return out;
}
const dealersOwn = (f: FoundListing) => f.car.seller === "dealer" && (f.source === "dealer" || !!f.car.dealer || f.car.feesIncluded === true || !!f.car.dealerSigns);

/**
 * Two ads that look like one car without a VIN on both, sure enough to warn about, whoever sells it: the very same
 * odometer reading at any price; miles one site rounds (Autotrader cuts 95,863 to 95,000) at the same price to the
 * dollar; a Craigslist post put up again; or, in the same town, miles rounded to a hundred, or to a thousand at a price
 * within 10%. In the Dec 25, 2026 searches the ones with a VIN on both were always one car (87 pairs in one town, 101 by
 * the exact reading, no two different VINs).
 */
function looksSame(a: FoundListing, b: FoundListing): boolean {
  const [x, y] = [a, b].map((f) => ({ vin: f.vin ?? f.car.vin ?? null, price: f.price, url: f.url, car: f.car }));
  const model = (f: FoundListing) => `${f.car.make} ${(f.car.model ?? "").split(" ")[0]}`.toLowerCase();
  if ((x.vin && y.vin) || model(a) !== model(b)) return false;
  if (a.price === b.price && sameCar(x, y)) return true;
  const [m, n] = [a.car.miles, b.car.miles];
  if (m == null || n == null || !a.car.year || a.car.year !== b.car.year || !trimsAgree(x, y)) return false;
  if (m === n && m % 100 !== 0) return true;
  const rounded = (to: number) => (m % to === 0 || n % to === 0) && Math.abs(m - n) < to;
  return townOf(a) != null && townOf(a) === townOf(b) && (rounded(100) || (rounded(1000) && Math.abs(a.price - b.price) <= 0.1 * Math.max(a.price, b.price)));
}

/** A Craigslist post's title words, from its address ("/view/d/las-vegas-16-camry-xle-hybrid-lamotors/<id>"). */
const clSlug = (url?: string) => (url ? /craigslist\.org\/(?:view\/)?d\/([^/]+)\//.exec(url)?.[1] ?? null : null);

/**
 * The same Craigslist post put up again (a new address, the same title words, year and price): sellers repost to stay
 * on top (Dec 11: one Las Vegas dealer's 2016 Camry Hybrid, VIN 4T1BD1FK0GU186259, eight times; every pair opened had
 * the same VIN or odometer). Until a post is opened, its card has no miles or VIN to join it by.
 */
function craigslistRepost(a: Pick<Reviewed, "price" | "car"> & { url?: string }, b: Pick<Reviewed, "price" | "car"> & { url?: string }): boolean {
  const s = clSlug(a.url);
  return !!s && s === clSlug(b.url) && a.price === b.price && !!a.car.year && a.car.year === b.car.year;
}

/**
 * New cars priced well since `since` (no serious warning, fits the search, still listed). Not a recommendation: most
 * still lack a check. The collector opens these first, to read their miles, VIN and history; nothing calls them deals.
 */
export const pricedWell = (reviewed: Reviewed[], since: string): Reviewed[] => {
  const t = Date.parse(since);
  return reviewed.filter((r) => Date.parse(r.firstSeen) >= t && !isPassed(r) && !r.stop && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && (r.tier === "great" || r.tier === "good"));
};
export const leadsOf = (reviewed: Reviewed[], since: string): Omit<NewDeal, "phone">[] =>
  pricedWell(reviewed, since).map((r) => {
    const { phone: _phone, ...lead } = dealOf(r, {});
    void _phone;
    return lead;
  });

/**
 * The PC's "new good deals": of those, only the cars the board would name (lib/searches/eligibility `decide`), each once.
 * Without its deep check (`deepOf`) a car is never one, so a run that stops halfway has praised nothing.
 */
export function newGoodDeals(reviewed: Reviewed[], since: string, deepOf?: DeepOf, now?: Date): NewDeal[] {
  const twins = twinsByVin([{ reviewed }]);
  const seen = new Set<string>();
  return pricedWell(reviewed, since).flatMap((r) => {
    const ctx: DecideContext = { now, deep: deepOf?.(r), twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()) };
    if (seen.has(r.url) || decide(r, ctx).outcome !== "best") return [];
    seen.add(r.url);
    return [dealOf(r, ctx)];
  });
}

const dealOf = (r: Reviewed, ctx: DecideContext): NewDeal => ({
  title: carName(r.car, { make: false }),
  price: r.price,
  url: r.url,
  tier: r.tier as "great" | "good",
  vin: r.vin,
  miles: r.car.miles,
  place: [r.car.city, r.car.state].filter(Boolean).join(", "),
  under: r.below != null && r.below >= 100 ? Math.round(r.below) : null,
  phone: phoneWorthy(r, ctx),
  titleFrom: cleanTitleFrom(r),
});

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const title = (c: MarketCar) => carName(c);

/**
 * The cars to quote when asking this seller to come down: found by this same search, a model year either side,
 * within 25,000 miles, cheaper than it, with no serious warning and not maybe-sold. Cheapest first.
 */
export function cheaperComparables(r: Reviewed, all: Reviewed[], max = 2): Reviewed[] {
  const c = r.car;
  return all
    .filter((x) => x.id !== r.id && !x.stop && !x.maybeSold && x.car.year != null && c.year != null && Math.abs(x.car.year - c.year) <= 1 && x.car.miles != null && c.miles != null && Math.abs(x.car.miles - c.miles) <= 25_000 && x.cost < r.cost)
    .sort((a, b) => a.cost - b.cost)
    .slice(0, max);
}

/**
 * A ready message to this car's seller. A dealer: an out-the-door offer at the cheapest comparable car's price plus
 * this car's fee and the state's tax and fees, with those cars' links (or, with none cheaper, a request for the
 * out-the-door breakdown); a private seller: the VIN and a title photo first, then a price paid at a bank.
 */
/**
 * What this car's own findings say to ask, in the seller's words (facts VinVerdict already has): the same car listed
 * for less on another site, miles that went down on another listing, miles not shown, and the model year's recalls.
 */
/** Where another listing is, in words for a message to a seller ("by a dealer", "on Facebook Marketplace"). */
export const placeOf = (source: string) => (/^Dealer \(/.test(source) ? "by a dealer" : /^Private seller \(/.test(source) ? "by a private seller" : `on ${source}`);

export function sellerAsks(r: Reviewed): { lower: { source: string; url: string; price: number } | null; lines: string[] } {
  const lower = r.alsoOn.filter((a) => a.price <= r.price - 100).sort((a, b) => a.price - b.price)[0] ?? null;
  const lines: string[] = [];
  if (lower) lines.push(`I see the same car listed ${placeOf(lower.source)} for ${money(lower.price)} (${lower.url}). Can you match that price?`);
  if (r.flags.some((f) => f.text.startsWith(ODOMETER_FLAG))) lines.push("Another listing of this VIN shows more miles than yours. Could you send a clear photo of the odometer?");
  if (r.car.miles == null) lines.push("How many miles does it have?");
  if (r.breaksAsk) lines.push(r.breaksAsk);
  const recalls = r.check?.recalls ?? 0;
  if (recalls > 0 && r.car.year) {
    lines.push(
      r.car.seller === "private"
        ? `NHTSA lists ${recalls} recall${recalls === 1 ? "" : "s"} for the ${r.car.year} model year. Do you know if ${recalls === 1 ? "it was" : "they were"} done? (A dealer does recall repairs free.)`
        : `NHTSA lists ${recalls} recall${recalls === 1 ? "" : "s"} for the ${r.car.year} model year: please confirm ${recalls === 1 ? "it's" : "they're"} done on this car before the sale.`,
    );
  }
  return { lower, lines };
}

/** For an ad whose number can't be the price: what it costs comes before anything else, and no offer is made from that number. */
export const priceQuestion = (r: Reviewed): string =>
  [`Hi, I'm interested in the ${title(r.car)}${r.car.miles != null ? ` with ${r.car.miles.toLocaleString("en-US")} miles` : ""}. Your ad shows ${money(r.price)}: is that a down payment?`,
    "What is the full cash price, with every fee you require? I'm paying cash, not financing.",
    `${r.vin ? "" : "Could you send the VIN? "}Could you also share its dated Carfax or AutoCheck report?`].join("\n");

export function sellerMessage(r: Reviewed, all: Reviewed[], otdAt: (price: number) => number | null): string {
  const c = r.car;
  if (r.notPrice) return priceQuestion(r);
  const cheaper = cheaperComparables(r, all);
  const asks = sellerAsks(r);
  const lines = [`Hi, I'm interested in the ${title(c)}${c.miles != null ? ` with ${c.miles.toLocaleString("en-US")} miles` : ""} listed at ${money(r.price)}. Is it still available?`];
  if (c.seller === "private") {
    if (!r.vin) lines.push("Could you send the VIN and a photo of the title (front), so I can check its history?");
    else lines.push("Could you send a photo of the title (front), so I can check it's in your name?");
    lines.push("Is the title clean (never salvage, rebuilt or a total loss), and has it been in any accidents?");
    lines.push(...asks.lines);
    if (cheaper.length && !asks.lower) {
      lines.push(`Similar cars are listed for less (${cheaper.map((x) => `${money(x.price)}: ${x.url}`).join("; ")}). I could pay ${money(cheaper[0].price)}, at a bank, after seeing it with my mechanic.`);
    } else lines.push("If it checks out, I'd like to see it with my mechanic and can pay at a bank the same day.");
    return lines.join("\n");
  }
  if (c.daysListed != null && c.daysListed >= 45) lines.push(`I see it's been listed for ${c.daysListed} days.`);
  lines.push(...asks.lines);
  if (asks.lower) {
    const total = otdAt(asks.lower.price);
    lines.push(total ? `At ${money(asks.lower.price)} that's ${money(total)} out the door with tax, title and registration, no add-ons: I'm ready to buy at that.` : "Please send the out-the-door price at that price, with every fee itemized.");
  } else if (cheaper.length) {
    const offer = cheaper[0].price;
    const total = otdAt(offer);
    lines.push(`I can do ${total ? `${money(total)} out the door (${money(offer)} for the car plus tax, title and registration` : `${money(offer)} for the car (plus tax, title and registration`}, no add-ons). Similar cars listed for less:`);
    for (const x of cheaper) lines.push(`- ${title(x.car)}, ${x.car.miles!.toLocaleString("en-US")} miles, ${money(x.price)}: ${x.url}`);
  } else {
    lines.push("Before I come in, could you send the out-the-door price with every fee itemized?");
  }
  // The history report, not the VIN, when the ad already gives it (Amogh: "Even when the VIN is provided you are
  // asking to send VIN. You should ask for Carfax report instead").
  lines.push(
    r.vin
      ? `Could you also send the Carfax or AutoCheck report for this VIN (${r.vin})? I'm looking for a clean title and no accidents.`
      : "Could you also send the VIN and its Carfax or AutoCheck report? I'm looking for a clean title and no accidents.",
  );
  lines.push("Thanks.");
  return lines.join("\n");
}

/**
 * The counter to a dealer's out-the-door quote (the negotiation tracker): a target the buyer can prove, the lowest of
 * the listing's own out the door (the advertised price plus tax, title and registration, no add-ons) and the out the
 * door at the cheapest comparable car's price (`cheaperComparables`, with its link). Null when the quote is already at
 * or under the target, or the out the door can't be worked out (no buyer ZIP).
 */
export function counterOffer(r: Reviewed, all: Reviewed[], quote: number, otdAt: (price: number) => number | null): { target: number; over: number; basis: "listing" | "comparable"; feeKnown: boolean; message: string } | null {
  const listing = otdAt(r.price);
  if (listing == null) return null;
  const comp = cheaperComparables(r, all, 1)[0];
  const compOtd = comp ? otdAt(comp.price) : null;
  const byComp = compOtd != null && compOtd < listing;
  const target = byComp ? compOtd! : listing;
  const over = quote - target;
  if (over < 100) return null;
  // The dealer's own doc fee, when it isn't known, can be part of the gap: say so, and accept a documented one.
  const feeKnown = r.car.fee?.amount != null;
  const plusFee = feeKnown ? "" : " plus your documented doc fee";
  const lines = [`Thanks for the quote of ${money(quote)} out the door on the ${title(r.car)}.`];
  if (quote > listing + 100) {
    lines.push(
      feeKnown
        ? `At the advertised ${money(r.price)}, with the ${money(r.car.fee!.amount!)} fee, tax, title and registration come to ${money(listing)} out the door, so ${money(quote - listing)} has been added. Please send an itemized breakdown; I'm not buying any add-ons.`
        : `At the advertised ${money(r.price)}, tax, title and registration come to ${money(listing)} out the door before any doc fee, so the quote is ${money(quote - listing)} more. Please send an itemized breakdown: I'll pay a documented doc fee, but no add-ons.`,
    );
  }
  if (byComp) {
    lines.push(`A comparable ${title(comp.car)} with ${comp.car.miles!.toLocaleString("en-US")} miles is listed at ${money(comp.price)}: ${comp.url}`);
    lines.push(`I can do ${money(target)} out the door${plusFee}, no add-ons, and I'm ready to buy this week.`);
  } else {
    lines.push(`I can do ${money(target)} out the door${plusFee}, the advertised price with tax, title and registration and nothing else, and I'm ready to buy this week.`);
  }
  return { target, over, basis: byComp ? "comparable" : "listing", feeKnown, message: lines.join("\n") };
}

/**
 * Price drops since `since` on the cars the owner is working on (tracked as contacted, replied, offer made or test
 * drive booked; not bought, passed or maybe-sold): leverage mid-negotiation, for the PC's notice. The drop is from the
 * car's price just before `since` to its price now.
 */
export function trackedDrops(reviewed: Reviewed[], since: string): { title: string; price: number; drop: number; url: string }[] {
  const t = Date.parse(since);
  const ACTIVE = new Set(["contacted", "replied", "offer", "test-drive"]);
  return reviewed
    .filter((r) => r.track?.status && ACTIVE.has(r.track.status) && !r.maybeSold)
    .map((r) => {
      const before = [...(r.prices ?? [])].filter((x) => Date.parse(x.at) < t).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      return { title: carName(r.car, { make: false }), price: r.price, drop: before && !notADrop(r.car, before.p, r.price) ? before.p - r.price : 0, url: r.url };
    })
    .filter((d) => d.drop >= 100)
    .sort((a, b) => b.drop - a.drop);
}

/**
 * Where a car stands on the free checks, for "Closest to verified": what's done (a web search that saw the VIN and
 * found no auction or salvage record, the VIN matching NHTSA's record, the owner's NICB check) and what's left (the
 * dealer's free Carfax or AutoCheck, NICB VINCheck, the web search, the VIN itself). A car with nothing done is never
 * "closest"; none of this is a clean title: the history report is always left until the owner says so.
 */
export function freeChecks(r: Pick<Reviewed, "vin" | "car" | "flags" | "research" | "track" | "dealerReport">): { done: string[]; left: string[] } {
  const done: string[] = [];
  const left: string[] = [];
  const vin = r.vin ?? r.car.vin;
  if (!vin) left.push("Ask for the VIN");
  if (titleSearched(r) && r.research?.verdict === "none") done.push(`Web search: no auction or salvage record (${r.research.seen ?? 0} page${(r.research.seen ?? 0) === 1 ? "" : "s"} show this VIN)`);
  else if (vin && !titleSearched(r)) left.push("Web search of the VIN (VinVerdict does it by itself)");
  if (r.flags.some((f) => f.text === VIN_MATCH_TEXT)) done.push("VIN matches NHTSA's record");
  if (r.track?.nicb === "none") done.push("NICB VINCheck: no record (your check)");
  else if (vin) left.push("NICB VINCheck (free, about a minute)");
  if (r.track?.history === "clean") done.push("Your history check: clean title, no accidents");
  else left.push(r.dealerReport ? `Open the dealer's free ${r.dealerReport.label} (clean title, no accidents?)` : "Ask the dealer for the free Carfax or AutoCheck");
  return { done, left };
}
