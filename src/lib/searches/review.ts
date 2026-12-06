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
 * Ranked by how far under a typical price for its own year and miles it is, out the door with its dealer's fee.
 */

import { byValue, HEAVY_USE_PER_YEAR, milesPerYear } from "@/lib/deal/insights";
import type { MarketCar } from "@/lib/deal/market";
import { slopesFrom } from "@/lib/deal/rank";
import { parseListing } from "@/lib/listing/parse";
import { evaluateScamRules } from "@/lib/scam/rules";
import { nearMiss, type SearchInput, type SearchMarket } from "./match";
import type { FoundListing } from "./store";

export type Flag = { level: "stop" | "check" | "good"; text: string };
export type VinInfo = { valid: boolean; year?: number | null; make?: string | null; model?: string | null };
export type Reviewed = FoundListing & {
  cost: number;
  perYear: number | null;
  typical: number | null;
  below: number | null;
  flags: Flag[];
  stop: boolean;
  /** How much the price has come down since it was first seen (null: no drop). */
  drop: number | null;
  /** First found in the last 36 hours. */
  isNew: boolean;
  /** The same car on other sites (same year, miles and price): one row, these links too. */
  alsoOn: { source: string; url: string; price: number }[];
};

/** Where a found car came from, in words: MarketCheck's rows, Facebook, Craigslist, or the site's name. */
export function sourceName(f: Pick<FoundListing, "source" | "car">): string {
  if (f.source === "facebook") return "Facebook Marketplace";
  if (f.source === "craigslist") return "Craigslist";
  if (f.source === "dealer") return "Dealer (via MarketCheck)";
  if (f.source === "private seller") return "Private seller (via MarketCheck)";
  return f.source;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const name = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

// The seller's words that are a scam pattern or a serious problem (not "no VIN" or "no price": those are checks).
const SERIOUS = new Set(["pay-gift-card", "pay-wire", "pay-app-upfront", "deposit-first", "shipping-only", "seller-remote", "email-hidden", "title-brand", "odometer-unknown", "no-inspection", "story-title", "auction"]);

export function reviewFound(
  found: FoundListing[],
  search: Pick<SearchInput, "model" | "hybrid"> & Partial<SearchInput> & { market?: SearchMarket | null },
  o: { vins: Record<string, VinInfo>; sightings: { vin: string; url: string; price: number; source: string }[]; now?: Date },
): Reviewed[] {
  const now = o.now ?? new Date();
  // Cars kept as "just outside" under an older, looser rule are dropped when they're no longer close.
  if (search.make && search.minYear != null && search.maxYear != null) {
    const full = search as SearchInput;
    found = found.filter((f) => !f.car.miss || nearMiss({ ...f.car, price: f.price }, full, now) !== null);
  }
  const cars = found.map((f) => ({ ...f.car, price: f.price, url: f.url })) as MarketCar[];
  const withMiles = cars.filter((c) => c.miles != null && c.year != null);
  const base = {
    middle: median(cars.map((c) => c.price + (c.fee?.amount ?? 0))),
    miles: median(withMiles.map((c) => c.miles!)),
    year: Math.round(median(withMiles.map((c) => c.year!))),
  };
  const slopes = withMiles.length >= 6 ? slopesFrom(withMiles, { price: base.middle, miles: base.miles, year: base.year, hybrid: search.hybrid, model: search.model }) : { per10kMiles: null, perYear: null };
  const valued = new Map(byValue(cars, base, slopes).map((c) => [c.url, c]));
  // The yardstick for "too cheap to trust": the national picture from the last daily search, else the dealer prices
  // this search has found (MarketCheck: the cheapest in the US, so a low yardstick, never a harsh one).
  const dealerPrices = found.filter((f) => !/facebook|craigslist/.test(f.source) && f.car.seller === "dealer").map((f) => f.price).sort((a, b) => a - b);
  const ref: { p10: number; said: string } | null =
    search.market && search.market.n >= 5
      ? { p10: search.market.p10, said: `10% of ${search.market.n.toLocaleString("en-US")} similar cars for sale in the US are listed under ${usd(search.market.p10)}` }
      : dealerPrices.length >= 5
        ? { p10: dealerPrices[Math.floor(dealerPrices.length * 0.1)], said: `10% of the ${dealerPrices.length} cheapest dealer listings this search found nationwide are under ${usd(dealerPrices[Math.floor(dealerPrices.length * 0.1)])}` }
        : null;

  const out = found.map((f): Reviewed => {
    const c = valued.get(f.url)!;
    const flags: Flag[] = [];
    const perYear = c.miles != null && c.year != null ? milesPerYear(c.miles, c.year, now) : null;

    // The VIN.
    const vin = f.vin ?? c.vin;
    if (!vin) flags.push({ level: "check", text: "No VIN in the listing: ask the seller for it before going further" });
    else {
      const info = o.vins[vin];
      if (info && !info.valid) flags.push({ level: "stop", text: `The VIN ${vin} fails its check digit: it's mistyped or made up` });
      else if (info && (info.year || info.make || info.model)) {
        const off = [
          info.year && c.year && info.year !== c.year ? `year ${info.year}` : null,
          info.make && c.make && name(info.make) !== name(c.make) ? `make ${info.make}` : null,
          info.model && c.model && !name(info.model).startsWith(name(c.model)) && !name(c.model).startsWith(name(info.model)) ? `model ${info.model}` : null,
        ].filter(Boolean);
        flags.push(off.length ? { level: "stop", text: `The VIN decodes to a different car (${off.join(", ")}, NHTSA): it may be copied from another car` } : { level: "good", text: "The VIN matches the ad (NHTSA)" });
      }
      const elsewhere = o.sightings.filter((s) => s.vin === vin && s.url !== f.url);
      const other = elsewhere.find((s) => Math.abs(s.price - f.price) >= 300);
      if (other) flags.push({ level: "check", text: `The same VIN is also listed at ${usd(other.price)} (${other.source}): ask which price is real, and who owns it` });
    }

    // The seller's own words (collected listing pages).
    if (c.adText) {
      const read = parseListing(c.adText);
      for (const h of evaluateScamRules({ text: c.adText, listing: read, now }).hits) {
        if (SERIOUS.has(h.id)) flags.push({ level: "stop", text: h.title });
        else if (h.id === "accident-reported") flags.push({ level: "check", text: "The listing mentions an accident" });
      }
    }

    // Price.
    const m = ref;
    if (m && c.price < 0.5 * m.p10) {
      // Under half of what the cheapest tenth of similar cars in the whole US ask: bait, a down payment shown as the
      // price, or a car with a serious problem.
      flags.push({ level: "stop", text: `Under half of what the cheapest similar cars ask (${m.said}): too cheap to trust, often bait or a down payment shown as the price` });
    } else if (c.typical != null && c.cost < 0.7 * c.typical) flags.push({ level: "stop", text: `About ${usd(c.typical - c.cost)} under a typical price for its year and miles: too cheap to trust (a branded title, damage, or bait)` });
    const first = f.prices[0]?.p;
    const drop = first != null && first > f.price ? first - f.price : null;
    if (drop && drop >= 100) flags.push({ level: "good", text: `Price down ${usd(drop)} since first seen` });

    // Just outside the search.
    if (c.miss) flags.push({ level: "check", text: `Just outside your search: ${c.miss === "perYear" ? `over your miles a year${perYear != null ? ` (about ${perYear.toLocaleString("en-US")})` : ""}` : c.miss === "miles" ? "over your miles" : "up to 10% over your price"}` });

    // Use and history.
    if (perYear != null && perYear > HEAVY_USE_PER_YEAR) flags.push({ level: "check", text: `Heavy use: about ${perYear.toLocaleString("en-US")} miles a year` });
    if (c.miles == null) flags.push({ level: "check", text: "Miles not shown: ask, or open the listing" });
    if (c.daysListed != null && c.daysListed > 150) flags.push({ level: "check", text: `Listed ${c.daysListed} days: ask why it hasn't sold, and that it's still there` });
    if (c.oneOwner) flags.push({ level: "good", text: "One owner (Carfax)" });
    if (c.cleanTitle) flags.push({ level: "good", text: "Clean title stated" });

    return { ...f, cost: c.cost, perYear, typical: c.typical, below: c.below, flags, stop: flags.some((x) => x.level === "stop"), drop, isNew: now.getTime() - Date.parse(f.firstSeen) < 36 * 3_600_000, alsoOn: [] };
  });

  // The same car on several sites (same year and miles, price within $300, or the same VIN): one row, the others as
  // "also listed on" links. The kept one has the most to go on (a VIN, a photo, a known fee).
  const score = (r: Reviewed) => (r.vin ? 4 : 0) + (r.car.photo ? 2 : 0) + (r.car.fee?.amount != null ? 1 : 0);
  const kept: Reviewed[] = [];
  for (const r of [...out].sort((a, b) => score(b) - score(a))) {
    const twin = kept.find((k) =>
      (k.vin && r.vin && k.vin === r.vin) ||
      (k.car.miles != null && r.car.miles != null && k.car.year === r.car.year && k.car.miles === r.car.miles && Math.abs(k.price - r.price) <= 300 && k.url !== r.url),
    );
    if (twin) twin.alsoOn.push({ source: sourceName(r), url: r.url, price: r.price });
    else kept.push(r);
  }
  for (const k of kept) {
    const other = k.alsoOn.find((a) => Math.abs(a.price - k.price) >= 100);
    if (other) k.flags.push({ level: "good", text: `Also listed on ${other.source} at $${other.price.toLocaleString("en-US")}: ask for the lower price` });
  }

  // Best value first; anything with a serious flag last.
  // Cars that fit first, then those just outside the search, then anything with a serious warning; best value first in each.
  const group = (r: Reviewed) => (r.stop ? 2 : r.car.miss ? 1 : 0);
  return kept.sort((a, b) => group(a) - group(b) || (a.below != null && b.below != null ? b.below - a.below : a.cost - b.cost));
}
