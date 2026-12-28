/**
 * What a car costs once it's home, and the most its trip may cost (PLAN: Patient Buyer, 2026-12-27). Whole cents. Each
 * amount says where it's from and whether it's added, already in the price, or not known; an unknown one never counts as
 * zero, and leaves the high end open. Pure.
 */
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { STATE_TAX } from "@/lib/costs/stateTax";
import { NJ_RATES } from "@/lib/costs/nj";
import { capFor, feeIsExact } from "@/lib/deal/fees";
import type { MarketCar } from "@/lib/deal/market";
import { usd } from "@/lib/format";
import type { StateCode } from "@/lib/geo/zip";
import { LOCAL_MILES, type PatientPrefs } from "./prefs";

export const cents = (dollars: number) => Math.round(dollars * 100);
export const dollars = (c: number) => usd(Math.round(c / 100));

export type Amount = {
  label: string;
  /** "included": in the price already, so never added. "unknown": what it costs isn't known. */
  status: "added" | "included" | "unknown";
  low: number;
  high: number;
  from: string;
  /** When its source was read (ISO), where that's known. */
  at?: string;
};
/** `high` null: a cost that matters isn't known, so there's no honest top. */
export type Total = { low: number; high: number | null };

export function totalOf(lines: Amount[]): Total {
  const sum = (k: "low" | "high") => lines.reduce((s, l) => s + (l.status === "added" ? l[k] : 0), 0);
  return { low: sum("low"), high: lines.some((l) => l.status === "unknown") ? null : sum("high") };
}

type CostCar = Pick<MarketCar, "year" | "seller" | "fee" | "feesIncluded" | "state">;
const exact = (low: number, high = low) => ({ status: "added" as const, low, high });

/** Everything before the trip: the seller's price and charges, the state's, and the inspection. `charges`: dollars the ad requires on top. */
export function beforeTrip(i: { price: number; car: CostCar; charges: number; readAt: string; state: StateCode | null; prefs: PatientPrefs; now: Date }): Amount[] {
  const { car, state } = i;
  const isPrivate = car.seller === "private";
  const fee = car.fee;
  const known = !isPrivate && !car.feesIncluded && !!fee && feeIsExact(fee) && fee.source !== "included" && fee.amount != null;
  const capped = isPrivate || known || car.feesIncluded || fee?.source === "included" ? null : capFor(car.state ?? null, i.price);
  const lines: Amount[] = [{ label: "Asking price", ...exact(cents(i.price)), from: "The listing", at: i.readAt }];
  if (car.feesIncluded || fee?.source === "included") lines.push({ label: "Dealer fee", status: "included", low: 0, high: 0, from: "The listing says it's in the price", at: i.readAt });
  else if (known) lines.push({ label: "Dealer fee", ...exact(cents(fee.amount!)), from: "Stated by the dealer", at: i.readAt });
  // The law of the dealer's state sets the most it can be: a real top, so the fee no longer decides everything. Still not zero.
  else if (capped) lines.push({ label: "Dealer fee", ...exact(0, cents(capped.amount)), from: `Not stated; ${car.state!.toUpperCase()} law allows ${capped.amount ? `up to ${usd(Math.round(capped.amount))}` : "none at this price"} (${capped.cap.year} figure)` });
  else if (!isPrivate) lines.push({ label: "Dealer fee", status: "unknown", low: 0, high: 0, from: "Not stated" });
  if (i.charges > 0) lines.push({ label: "Required extras", ...exact(cents(i.charges)), from: "The ad requires them", at: i.readAt });

  if (!state || !car.year) lines.push({ label: "Tax, title and registration", status: "unknown", low: 0, high: 0, from: state ? "The model year isn't known" : "Save your home ZIP" });
  else {
    // Taxed as the state does it (lib/costs): on the price with the dealer's own charges.
    const extra = (known ? fee.amount! : 0) + i.charges;
    const at = (fees: number) => cents(outTheDoor({ state, price: i.price, docFee: fees, seller: isPrivate ? "private" : "dealer", modelYear: car.year!, inspection: 0, nj: { weightClass: "light", financed: false }, now: i.now }).total - i.price - fees);
    const [tax, most] = [at(extra), at(extra + (capped?.amount ?? 0))];
    const from = state === "NJ" ? `New Jersey's rates, checked ${NJ_RATES.asOf}; a cash purchase of a car under 3,500 lb` : `${state}'s car tax`;
    // Over 3,500 lb costs more a year in New Jersey, and the listing doesn't say the weight.
    const reg = NJ_RATES.registration;
    lines.push(state === "NJ" ? { label: "Tax, title and registration", ...exact(tax, most + cents(reg.heavy.older - reg.light.older)), from } : { label: "Car tax", ...exact(tax, most), from });
    if (state !== "NJ") lines.push({ label: "Title and registration", status: "unknown", low: 0, high: 0, from: `See ${state}'s motor vehicle office` });
    if (STATE_TAX[state].local) lines.push({ label: "Local car tax", status: "unknown", low: 0, high: 0, from: "Your city or county's rate" });
  }
  const look = i.prefs.inspection ?? NJ_RATES.inspection;
  lines.push({ label: "Independent inspection", ...exact(cents(look.low), cents(look.high)), from: i.prefs.inspection ? "Your setting" : "Usual price range" });
  return lines;
}

/** Roads are longer than a straight line; how much varies, so the high end allows for it. An assumption, and said as one. */
export const ROAD_FACTOR = 1.3;

/** The trip home as one line: never shipping and a drive back together. */
export function tripCost(away: number | null, p: PatientPrefs): Amount {
  if (away != null && away <= (p.localMiles ?? LOCAL_MILES)) return { label: "Getting it home", ...exact(0), from: "Near enough to fetch yourself" };
  if (away == null) return { label: "Getting it home", status: "unknown", low: 0, high: 0, from: "Where the car is isn't known" };
  if (!p.perMile) return { label: "Getting it home", status: "unknown", low: 0, high: 0, from: "Add your price a mile in Settings" };
  const fixed = p.tripFixed ?? { low: 0, high: 0 };
  return { label: "Getting it home", ...exact(Math.round(away * p.perMile.low) + cents(fixed.low), Math.round(away * ROAD_FACTOR * p.perMile.high) + cents(fixed.high)), from: "Your price a mile, for about this distance" };
}

/**
 * The most the trip may cost: what's left under the all-in cap, or under the local car after the savings he asks for,
 * whichever is less. `local`: the local car's conservative total (its low end). Negative: not worth it on price alone.
 */
export function tripLimit(i: { before: number; cap: number | null; local: number | null; savings: number }): { limit: number | null; breakEven: number | null; by: "cap" | "local" | null } {
  const underCap = i.cap == null ? null : i.cap - i.before;
  const breakEven = i.local == null ? null : i.local - i.before;
  const underLocal = breakEven == null ? null : breakEven - i.savings;
  if (underCap == null && underLocal == null) return { limit: null, breakEven, by: null };
  const byLocal = underLocal != null && (underCap == null || underLocal <= underCap);
  return { limit: byLocal ? underLocal : underCap, breakEven, by: byLocal ? "local" : "cap" };
}
