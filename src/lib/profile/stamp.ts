import "server-only";

/** Adds to each found car what the buyer policy needs to judge it (./spec.ts `BuyerRow`): one way for every page and the collector. */
import type { MarketCar } from "@/lib/deal/market";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import type { SavedSearch } from "@/lib/searches/match";
import { remember } from "@/lib/searches/remember";
import { specFor, type CarAsked } from "./catalog";
import { policyFor, policyRev } from "./policy";
import { scheduleFor } from "./schedules";
import type { BuyerRow, Spec } from "./spec";

const specs = new Map<string, Spec>();
const specOf = (c: CarAsked, min: number) => remember(() => specFor(c, min), JSON.stringify([min, c]), specs);

export type Stamp = (car: Pick<MarketCar, "year" | "make" | "model" | "trim" | "hybrid">, decoded: DecodedVin | null) => BuyerRow;

/** For `reviewFound`'s `buyer`: undefined while the owner's policy is off, and then nothing about a review changes. */
export function stampFor(searches: Pick<SavedSearch, "make" | "model" | "active">[]): Stamp | undefined {
  const policy = policyFor(searches);
  if (!policy) return undefined;
  // One policy, one stamp: what was judged with it can be used again (lib/searches/model-memory).
  const had = STAMPS.get(policy);
  if (had) return had;
  const rev = policyRev(policy);
  const stamp: Stamp = (car, decoded) => {
    const spec = specOf({ year: car.year, make: car.make, model: car.model, trim: car.trim, hybrid: car.hybrid, decoded }, policy.epaCombinedMpgMin);
    const schedule = scheduleFor({ year: car.year, make: car.make, model: car.model, hybrid: spec.hybrid, decoded });
    return { rev, spec, vin: decoded ? { year: decoded.year, clean: decoded.clean, note: decoded.errorText.slice(0, 160) } : null, ...(schedule ? { schedule } : {}) };
  };
  STAMPS.set(policy, stamp);
  return stamp;
}
const STAMPS = new WeakMap<object, Stamp>();
