"use server";

import { currentUser } from "@/lib/auth/session";
import { dealerFeeFor, dealerFees, fetchLowMileage, fetchMarket, MAX_MARKET_CALLS, safePublicUrl, type NationalSearch } from "@/lib/deal/client";
import { dealerSite, feeFor } from "@/lib/deal/fees";
import { mergeMarket, type MarketCar } from "@/lib/deal/market";
import { rateLimit } from "@/lib/rate-limit";
import { paidLookup } from "@/lib/plan/entitlements";
import { claimUsage } from "@/lib/usage";

export type MarketState =
  | { status: "error"; message: string }
  | {
      status: "done";
      cars: MarketCar[];
      /** The cheapest similar cars nationwide (same search as `national`), each with its fee: the exact count. */
      cheapest: MarketCar[];
      /** Every similar car for sale in the US, summarised (count and price percentiles), and how "similar" was set. */
      national: NationalSearch | null;
      sold: MarketCar[];
      /** Every similar car sold nationwide in the last 90 days, summarised. */
      soldNational: NationalSearch | null;
      privateFound: number;
      found: number;
      dropped: number;
      notes: string[];
      /** This car's own dealer fee, read from the dealer's website (its own listing, or another of its cars). */
      targetDealerFee: { fee: number | null; included: boolean; site: string } | null;
    };

/**
 * The Deal finder's nationwide search (owner only): every similar car for sale in the US (counted and summarised,
 * the cheapest car by car), similar cars sold nationwide in the last 90 days, private sellers nationwide, and each
 * dealer's doc fee from its own website. Costs up to 6 MarketCheck calls and 1 Auto.dev call, cached a day per car,
 * checked against the free quota first (fails closed). Dealer websites are free to read.
 */
export async function findMarketAction(input: { vin: string | null; make: string; model: string; year: number; miles: number; hybrid: boolean | null; listingUrl?: string | null; zip?: string | null }): Promise<MarketState> {
  const user = await currentUser();
  if (!user) return { status: "error", message: "Log in as the owner to search similar cars nationwide." };
  if (!rateLimit(`deal-market:${user.id}`, 6, 60_000)) return { status: "error", message: "Too many searches in a minute. Wait a moment." };
  const make = typeof input.make === "string" ? input.make.trim().slice(0, 40) : "";
  const model = typeof input.model === "string" ? input.model.trim().replace(/\s+hybrid$/i, "").slice(0, 60) : "";
  const thisYear = new Date().getFullYear();
  if (!/^[a-z][a-z -]{1,39}$/i.test(make) || !/^[a-z0-9][a-z0-9 .-]{0,59}$/i.test(model)) return { status: "error", message: "The car's make and model weren't read, so similar cars can't be searched." };
  if (!Number.isInteger(input.year) || input.year < 1990 || input.year > thisYear + 1) return { status: "error", message: "The car's model year wasn't read." };
  if (!Number.isFinite(input.miles) || input.miles < 0 || input.miles > 500_000) return { status: "error", message: "The car's miles weren't read: add them (Fix in 'What we read from the ad') and try again." };
  const vin = typeof input.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(input.vin) ? input.vin : null;
  const hybrid = input.hybrid === true ? true : input.hybrid === false ? false : null;
  const listingUrl = typeof input.listingUrl === "string" && input.listingUrl.length <= 2_000 && safePublicUrl(input.listingUrl) ? input.listingUrl : null;

  const gate = await paidLookup(MAX_MARKET_CALLS);
  if (!gate.ok) return { status: "error", message: gate.message };
  const zip = typeof input.zip === "string" && /^\d{5}$/.test(input.zip) ? input.zip : null;
  const got = await fetchMarket({ make, model, year: input.year, miles: Math.round(input.miles), hybrid, zip }, claimUsage);

  // This car's own listing in the feed (same VIN), for its dealer's website.
  const own = vin ? got.lists.flat().find((c) => c.vin === vin) : undefined;
  const ownSite = dealerSite(own?.url) ?? dealerSite(listingUrl);
  const { cars, dropped } = mergeMarket(got.lists, { vin });
  // The cheapest cars first: their fees decide the exact count at the cheap end.
  const book = await dealerFees([own?.url ?? listingUrl, ...got.cheapest.map((c) => c.url), ...cars.map((c) => c.url)], 30);
  const withFee = (c: MarketCar): MarketCar => {
    const read = book[dealerSite(c.url) ?? ""];
    return { ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded || read?.included || null, state: c.state, dealerFee: dealerFeeFor(read, c.state) }) };
  };
  const read = ownSite ? book[ownSite] : undefined;
  return {
    status: "done",
    cars: cars.map(withFee),
    cheapest: got.cheapest.filter((c) => c.vin !== vin).map(withFee),
    // MarketCheck's count includes this car itself when it's listed there.
    national: got.national && own && got.cheapest.some((c) => c.vin === vin) ? { ...got.national, stats: { ...got.national.stats, n: Math.max(0, got.national.stats.n - 1) } } : got.national,
    sold: got.sold.filter((c) => c.vin !== vin).map(withFee),
    soldNational: got.soldNational,
    privateFound: got.privateFound,
    found: got.found,
    dropped,
    notes: got.notes,
    targetDealerFee: ownSite && read ? { fee: dealerFeeFor(read, own?.state ?? null), included: read.included, site: ownSite } : null,
  };
}

