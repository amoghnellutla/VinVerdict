/**
 * The price a re-opened listing page shows for its own car, by the same reader every listing goes through. It proves the
 * stored price is today's when they agree, and that it isn't when they don't; it never replaces it. Null unless the
 * page is plainly this car's (its VIN, in the part before any similar cars) and gives a plain cash price: one that needs
 * the dealer's financing, or leaves a charge out, has to be read in full. Pure.
 */
import { carsOf } from "@/lib/deal/cards";
import { thisCarPart } from "@/lib/listing/parse";
import type { PageEvidence } from "./listed";

export function pageAsk(e: PageEvidence): number | null {
  const vin = e.expect?.vin?.toUpperCase();
  if (e.error || !e.main || !vin) return null;
  try {
    const own = thisCarPart([e.h1, e.main].filter(Boolean).join("\n")).raw;
    const cars = carsOf([{ u: e.url, t: own, p: 1 }]);
    const price = cars.length === 1 && cars[0].vin?.toUpperCase() === vin && !cars[0].priceTerms ? cars[0].price : null;
    return price != null && Number.isFinite(price) && price > 0 ? Math.round(price) : null;
  } catch {
    return null;
  }
}
