/**
 * Test-only: made-up cars for "Have a look", put through the app's own store, review and decision with a fixed clock. What
 * a test says about a car is all that differs between two of them: the year, the miles, the price, what's typical for it
 * and what its records say.
 */
import { decideAll, type Grouped } from "../best";
import type { DeepShown } from "../deep-result";
import type { Where } from "../look";
import { obs } from "../replay/fixtures";
import { apply, arrival, at, base, REFERENCE, SEARCHES, synthVin, type Obs } from "../replay/harness";
import { reviewFound, type Reviewed } from "../review";
import { foundFrom } from "../store";
import { deepOk } from "./deep-ok";

export const NOW = new Date(at("09:00"));
export const urlOf = (n: number, site = "dealer") => `https://www.${site}.example.com/inventory/${synthVin(n)}`;
/** A dated Carfax of this car: a clean title, and nothing about accidents. */
export const TITLED = { title: "clean", provider: "Carfax", asOf: "2026-12-14", channel: "history-section" } as const;
/** The same report also says no accidents were reported. */
export const CLEAN = { ...TITLED, accidents: 0 } as const;
/** What a typical one costs here unless a test says otherwise. */
const TYPICAL = 9_000;

export type Spec = {
  n: number; price: number; miles?: number | null; year?: number; make?: string; model?: string; trim?: string; hybrid?: boolean;
  /** With fees; null: too few cars like it. */
  typical?: number | null;
  history?: object | null;
  /** `null`: nobody states the dealer's fee. */
  fee?: { amount: number; source: string } | null;
  car?: object; source?: string; site?: string; seen?: string;
};
const offer = (s: Spec): Obs =>
  base({
    id: `K${s.n}-${s.site ?? "dealer"}`, url: urlOf(s.n, s.site), source: s.source ?? "dealer", price: s.price, observed: s.seen ?? at("08:30"),
    car: {
      vin: synthVin(s.n), year: s.year ?? 2015, make: s.make ?? "Toyota", model: s.model ?? "Camry", trim: s.trim ?? "LE", hybrid: s.hybrid ?? true, miles: s.miles === undefined ? 92_000 : s.miles,
      ...(s.fee === undefined ? { feesIncluded: true } : { feesIncluded: null, fee: s.fee }), cleanTitle: null, accident: null, history: s.history === undefined ? CLEAN : s.history, ...s.car,
    } as Obs["car"],
  });

/** Each offer as its search reviews it. Its typical price is the test's own, so two cars can be set side by side. */
export function reviewed(specs: Spec[], now = NOW): Reviewed[] {
  // Stored as a car the replay's own search takes, then given the test's year, miles and price: that search isn't what these are about.
  const offers = new Map(specs.map((s) => [urlOf(s.n, s.site), offer(s)]));
  const stored = [...offers.values()].map((o) => obs({ ...o, price: Math.min(o.price, 15_000), car: { ...o.car, year: 2020, make: "Toyota", model: "Camry", hybrid: true, miles: 90_000, feesIncluded: true } }));
  const found = [...apply(arrival(stored)).rows.get(1)!.values()].map(foundFrom);
  const spec = new Map(specs.map((s) => [urlOf(s.n, s.site), s]));
  const asked = found.map((f) => { const { price } = spec.get(f.url)!; return { ...f, price, car: { ...offers.get(f.url)!.car, price } as typeof f.car, prices: [{ p: price, at: f.firstSeen }] }; });
  const order = [...spec.keys()];
  const vins = Object.fromEntries(asked.filter((f) => f.vin).map((f) => [f.vin!, { valid: true, year: f.car.year!, make: f.car.make!, model: f.car.model! }]));
  return reviewFound(asked, { ...SEARCHES.A, model: "", make: "", hybrid: null, minYear: 2000, maxYear: 2030, maxPrice: 60_000, maxMiles: 400_000 } as never, { vins, sightings: [], now, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} })
    .map((r) => {
      const s = spec.get(r.url)!;
      const typical = s.typical === undefined ? TYPICAL : s.typical;
      const below = typical == null ? null : typical - r.cost;
      const share = typical == null ? 0 : below! / typical;
      return { ...r, typical, below, tier: typical == null ? null : share < -0.05 ? "overpay" : share >= 0.1 ? "good" : "fair" } as Reviewed;
    })
    // In the order the test names them, not the review's.
    .sort((a, b) => order.indexOf(a.url) - order.indexOf(b.url));
}

/** Every part of its deep check done but the paid price check, which runs last. */
export const ready = (r: Reviewed, now = NOW, o: Partial<DeepShown> = {}): DeepShown => deepOk(r, now, { priced: false, done: { ...deepOk(r, now).done!, priced: false }, ...o });
export type DeepFor = (r: Reviewed) => DeepShown | undefined;
export const decideOn = (rs: Reviewed[], deep: DeepFor | undefined = (r) => ready(r), now = NOW): Grouped[] => decideAll([{ search: { id: 1, name: "A" }, reviewed: rs }], deep, { now });
export const boardOf = (specs: Spec[], deep?: DeepFor, now = NOW): Grouped[] => decideOn(reviewed(specs, now), deep, now);
export const noHome: Where = () => ({ place: "Raleigh, NC", away: 420, home: null });
