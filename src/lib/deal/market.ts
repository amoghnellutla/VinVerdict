/**
 * The Deal finder's market: similar cars for sale anywhere in the US, from MarketCheck and Auto.dev, plus any the
 * buyer collected themselves (Facebook Marketplace, Craigslist, CarGurus… through the Collect bookmark). Pure and
 * browser-safe: the fetching is in ./client.ts.
 *
 * Accuracy: a feed's "clean title: false" means "not stated", never "not clean" (MarketCheck sends false for most
 * ordinary dealer cars), so only a stated clean title counts as clean; an accident counts only when a source says
 * so. Placeholder prices ($250,000 on a Camry, $1) are dropped before anything is compared.
 */

export type MarketSource = "marketcheck" | "autodev" | "you";

export type MarketCar = {
  id: string;
  source: MarketSource;
  vin: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  /** true = hybrid / plug-in / electric drive, false = engine only, null = not known. */
  hybrid: boolean | null;
  price: number;
  miles: number | null;
  /** The listed price already includes the dealer's fees (true), doesn't (false), or the listing doesn't say (null). */
  feesIncluded: boolean | null;
  color: string | null;
  dealer: string | null;
  city: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
  url: string | null;
  carfaxUrl: string | null;
  /** true only when a source says clean title; null = not stated. */
  cleanTitle: true | null;
  /** The listing itself says the title is branded (salvage, rebuilt, flood...): only from its own words. */
  titleBranded?: true;
  /** What the ad's own title line ruled the car out by for the nationwide search (lib/profile/card): kept, since the line itself isn't stored. */
  adSays?: "manual" | "body" | "abroad";
  /** A Facebook or Craigslist listing that sells like a dealer's (it offers financing, its seller's reviews name a dealership): what was seen. */
  dealerSigns?: string;
  /** A Facebook seller's reviews say a car they sold had a salvage, rebuilt or flood title (`reviewsSayBranded`). */
  reviewsBranded?: true;
  /** "reported" only when a source says so; null = not known. */
  accident: "none" | "reported" | null;
  daysListed: number | null;
  seller: "dealer" | "private" | null;
  /** When the buyer collected it (Collect bookmark only), ISO date: collected listings go stale as cars sell. */
  seenAt?: string;
  /** The listing's first photo (MarketCheck), shown as-is from the dealer's site. */
  photo?: string | null;
  /** The dealer's doc fee, and where it came from (see ./fees.ts); undefined until looked up. */
  fee?: Fee;
  /** Sold listings (MarketCheck "recents"): the last asking price before it left the market, and when. */
  soldAt?: string | null;
  /** Carfax says one owner (MarketCheck's carfax_1_owner); null = not stated. */
  oneOwner?: true | null;
  /** The listing's own words, when its page was read (the collector): for the scam checks. Plain text, at most 4,000. */
  adText?: string;
  /**
   * The vehicle-history summary its own page states (lib/evidence/history-facts): accidents, owners, use, title, the
   * provider and its date; `unread` when the page shows a provider's summary that couldn't be read. Never another
   * car's badges (other cars' cards are cut off first).
   */
  history?: HistoryFacts;
  /** Required charges and conditions its own page puts on the price (lib/deal/price-terms). */
  priceTerms?: PriceTerms;
  /** What its page's price box adds to the asking price (`boxTotal`, already in `price`): a later card shows the price without it. */
  boxAdds?: number;
  /** Kept although just outside a saved search (searches/match.ts nearMiss): why. */
  miss?: "perYear" | "miles" | "price";
};

export type { Fee } from "./fees";
import { alwaysHybrid } from "@/lib/cars/generations";
import type { Fee } from "./fees";
import type { HistoryFacts } from "@/lib/evidence/history-facts";
import type { PriceTerms } from "./price-terms";

/**
 * A car's name for people: "2021 Honda Accord Hybrid EX-L". "Hybrid" once, whether the feed puts it in the model
 * ("Accord Hybrid"), the trim ("Hybrid EX-L"), both, or neither (a hybrid flag only).
 */
export function carName(c: { year: number | null; make?: string | null; model: string | null; trim: string | null; hybrid: boolean | null }, o: { make?: boolean } = {}): string {
  const model = c.model ?? "";
  const inModel = /\bhybrid\b/i.test(model);
  const trim = inModel ? (c.trim ?? "").replace(/^\s*hybrid\b\s*/i, "").trim() : c.trim ?? "";
  const inTrim = /\bhybrid\b/i.test(trim);
  return [c.year, o.make === false ? null : c.make, model || null, c.hybrid && !inModel && !inTrim ? "Hybrid" : null, trim || null].filter(Boolean).join(" ");
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
/** A feed's mileage: 0 on a listing means the dealer's feed left it blank (the Dec 22 14:05 run's 2014 Camry XLE Hybrid has a blank Mileage field and "183k miles" in its ad), so it reads as not stated, never as zero miles. */
const feedMiles = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};
const httpUrl = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
/** A place in the US (feeds send 0,0 or nothing when they don't know): else not known, so no distance is made up. */
const usPoint = (lat: number | null, lng: number | null): { lat: number | null; lng: number | null } =>
  lat != null && lng != null && lat >= 17 && lat <= 72 && lng >= -180 && lng <= -60 ? { lat, lng } : { lat: null, lng: null };
