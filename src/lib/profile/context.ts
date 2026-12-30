/**
 * The one place a page or a job asks for a car's money: built once for a board (the comparison index is worked out once,
 * however many cars and models are on it), then asked car by car. `trusted` false means the second working-out disagrees:
 * the car may not be shown as best until it does. Pure: the loader brings the rows, his settings and today's fuel price.
 */
import { zipToState } from "@/lib/geo/zip";
import type { PatientPrefs } from "@/lib/patient/prefs";
import type { Reviewed } from "@/lib/searches/review";
import { awayFrom, buildPool, compare, type Comparison, type KeyOf } from "./comps";
import { moneyFor, type MoneyFull, type MoneyInput } from "./money";
import { lifeBand, type RankInput } from "./rank";
import { recheckClaim, recompute, type Mismatch } from "./recompute";
import type { Group } from "./reliability";

export type AskOptions = Pick<MoneyInput, "work" | "unsafe" | "doubts" | "shipQuote" | "newPrice"> & { /** EPA combined for its confirmed variant (the catalog). */ mpg: number | null };
export type CarMoney = {
  /** Null: the listing gives no cash price (a down payment, a trade-in amount, no price at all). */
  money: (Omit<MoneyFull, "comps"> & { comps: Comparison }) | null;
  mismatches: Mismatch[];
  trusted: boolean;
};
export type MoneyContext = { of: (r: Reviewed, o: AskOptions) => CarMoney };

export function moneyContext(i: {
  /** Every reviewed car on the owner's searches, listings of one VIN included. */
  rows: Reviewed[];
  prefs: PatientPrefs;
  zip: string | null;
  /** Today's regular gas, dollars a gallon (lib/fuel/client `getFuelPrices`); null when it couldn't be read. */
  fuelPrice: number | null;
  now: Date;
  /** The catalog's own configuration of a car, when it has one (else make, model, powertrain and generation). */
  keyOf?: KeyOf;
}): MoneyContext {
  const state = i.zip ? zipToState(i.zip) : null;
  const pool = buildPool(i.rows, { state, zip: i.zip, prefs: i.prefs, fuelPrice: i.fuelPrice, now: i.now, keyOf: i.keyOf });
  return {
    of(r, o) {
      const input: MoneyInput = { price: r.price, readAt: r.lastSeen, url: r.url, car: { ...r.car, miles: r.car.miles || null }, state, away: awayFrom(i.zip, r.car), prefs: i.prefs, fuelPrice: i.fuelPrice, now: i.now, ...o };
      const m = moneyFor(input);
      if (!m) return { money: null, mismatches: [], trusted: false };
      const money = { ...m, comps: compare(r, m, pool) };
      const mismatches = [...recompute(input, m), ...recheckClaim(r, i.rows, money, i.now)];
      return { money, mismatches, trusted: !mismatches.length };
    },
  };
}

/** What the order needs about one car (./rank). `doubted`: its miles are disputed, so they support no life band. */
export function rankInputOf(i: { id: string; name: string; r: Reviewed; money: Pick<MoneyFull, "cash" | "fiveYear"> | null; mpg: number | null; reliability: Group; prefs: PatientPrefs; doubted?: boolean }): RankInput {
  return { id: i.id, name: i.name, reliability: i.reliability, mpg: i.mpg, cash: i.money?.cash ?? null, life: lifeBand(i.r.car.miles || null, i.prefs.milesPerYear, i.doubted), miles: i.doubted ? null : i.r.car.miles || null, fiveYear: i.money?.fiveYear?.base ?? null };
}
