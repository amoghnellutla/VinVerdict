import "server-only";
import { dealerFeeFor, dealerFees, fetchSavedSearch } from "@/lib/deal/client";
import type { Claim } from "@/lib/meter";
import { dealerSite, feeFor } from "@/lib/deal/fees";
import { milesPerYear } from "@/lib/deal/insights";
import type { MarketCar } from "@/lib/deal/market";
import { priceAt } from "@/lib/deal/national";
import { isProfileSearch } from "@/lib/profile/policy";
import { MISS_TEXT, nearMiss, toRow, whyNot, type Miss, type SavedSearch, type SearchMarket } from "./match";

/**
 * A saved search's once-a-day nationwide dealer and private-seller search (MarketCheck), read into rows to store:
 * the cars that fit, the ones just outside (said why), each dealer's fee, what the filters left out, and the national
 * price picture. Shared by the owner's page (runSearchAction, with the login) and the PC collector (app/api/collector,
 * with its key), so both do exactly the same. The caller checks the quota first; `claim` counts each call before it is made.
 */

/** MarketCheck calls one run can make. */
export const dealerCalls = (s: Pick<SavedSearch, "seller">) => (s.seller === "all" ? 3 : s.seller === "dealer" ? 2 : 1);

export const NO_DEALER_SEARCH = "Your PC reads the listing sites for this one: it has no dealer search of its own.";

export type DealerRun = {
  rows: { url: string; source: string; car: MarketCar; price: number; vin: string | null }[];
  found: number;
  privateFound: number;
  checked: number;
  fit: number;
  left: string | null;
  notes: string[];
  market: SearchMarket | undefined;
};

export async function dealerRun(s: SavedSearch, claim: Claim): Promise<DealerRun> {
  // The nationwide profile's marker names no car and must never cost a call, whoever asks.
  if (isProfileSearch(s)) return { rows: [], found: 0, privateFound: 0, checked: 0, fit: 0, left: null, notes: [NO_DEALER_SEARCH], market: undefined };
  const r = await fetchSavedSearch(s, claim);
  const book = await dealerFees(r.cars.map((c) => c.url), 30);
  const withFees = r.cars.map((c) => {
    const read = book[dealerSite(c.url) ?? ""];
    return { ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded || read?.included || null, state: c.state, dealerFee: dealerFeeFor(read, c.state) }) };
  });
  // What the filters left out, said plainly ("29 over your miles a year: the least driven averages 15,800 a year").
  const misses = new Map<Miss, number>();
  for (const c of withFees) {
    const m = whyNot(c, s);
    if (m) misses.set(m, (misses.get(m) ?? 0) + 1);
  }
  const overUse = withFees.filter((c) => whyNot(c, s) === "perYear" && c.miles != null && c.year != null).map((c) => milesPerYear(c.miles!, c.year!));
  const left = misses.size
    ? `Left out: ${[...misses].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${n} ${MISS_TEXT[m]}`).join(", ")}.` +
      (overUse.length ? ` The least driven of those over your miles a year averages ${Math.min(...overUse).toLocaleString("en-US")} a year.` : "")
    : null;
  const rows = withFees
    .flatMap((c) => {
      if (whyNot(c, s) === null) return [c];
      const miss = nearMiss(c, s);
      return miss ? [{ ...c, miss }] : [];
    })
    .map((c) => toRow(c, c.seller === "private" ? "private seller" : "dealer"))
    .filter((x): x is NonNullable<typeof x> => x !== null);
  return {
    rows,
    found: r.found,
    privateFound: r.privateFound,
    checked: withFees.length,
    fit: rows.filter((x) => !x.car.miss).length,
    left,
    notes: r.failed.length ? [`MarketCheck's ${r.failed.join(" and ")} didn't load just now.`] : [],
    market: r.stats ? { n: r.stats.n, p10: Math.round(priceAt(r.stats, 10)), p25: Math.round(priceAt(r.stats, 25)), median: Math.round(r.stats.median), at: new Date().toISOString() } : undefined,
  };
}