/** The first https photo in MarketCheck's media.photo_links. */
const firstPhoto = (media: unknown): string | null => {
  const links = (media as { photo_links?: unknown } | null)?.photo_links;
  const first = Array.isArray(links) ? links.find((u) => typeof u === "string" && u.startsWith("https://")) : null;
  return typeof first === "string" ? httpUrl(first) : null;
};
/**
 * Each car's powertrain from its VIN (NHTSA's decode), over the listing site's label: a feed now and then tags a gas
 * car "HEV" (or leaves a hybrid unlabelled), and a gas Camry in a Camry Hybrid's comparison is a wrong price
 * (Amogh, 2026-12-10). Cars without a VIN, or that NHTSA couldn't decode, keep the feed's label. Pure.
 */
export function withVinPowertrain(lists: MarketCar[][], byVin: Record<string, boolean | null>): { lists: MarketCar[][]; toGas: number; toHybrid: number } {
  let toGas = 0;
  let toHybrid = 0;
  const seen = new Set<string>();
  const out = lists.map((list) =>
    list.map((c) => {
      const said = c.vin ? byVin[c.vin.toUpperCase()] : undefined;
      if (said == null || said === c.hybrid) return c;
      // Counted once per car, though the same car can be in two lists.
      if (!seen.has(c.vin!)) {
        seen.add(c.vin!);
        if (said) toHybrid++;
        else if (c.hybrid) toGas++;
      }
      return { ...c, hybrid: said };
    }),
  );
  return { lists: out, toGas, toHybrid };
}

/** A Lexus hybrid's own badge ("ES 300h", "es300h"): the gas car's ends in no h ("ES 350"). */
export const HYBRID_BADGE = /\b(?:ct|es|gs|hs|is|lc|ls|nx|rx|ux) ?\d{3}h\b/i;
const ELECTRIFIED = /\b(hybrid|hev|phev|plug-?in|electric|ev)\b|\b(?:ct|es|gs|hs|is|lc|ls|nx|rx|ux) ?\d{3}h\b/i;

/**
 * "Non-Hybrid", "not a hybrid": words that name a gasoline car (2027-01-02: "Toyota Camry 2019 L sedan Non-Hybrid" was kept as a
 * hybrid). Not "non hybrid battery", which is about a part.
 */
