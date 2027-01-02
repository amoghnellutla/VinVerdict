/**
 * The cars a deep check's buyer's report sets side by side with the car checked (app/api/collector, op "deep"): the
 * other Great and Good deals the run found for the same search, best first. Pure.
 *
 * The same car is never its own alternative (audit Deep Check risk 2): the same listing address, or the same VIN at
 * another address (the car syndicated to another site, or another dealer's copy of it). Each alternative says whether
 * its clean title is on record, so the report only calls it a better buy on facts (lib/buyer-report `betterAlt`).
 */

import { carName } from "@/lib/deal/market";
import type { Alt, Copy } from "@/lib/buyer-report/report";
import { cleanTitleFrom, type Reviewed } from "./review";
import { listingKey, type RunView } from "./run-view";

const vinOf = (r: Pick<Reviewed, "vin" | "car">) => (r.vin ?? r.car.vin ?? "").toUpperCase() || null;

/** A car the run found, for a report's side-by-side. `worth`: it passed every check (else its title isn't on record yet). */
export function altOf(r: Reviewed, worth: boolean): Alt {
  const fee = r.car.fee?.amount ?? null;
  const from = cleanTitleFrom(r);
  const vin = vinOf(r);
  return {
    name: carName(r.car) || "A car", url: r.url, year: r.car.year ?? null, miles: r.car.miles ?? null, price: r.price, cost: r.cost,
    feesIn: fee != null || /price includes fees/i.test(r.car.adText ?? ""), tier: r.tier,
    note: !worth ? "title not on record yet" : from === "listing" ? "every check passed; clean title by the ad's word only" : "every check passed",
    ...(vin ? { vin } : {}),
    ...(r.car.city || r.car.state ? { place: [r.car.city, r.car.state].filter(Boolean).join(", ") } : {}),
    // On record: his own history check, or a dealer feed's Carfax (`cleanTitleFrom`); never the ad's word alone.
    ...(from === "you" || from === "carfax" ? { titleOnRecord: true } : {}),
  };
}

/**
 * Other listings of `next`'s own VIN the run found (another site, another dealer name, another seller), each once, at
 * most 3: never an alternative, but never hidden either (R15): their price, miles and seller go in the report, since a
 * copy that disagrees is something to ask about. Any listing of the VIN counts, even one the run left out, folded into
 * the car's row, or found by an earlier run (`board`); one with other miles first, so the limit never hides it.
 */
export function deepCopies(view: Pick<RunView, "worth" | "askTitle" | "left">, next: Reviewed, board: Reviewed[] = []): Copy[] {
  const mine = vinOf(next);
  if (!mine) return [];
  const rows = [...[...view.worth, ...view.askTitle, ...view.left.flatMap((g) => g.cars)].map((c) => c.r).filter((r): r is Reviewed => !!r), next, ...board];
  const all = rows.flatMap((r) => [r, ...(r.merged ?? [])]);
  const apart = (r: Reviewed) => (r.car.miles != null && next.car.miles != null ? Math.abs(r.car.miles - next.car.miles) : 0);
  return all
    .filter((r) => vinOf(r) === mine && listingKey(r.url) !== listingKey(next.url))
    .filter((r, k, xs) => xs.findIndex((o) => listingKey(o.url) === listingKey(r.url)) === k)
    .sort((a, b) => apart(b) - apart(a))
    .slice(0, 3)
    .map((r) => ({ url: r.url, price: r.price, miles: r.car.miles ?? null, seller: r.car.seller === "private" ? "a private seller" : r.car.dealer ?? null }));
}

/** The run's other good cars for `next`'s search, best first, at most 3, never `next` itself under another address. */
export function deepAlternatives(view: Pick<RunView, "worth" | "askTitle">, next: Reviewed): Alt[] {
  const mine = vinOf(next);
  return [...view.worth, ...view.askTitle]
    .map((c) => c.r)
    .filter((r): r is Reviewed => !!r)
    .filter((r) => listingKey(r.url) !== listingKey(next.url) && !(mine && vinOf(r) === mine) && r.searchId === next.searchId && (r.tier === "great" || r.tier === "good") && !r.stop)
    .filter((r, k, all) => all.findIndex((o) => listingKey(o.url) === listingKey(r.url) || (!!vinOf(o) && vinOf(o) === vinOf(r))) === k)
    .slice(0, 3)
    .map((r) => altOf(r, view.worth.some((c) => c.r?.url === r.url)));
}