export type LowMileageState = { status: "error"; message: string } | { status: "done"; cars: MarketCar[]; found: number; perYear: number };

/**
 * Nationwide deals among cars that weren't driven hard (Amogh: "if I want less than 15k miles per year these are
 * deals across nationwide"): the cheapest similar cars in the US at `perYear` miles a year or less, each with its
 * dealer's fee. Owner only; 1 MarketCheck call, cached a day, checked against the free quota first.
 */
export async function findLowMileageAction(input: { make: string; model: string; year: number; hybrid: boolean | null; perYear: number }): Promise<LowMileageState> {
  const user = await currentUser();
  if (!user) return { status: "error", message: "Log in as the owner to search nationwide." };
  if (!rateLimit(`deal-lowmiles:${user.id}`, 6, 60_000)) return { status: "error", message: "Too many searches in a minute. Wait a moment." };
  const make = typeof input.make === "string" ? input.make.trim().slice(0, 40) : "";
  const model = typeof input.model === "string" ? input.model.trim().replace(/\s+hybrid$/i, "").slice(0, 60) : "";
  const thisYear = new Date().getFullYear();
  if (!/^[a-z][a-z -]{1,39}$/i.test(make) || !/^[a-z0-9][a-z0-9 .-]{0,59}$/i.test(model)) return { status: "error", message: "The car's make and model weren't read." };
  if (!Number.isInteger(input.year) || input.year < 1990 || input.year > thisYear + 1) return { status: "error", message: "The car's model year wasn't read." };
  const perYear = [10_000, 12_000, 15_000, 20_000].includes(input.perYear) ? input.perYear : 15_000;
  const hybrid = input.hybrid === true ? true : input.hybrid === false ? false : null;
  const gate = await paidLookup({ marketcheck: 1 });
  if (!gate.ok) return { status: "error", message: gate.message };
  const got = await fetchLowMileage({ make, model, year: input.year, miles: 0, hybrid }, perYear, claimUsage);
  if (got.failed) return { status: "error", message: "MarketCheck didn't answer just now. Try again in a minute." };
  const book = await dealerFees(got.cars.map((c) => c.url), 30);
  const cars = got.cars.map((c) => {
    const read = book[dealerSite(c.url) ?? ""];
    return { ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded || read?.included || null, state: c.state, dealerFee: dealerFeeFor(read, c.state) }) };
  });
  return { status: "done", cars, found: got.found, perYear };
}
