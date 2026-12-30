/**
 * What cars like this one ask, once each is home (the owner's profile, sections 5 gate 6 and 6). Alike: the same
 * generation, powertrain, body and trim, a model year and 20,000 miles either way, the same kind of seller. Each VIN once; never
 * this VIN, its copies, a price with a condition, bait, a branded title or a reported accident. Every one is put on the
 * same footing as this car: price and required fees, this buyer's tax and getting it home, then moved to this car's miles and
 * year by the slope the same cars show. This car is taken at its highest. Another one is taken at its lowest, plus only as much
 * doubt about the trip as both share, so a farther car's vaguer trip never flatters this one. Asking prices, never sales.
 *
 * A saving is claimed only with 5 or more of them and this car's highest delivered cost under their lower quarter,
 * and never for a car that couldn't stand among them itself: a branded title, an accident or an open question about its
 * title explains a low price. Fewer is "not enough to say": never a made-up discount, and never a reason to drop a rare
 * car. One index serves a whole board of many models. Pure.
 */
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { generationOf } from "@/lib/cars/generations";
import { fitSlopes } from "@/lib/profile/slopes";
import type { StateCode } from "@/lib/geo/zip";
import { milesBetween, zipPoint } from "@/lib/geo/distance";
import { usd } from "@/lib/format";
import type { PatientPrefs } from "@/lib/patient/prefs";
import { dealerOf, fraudDoubt, newAccountDoubt, type Reviewed } from "@/lib/searches/review";
import { trimKey } from "@/lib/searches/price-model";
import { listingKey } from "@/lib/searches/run-view";
import { cashPrice } from "./cash";
import { moneyFor, sellerFees, sumLines } from "./money";
import type { Money } from "./types";

export const MIN_COMPS = 5;
/**
 * How low the market's own lower quarter may really be when `n` cars show it: one standard error of a share (a binomial
 * count, no assumption about the prices' shape) further down their list. A saving that ends above this is still said, with
 * the doubt beside it. It isn't a bar: on the stored cars of Dec 25 a bar here dropped most claims and those left held no better.
 */
const LOWEST_SHARE = (n: number) => 0.25 - Math.sqrt((0.25 * 0.75) / n);
/** Past the best EPA combined figure of any hybrid car (./epa.json): 59. */
const THRIFTIEST = 60;
const YEARS = 1;
const MILES = 20_000;
/** An asking price this old isn't today's market. */
const MAX_AGE_DAYS = 30;
/** One seller with more than this share of them sets the price, not the market. */
const ONE_SELLER = 0.4;
/** Far under the middle: a warning beside the numbers, never a better claim (lib/deal/rank `TOO_CHEAP`). */
const TOO_CHEAP = 0.3;

export type Comp = {
  vin: string;
  key: string;
  year: number;
  miles: number;
  private: boolean;
  /** Its trim's own word ("XLE"); null when its listing doesn't say. */
  trim: string | null;
  seller: string;
  /** Price and the seller's stated fees; with this buyer's tax and the least the trip costs (null: no home ZIP); and how much more the trip could be. */
  cost: number;
  landed: number | null;
  doubt: number;
  /** What a fee or trip it doesn't state could add: a state's fee limit at most; null when nothing limits it. */
  unsaid: number | null;
  seen: string;
  /** Its listings' addresses. */
  at: string[];
};
export type Pool = { byKey: Map<string, Comp[]>; /** VINs with bad news on any listing, and what it is. */ bad: Map<string, string>; slopes: Map<string, { mile: number; year: number }>; state: StateCode | null; perDollar: number; now: Date; keyOf: KeyOf };
/** The configuration a car is compared within; null when it isn't known well enough. The catalog's own key can stand in. */
export type KeyOf = (r: Reviewed) => string | null;

