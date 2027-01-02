import "server-only";

/**
 * Adds each car's worked-out money to it while the nationwide policy is on, once, where cars are reviewed: the decision's
 * value gate, the board, the report and the phone notes then all read the same figure. The comparison pool is every car
 * given, so give it every search's cars together. A figure the second working-out disagrees with isn't attached
 * (./context `trusted`): that car's cost stays not known, and it can't be a pick.
 */
import { getFuelPrices } from "@/lib/fuel/client";
import { NO_PREFS, type PatientPrefs } from "@/lib/patient/prefs";
import type { Reviewed } from "@/lib/searches/review";
import { moneyContext, type AskOptions } from "./context";
import { adFault } from "./gates";

/** Gas prices are only for the five years after: a page never waits long for them, last year's average stands in and is said. */
const FUEL_WAIT_MS = 1_500;
export const gasNow = () => Promise.race([getFuelPrices().then((p) => p?.regular ?? null).catch(() => null), new Promise<null>((done) => setTimeout(() => done(null), FUEL_WAIT_MS).unref?.())]);

/**
 * What's known to be wrong with the car, for its cost: a repair its own ad names has no price yet, so its cost has no top
 * and no saving is claimed; and with that or an open recall it isn't offered to be driven home.
 */
export function conditionOf(r: Pick<Reviewed, "car" | "track">): Pick<AskOptions, "work" | "unsafe"> {
  const fault = adFault(r.car.adText);
  const open = Math.max(0, ...[r.car.history, ...(r.track?.reports ?? []).map((x) => x.facts)].map((f) => f?.detail?.openRecalls ?? 0));
  return {
    ...(fault ? { work: [{ id: "ad-fault", label: `The repair its ad names ("${fault}")`, amount: null, source: null }] } : {}),
    unsafe: fault ? `Its ad says "${fault}": have it looked at before anyone drives it far` : open ? `${open} open recall${open > 1 ? "s" : ""} reported: ask a dealer whether it's safe to drive before the repair` : null,
  };
}

/** `zip`: where he takes the car home (the nationwide search's ZIP). Cars without the policy's stamp are given back as they are. */
export async function withWorth(rows: Reviewed[], o: { zip: string | null; prefs?: PatientPrefs | null; now?: Date; fuelPrice?: number | null }): Promise<Reviewed[]> {
  if (!rows.some((r) => r.buyer)) return rows;
  const prefs = o.prefs ?? NO_PREFS;
  const fuelPrice = o.fuelPrice !== undefined ? o.fuelPrice : await gasNow();
  const ctx = moneyContext({ rows: rows.filter((r) => !r.notPrice), prefs, zip: o.zip, fuelPrice, now: o.now ?? new Date() });
  let apart = 0;
  const out = rows.map((r): Reviewed => {
    // A down payment in the price's place says nothing of what the car costs: no figure is worked out from it.
    if (!r.buyer || r.notPrice) return r;
    // Of the EPA versions it can still be, the least economical: its fuel is never put too low.
    const { money, trusted } = ctx.of(r, { mpg: r.buyer.spec.mpg?.low ?? null, ...conditionOf(r) });
    if (money && !trusted) apart++;
    return { ...r, buyer: { ...r.buyer, yearly: prefs.milesPerYear, ...(money && trusted ? { money } : {}) } };
  });
  if (apart) console.error(`nationwide profile: ${apart} cost figure(s) didn't match their second working-out and were left out`);
  return out;
}
