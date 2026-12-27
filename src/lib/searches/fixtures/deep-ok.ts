/**
 * Test-only: a complete deep check of a car at the price it asks, every part done, saying "worth a closer look". Best so
 * far needs one since 2026-12-25, so a test about another requirement gives its cars one and keeps its own assertions.
 */
import { carName } from "@/lib/deal/market";
import type { DeepDone } from "../deep-complete";
import type { DeepOf } from "../deep-lookup";
import type { DeepShown } from "../deep-result";
import type { Reviewed } from "../review";
import { listingKey } from "../run-view";

export const ALL_DONE: DeepDone = { priced: true, pageRead: true, pageAgrees: true, vinDecoded: true, milesAgree: true, photos: true, ai: true };

export const deepOk = (r: Reviewed, at: Date | string, o: Partial<DeepShown> = {}): DeepShown => ({
  key: listingKey(r.url), url: r.url, name: carName(r.car) || "Test car", price: r.price, miles: r.car.miles ?? null, at: new Date(at).toISOString(),
  vin: r.vin ?? r.car.vin ?? null, decision: "closer-look", headline: "Worth a closer look", by: "ai", reasons: [], confirmed: [], assumptions: [], money: null, todo: [], changeMind: [],
  fit: { year: r.car.year ?? null, make: r.car.make ?? null, model: r.car.model ?? null, hybrid: r.car.hybrid ?? null, price: r.price, fee: null, color: null, title: { status: "unknown", from: null }, accident: { status: "unknown", from: null } },
  priced: true, note: null, report: { call: "buy-if", saved: true }, open: [], done: ALL_DONE, fitNow: null, corrected: null, ...o,
});
/**
 * A car whose owner ticked "clean", with the Carfax he read attached: since 2026-12-26 his tick alone names no source, so a
 * pick needs the report itself (lib/searches/eligibility, two independent origins). Any other car comes back as it is.
 */
export function withReport<T extends Pick<Reviewed, "vin" | "car" | "track">>(r: T): T {
  const t = r.track;
  const at = t?.historyAt ?? t?.at;
  if (t?.history !== "clean" || t.reports || !at) return r;
  const report = { facts: { accidents: 0, title: "clean" as const, provider: "Carfax" as const, asOf: at.slice(0, 10) }, at, label: "your attached Carfax", vin: r.vin ?? r.car.vin ?? null };
  return { ...r, track: { ...t, reports: [report] } };
}
/** Every car deep-checked at `at`. */
export const allDeep = (at: Date | string): DeepOf => (r) => deepOk(r, at);