export const vinOf = (r: Pick<Reviewed, "vin" | "car">) => (r.vin ?? r.car.vin ?? "").toUpperCase();
const word = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Hatchback" in its model, trim or address is another body. */
const HATCH = /\b(?:hatch(?:back)?|wagon|touring sports|sportwagen|sportback|liftback|5[- ]?(?:dr|doors?)|coupe|convertible)\b/i;
const FIVE_D = /\b5-?d\b/i;
/** Its listings' addresses as words, without the site's own name ("hatchmotors.example"). */
const addresses = (r: Reviewed) => [r.url, ...(r.alsoOn ?? []).map((a) => a.url)].map((u) => /^https?:\/\/[^/]+([^?#]*)/i.exec(u)?.[1].replace(/[_%+]|%20/g, " ") ?? "").join(" ");
const otherBody = (r: Reviewed) => {
  const named = `${r.car.model ?? ""} ${r.car.trim ?? ""}`;
  return r.buyer?.spec.body.kind === "other" || HATCH.test(named) || FIVE_D.test(named) || HATCH.test(addresses(r));
};

/**
 * Why a car isn't like the others, whatever it asks: they have none of these, and each makes a car cheaper. Null: nothing
 * known. The same test for the cars compared with and for the one compared.
 */
export function unlike(r: Reviewed): string | null {
  const h = r.car.history;
  if (r.car.titleBranded || h?.title === "branded" || h?.totalLoss) return "it has a branded title on record";
  if (r.car.accident === "reported" || h?.accidents === null || (h?.accidents ?? 0) > 0 || h?.damageReported) return "it has an accident or damage on record";
  if (fraudDoubt(r)) return "something about its ad or its seller doesn't add up";
  return r.titleRisk ? "nothing on record settles its title" : null;
}
/** An exact reading ("84,312") two cars of one version and year don't share: a copy under another VIN. */
const exactMiles = (miles: number) => miles % 500 !== 0;
/** Hybrid or not: the ad's word, else what NHTSA's and EPA's records of its VIN say (many ads never name the fuel); null when neither does, or they disagree. */
const hybridOf = (r: Reviewed): boolean | null => {
  const spec = r.buyer?.vin ? r.buyer.spec.hybrid : "unknown";
  if (r.car.hybrid != null && spec !== "unknown" && r.car.hybrid !== (spec !== "none")) return null;
  return r.car.hybrid ?? (spec === "none" ? false : spec === "hybrid" ? true : null);
};

/** Make, model, powertrain and generation. With no generation on file, one model year only: a redesign can't slip in. */
export const configKey: KeyOf = (r) => {
  const c = r.car;
  const model = word(c.model).replace(/(plugin)?hybrid$/, "");
  const hybrid = hybridOf(r);
  if (!c.make || !model || !c.year || hybrid == null || otherBody(r)) return null;
  const g = generationOf(c.make, (c.model ?? "").replace(/\s*(?:plug-?in\s*)?hybrid$/i, ""), c.year);
  const plug = hybrid && (r.buyer?.vin && r.buyer.spec.hybrid === "plugin" || /plug-?in|\bphev\b|\bprime\b/i.test(`${c.model ?? ""} ${c.trim ?? ""}`));
  return [word(c.make), model, plug ? "plugin" : hybrid ? "hybrid" : "gas", g ? `gen${g.from}` : `my${c.year}`].join("|");
};

/** Miles from home to a car, when both are known. */
export function awayFrom(zip: string | null, c: { lat?: number | null; lng?: number | null }): number | null {
  const home = zip ? zipPoint(zip) : null;
  return home && c.lat != null && c.lng != null ? milesBetween(home, { lat: c.lat, lng: c.lng }) : null;
}

const quantile = (s: number[], q: number) => {
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};

/**
 * Every car that can be compared with, by configuration. Worked out once for a whole board. What a comparable leaves
 * unsaid counts for nothing (an unstated fee adds nothing, an unknown distance is next door), so a gap in another car's
 * listing never makes this one look like a bargain.
 */
export function buildPool(rows: Reviewed[], o: { state: StateCode | null; zip: string | null; prefs: PatientPrefs; fuelPrice: number | null; now: Date; keyOf?: KeyOf }): Pool {
  const keyOf = o.keyOf ?? configKey;
  const byVin = new Map<string, { r: Reviewed; at: string[] }>();
  // One VIN with bad news on any of its listings is out on all of them.
  const bad = new Map<string, string>();
  for (const r of rows) {
    const vin = vinOf(r);
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) continue;
    const why = unlike(r);
    if (why && !(bad.get(vin)! < why)) bad.set(vin, why);
    // A day nobody gave, or one still to come, isn't today's market either.
    const age = o.now.getTime() - Date.parse(r.lastSeen);
    if (r.stop || r.gone || newAccountDoubt(r) || !(age > -86_400_000 && age <= MAX_AGE_DAYS * 86_400_000)) continue;
    if (!cashPrice({ price: r.price, text: r.car.adText, terms: r.car.priceTerms, now: o.now }).settled) continue;
    const had = byVin.get(vin);
    // The last one read stands; read together, the cheaper one does, then the first address, whatever their order.
    const newer = !had || r.lastSeen > had.r.lastSeen || (r.lastSeen === had.r.lastSeen && (r.price < had.r.price || (r.price === had.r.price && r.url < had.r.url)));
    byVin.set(vin, { r: newer ? r : had!.r, at: [...(had?.at ?? []), r.url] });
  }
  const taxOn = (cost: number, seller: "dealer" | "private") => (o.state ? outTheDoor({ state: o.state, price: cost, seller, modelYear: 2015, inspection: 0, nj: { weightClass: "light", financed: false }, now: o.now }).total - cost : 0);
  const byKey = new Map<string, Comp[]>();
  const trips = new Map<string, { low: number; doubt: number }>();
  for (const [vin, { r, at }] of byVin) {
    const key = bad.has(vin) ? null : keyOf(r);
    if (!key || r.car.year == null || !r.car.miles) continue;
    const { fee, charges } = sellerFees({ price: r.price, url: r.url, car: r.car });
    const isPrivate = r.car.seller === "private";
    const stated = !isPrivate && !r.car.feesIncluded && fee?.amount != null && fee.source !== "cap" ? fee.amount : 0;
    const cost = r.price + stated + charges.reduce((s, c) => s + c.amount, 0);
    let landed: number | null = null;
    let doubt = 0;
    const away = o.state ? awayFrom(o.zip, r.car) : null;
    const unsaid = o.state && away == null ? null : isPrivate || r.car.feesIncluded || stated ? 0 : fee?.amount ?? null;
    if (o.state) {
      // The same trip for every car as far away. Its own MPG, as for the car compared; unknown, one no sedan beats: at the
      // IRS rate a tank more than this car's, a long drive made every far car look hundreds dearer than it is.
      const miles = Math.round(away ?? 0);
      const mpg = r.buyer?.spec.mpg?.low ?? THRIFTIEST;
      const tripKey = `${miles}|${r.car.state ?? ""}|${mpg}`;
      let trip = trips.get(tripKey);
      if (trip === undefined) {
        const m = moneyFor({ price: 10_000, readAt: r.lastSeen, url: "", car: { year: 2015, seller: "private", feesIncluded: null, state: r.car.state, hybrid: null, miles: null }, state: o.state, away: miles, prefs: o.prefs, mpg, fuelPrice: o.fuelPrice, now: o.now });
        const best = m?.routes.find((x) => x.kind === m.cheaper) ?? null;
        trip = best ? { low: best.total.low, doubt: Math.max(0, (best.total.high ?? best.total.low) - best.total.low) } : { low: 0, doubt: 0 };
        trips.set(tripKey, trip);
      }
      landed = cost + taxOn(cost, isPrivate ? "private" : "dealer") + trip.low;
      doubt = trip.doubt;
    }
    const comp: Comp = { vin, key, year: r.car.year, miles: r.car.miles, private: isPrivate, trim: trimKey(r.car.trim), seller: dealerOf(r) ?? r.url, cost, landed, doubt, unsaid, seen: r.lastSeen, at: at.map(listingKey) };
    const group = byKey.get(key);
    if (group) group.push(comp);
    else byKey.set(key, [comp]);
  }
  // Bait, and prices that can't be this car's (under half, or over twice, its configuration's middle), come out before anything is measured.
  const slopes = new Map<string, { mile: number; year: number }>();
  for (const [key, xs] of byKey) {
    const mid = quantile(xs.map((x) => x.cost).sort((a, b) => a - b), 0.5);
    // One car copied under other VINs is one car: the cheapest copy, and the first VIN of two alike, whatever their order.
    const copies = new Map<string, Comp>();
    for (const x of xs) {
      if (x.cost < 0.5 * mid || x.cost > 2 * mid) continue;
      const id = `${x.year}|${x.miles}${exactMiles(x.miles) ? "" : `|${x.cost}|${x.seller}`}`;
      const had = copies.get(id);
      if (!had || x.cost < had.cost || (x.cost === had.cost && x.vin < had.vin)) copies.set(id, x);
    }
    const kept = [...copies.values()].sort((a, b) => (a.vin < b.vin ? -1 : 1));
    byKey.set(key, kept);
    slopes.set(key, fitSlopes(kept));
  }
  return { byKey, bad, slopes, state: o.state, perDollar: o.state ? 1 + (taxOn(16_000, "dealer") - taxOn(15_000, "dealer")) / 1_000 : 1, now: o.now, keyOf };
}

export type Comparison = Money["comps"] & { /** What the figures are: delivered to him, or before tax and the trip while his ZIP isn't set. */ on: "delivered" | "price"; under: number | null; sellers: number; /** What more it may cost before a claimed saving is gone; null without a claim. */ room: number | null };

const none = (text: string, n = 0, on: Comparison["on"] = "delivered"): Comparison => ({ n, q1: null, median: null, range: null, asOf: null, basis: "asks", strong: false, text, on, under: null, sellers: 0, room: null });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** This car against the pool. `m`: its own money; its highest delivered cost, with the work it needs now, is what's compared. */
export function compare(r: Reviewed, m: Pick<Money, "cash" | "delivered"> & Partial<Pick<Money, "routes" | "cheaper">> & { work?: { amount: Money["cash"] | null }[] }, pool: Pool): Comparison {
  const on = pool.state ? "delivered" : "price";
  const key = pool.keyOf(r);
  if (!key || r.car.year == null || !r.car.miles) return none(`Not compared: its ${!r.car.year ? "model year" : !r.car.miles ? "miles" : "exact version"} isn't known.`, 0, on);
  const vin = vinOf(r);
  // One with its exact year and miles is taken as this very car on another site: any, when it has no VIN of its own.
  const mine = new Set([r.url, ...(r.alsoOn ?? []).map((a) => a.url)].map(listingKey));
  const near = (pool.byKey.get(key) ?? []).filter((x) => x.vin !== vin && !((!vin || exactMiles(x.miles)) && x.year === r.car.year && x.miles === r.car.miles) && Math.abs(x.year - r.car.year!) <= YEARS && Math.abs(x.miles - r.car.miles!) <= MILES && x.private === (r.car.seller === "private") && !x.at.some((u) => mine.has(u)));
  // Only its own trim: a plain LE isn't a bargain for costing less than an XSE. A version sold in one trim, or whose ads
  // never name one, is compared whole; an unnamed trim among several can't be said to be cheap for what it is.
  const trim = trimKey(r.car.trim);
  // Its own counts as one: it isn't in the index with no VIN, or when its price is far too low.
  const trims = new Set([...(pool.byKey.get(key) ?? []).map((x) => x.trim), trim].filter((t) => t));
  if (!trim && trims.size > 1) return none(`Not compared: its trim isn't stated, and ${near.length ? `the ${near.length} like it` : "cars like it"} come in several.`, 0, on);
  const like = trim ? near.filter((x) => x.trim === trim || (!x.trim && trims.size <= 1)) : near;
  const slope = pool.slopes.get(key) ?? { mile: 0, year: 0 };
  const way = m.routes?.find((x) => x.kind === m.cheaper)?.total;
  const doubt = way?.high == null ? 0 : way.high - way.low;
  // Each moved to this car's miles and year, its price only: the trip doesn't change with miles.
  const each = like.map((x) => {
    const moved = x.cost * (Math.exp(slope.mile * (r.car.miles! - x.miles) + slope.year * (r.car.year! - x.year)) - 1);
    return Math.round((x.landed == null ? x.cost : x.landed + Math.min(x.doubt, doubt)) + moved * (x.landed == null ? 1 : pool.perDollar));
  });
  const costs = [...each].sort((a, b) => a - b);
  // "It asks too much" is held to the most they could cost: a fee they don't state is one more to pay, not a saving.
  const most = like.map((x, k) => (x.unsaid == null ? Infinity : each[k] + x.unsaid)).sort((a, b) => a - b);
  const n = costs.length;
  if (n < MIN_COMPS) return none(n ? `Not enough to say: ${n} car${n > 1 ? "s" : ""} like it${trim ? ` (${trim})` : ""} found, and it takes ${MIN_COMPS}.` : `Not enough to say: no other car like it${trim ? ` (${trim})` : ""} found.`, n, on);
  const [q1, median] = [0.25, 0.5].map((q) => Math.round(quantile(costs, q)));
  const q3 = Math.round(quantile(most, 0.75));
  const by = new Map<string, number>();
  for (const x of like) by.set(x.seller, (by.get(x.seller) ?? 0) + 1);
  const oneSeller = Math.max(...by.values()) / n > ONE_SELLER;
  const work = sumLines(m.work ?? []);
  const top = on === "delivered" ? m.delivered.high : m.cash.high;
  const high = top == null || work.high == null ? null : top + work.high;
  const under = high == null ? null : q1 - high;
  const other = pool.bad.get(vin) ?? unlike(r) ?? (r.stop || newAccountDoubt(r) ? "something about its ad or its seller doesn't add up" : null);
  const strong = on === "delivered" && under != null && under > 0 && !oneSeller && !other;
  const oldest = like.reduce((a, x) => (x.seen < a ? x.seen : a), like[0].seen);
  const against = `${n} like it ask ${usd(costs[0])} to ${usd(costs[n - 1])}${on === "delivered" ? " once home" : " before tax and the trip"}, read since ${day(oldest)}`;
  const said = strong ? `At most ${usd(high)} home, ${usd(under)} under the lower quarter${high! < quantile(costs, LOWEST_SHARE(n)) ? "" : `, though ${n} cars are too few to be sure of that`}. ${against}.${high! < (1 - TOO_CHEAP) * median ? " This far under often means a problem: settle its title and its seller first." : ""}`
    : on === "price" ? `${against}. Set your ZIP to compare what each costs you.`
      : high == null ? `${against}. Its own cost has no top yet, so no saving is claimed.`
        : other && under! > 0 ? `Up to ${usd(high)} home, but not a like-for-like saving: ${other}, and the cars compared with have nothing like that. ${against}.`
        : oneSeller ? `${against}. One seller has too many of them to call it the market.`
          : `No clear saving: up to ${usd(high)} home, and the lower quarter is ${usd(q1)}. ${against}.`;
  return { n, q1, median, ...(on === "delivered" && Number.isFinite(q3) ? { q3 } : {}), range: [costs[0], costs[n - 1]], asOf: oldest, basis: "asks", strong, text: said, on, under, sellers: by.size, room: strong ? under : null };
}