const NOT_HYBRID = /\b(?:non|not(?: an?)?|isn['’]?t(?: an?)?)[\s-]*hybrid\b(?! *(?:batter|system|issue|part))/gi;
/** The words without the ones that say it's no hybrid. */
export const withoutNotHybrid = (text: string): string => text.replace(NOT_HYBRID, " ");

/** Hybrid from the feed's own words: a powertrain code, a fuel type, or "Hybrid" in the model, trim or series. */
export function hybridFrom(...words: (string | null | undefined)[]): boolean | null {
  const all = words.filter(Boolean).join(" ");
  if (!all) return null;
  const text = withoutNotHybrid(all);
  if (/\b(HEV|PHEV|BEV|MHEV)\b/.test(text) || ELECTRIFIED.test(text)) return true;
  if (text !== all || /\b(combustion|gasoline|unleaded|diesel|gas)\b/i.test(text)) return false;
  return null;
}

/** MarketCheck's powertrain code ("HEV", "PHEV", "BEV", "Combustion"), else the listing's heading. */
function mcHybrid(powertrain: string | null, heading: string | null): boolean | null {
  if (powertrain) {
    if (/^(?:HEV|PHEV|BEV|MHEV|FCEV)$/i.test(powertrain)) return true;
    if (/combustion/i.test(powertrain)) return false;
  }
  return heading && ELECTRIFIED.test(heading) ? true : null;
}

/** MarketCheck /v2/search/car/active (and fsbo) listings. */
export function parseMarketCheck(body: unknown): MarketCar[] {
  const rows = (body as { listings?: unknown[] })?.listings;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((raw, i) => {
    const x = raw as Record<string, unknown>;
    const b = (x.build ?? {}) as Record<string, unknown>;
    const d = (x.dealer ?? {}) as Record<string, unknown>;
    const price = num(x.price);
    if (!price) return [];
    const vin = str(x.vin)?.toUpperCase() ?? null;
    return [{
      id: `mc:${str(x.id) ?? vin ?? i}`,
      source: "marketcheck" as const,
      vin: vin && VIN.test(vin) ? vin : null,
      year: num(b.year),
      make: str(b.make),
      model: str(b.model),
      trim: str(b.trim),
      hybrid: alwaysHybrid(str(b.make), str(b.model), num(b.year)) ? true : mcHybrid(str(b.powertrain_type), str(x.heading)),
      price,
      miles: feedMiles(x.miles),
      feesIncluded: x.price_includes_fees === true ? true : null,
      color: str(x.base_ext_color) ?? str(x.exterior_color),
      dealer: str(d.name),
      city: str(d.city),
      state: str(d.state),
      ...usPoint(num(d.latitude), num(d.longitude)),
      url: httpUrl(x.vdp_url),
      carfaxUrl: null,
      cleanTitle: x.carfax_clean_title === true ? true : null,
      accident: null,
      daysListed: num(x.dom_active) ?? num(x.dom),
      seller: str(x.seller_type) === "private" || str(x.seller_type) === "fsbo" ? "private" : "dealer",
      photo: firstPhoto(x.media),
      oneOwner: x.carfax_1_owner === true ? true : null,
      soldAt: str(x.last_seen_at_date),
    }];
  });
}

/** Both names a car goes by in Auto.dev: a hybrid is filed under "Camry Hybrid" or under "Camry" with a hybrid engine, never both (Dec 31: 278 of 773 were missed). */
export const feedModels = (model: string, hybrid: boolean | null): string => {
  const base = model.replace(/\s*\bhybrid\b\s*/i, " ").trim();
  return hybrid === true && base ? `${base},${base} Hybrid` : model;
};

/** Auto.dev /listings. An accident it reports is bad news worth having; its "none" proves nothing and isn't kept. */
export function parseAutoDev(body: unknown): MarketCar[] {
  const rows = (body as { data?: unknown[] })?.data;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((raw, i) => {
    const x = raw as Record<string, unknown>;
    const v = (x.vehicle ?? {}) as Record<string, unknown>;
    const r = (x.retailListing ?? {}) as Record<string, unknown>;
    const price = num(r.price);
    if (!price || r.used === false) return [];
    const vin = (str(x.vin) ?? str(v.vin))?.toUpperCase() ?? null;
    const h = (x.history ?? {}) as Record<string, unknown>;
    const loc = Array.isArray(x.location) && x.location.length === 2 ? (x.location as unknown[]) : null;
    return [{
      id: `ad:${vin ?? i}`,
      source: "autodev" as const,
      vin: vin && VIN.test(vin) ? vin : null,
      year: num(v.year),
      make: str(v.make),
      model: str(v.model),
      trim: str(v.trim),
      hybrid: alwaysHybrid(str(v.make), str(v.model), num(v.year)) ? true : hybridFrom(str(v.fuel), str(v.model), str(v.trim), str(v.series)),
      price,
      miles: feedMiles(r.miles),
      feesIncluded: null,
      color: str(v.exteriorColor),
      dealer: str(r.dealer),
      city: str(r.city),
      state: str(r.state),
      ...usPoint(loc ? num(loc[1]) : null, loc ? num(loc[0]) : null),
      url: httpUrl(r.vdp),
      carfaxUrl: httpUrl(r.carfaxUrl),
      cleanTitle: null,
      accident: h.accidents === true || (num(h.accidentCount) ?? 0) > 0 ? "reported" : null,
      daysListed: null,
      seller: "dealer",
    }];
  });
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/**
 * One list: duplicates merged (the same VIN from two feeds keeps the richer row), the car being checked left out,
 * and impossible prices dropped (under $1,000, over $250,000, or far from the others: below 40% or above 250% of
 * the middle price, which is where placeholders like "$250,000" and "$1" land).
 */
export function mergeMarket(lists: MarketCar[][], exclude: { vin: string | null }): { cars: MarketCar[]; dropped: number } {
  const byKey = new Map<string, MarketCar>();
  const score = (c: MarketCar) => (c.url ? 2 : 0) + (c.carfaxUrl ? 1 : 0) + (c.miles != null ? 1 : 0) + (c.daysListed != null ? 1 : 0);
  for (const c of lists.flat()) {
    if (exclude.vin && c.vin === exclude.vin) continue;
    const key = c.vin ?? c.url ?? c.id;
    const had = byKey.get(key);
    if (!had) byKey.set(key, c);
    else byKey.set(key, score(c) > score(had) ? { ...had, ...c, carfaxUrl: c.carfaxUrl ?? had.carfaxUrl, daysListed: c.daysListed ?? had.daysListed } : { ...c, ...had, carfaxUrl: had.carfaxUrl ?? c.carfaxUrl });
  }
  const all = [...byKey.values()];
  const mid = median(all.map((c) => c.price));
  const cars = all.filter((c) => c.price >= 1_000 && c.price <= 250_000 && (!mid || (c.price >= 0.4 * mid && c.price <= 2.5 * mid)));
  return { cars, dropped: all.length - cars.length };
}
