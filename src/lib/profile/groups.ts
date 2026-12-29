/**
 * The marker search holds every make and model at once, and a review prices a car against the others it's given: a
 * Corolla must never be priced against Camrys. Here its listings are split by model (a hybrid apart from the gas car),
 * and each part is reviewed as a search of its own (lib/searches/review `reviewFound`). One car never lands in two parts:
 * every listing of a VIN, and a listing without a VIN with the same year, make, model and exact miles, goes where most of
 * its listings are. Pure.
 */
import type { MarketCar } from "@/lib/deal/market";
import { baseModel } from "@/lib/searches/price-model";

type Row = { url: string; vin: string | null; car: Pick<MarketCar, "vin" | "make" | "model" | "year" | "miles" | "hybrid"> };
export type ModelGroup<R> = { key: string; make: string; model: string; hybrid: boolean | null; rows: R[] };

const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const vinOf = (r: Row) => (r.vin ?? r.car.vin ?? "").toUpperCase();

/** What says two listings are one car, before the review joins them for good: the VIN, and the same year, model and exact miles. */
export function carLinks(r: Row): string[] {
  const m = r.car.miles;
  return [vinOf(r), m != null && m % 1000 !== 0 && r.car.year ? `${r.car.year}|${plain(r.car.make)}|${plain(baseModel(r.car.model ?? ""))}|${m}` : ""].filter(Boolean);
}

export function modelGroups<R extends Row>(found: R[]): ModelGroup<R>[] {
  const keyOf = (r: R) => `${plain(r.car.make)}|${plain(baseModel(r.car.model ?? ""))}|${r.car.hybrid === true ? "h" : ""}`;
  // Listings joined by a shared link are one set (a small union-find), and a set goes whole to its most common part.
  const root = found.map((_, i) => i);
  const top = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const first = new Map<string, number>();
  found.forEach((r, i) => carLinks(r).forEach((l) => {
    const j = first.get(l);
    if (j == null) first.set(l, i);
    // The same miles under two different VINs are two cars.
    else if (!vinOf(r) || !vinOf(found[j]) || vinOf(r) === vinOf(found[j])) root[top(i)] = top(j);
  }));
  const sets = new Map<number, number[]>();
  found.forEach((_, i) => sets.set(top(i), [...(sets.get(top(i)) ?? []), i]));
  const out = new Map<string, ModelGroup<R>>();
  for (const set of sets.values()) {
    const votes = new Map<string, number>();
    for (const i of set) votes.set(keyOf(found[i]), (votes.get(keyOf(found[i])) ?? 0) + 1);
    // Tied: the hybrid part (a site that says hybrid read more than one that says nothing), then by name.
    const key = [...votes].sort((a, b) => b[1] - a[1] || Number(b[0].endsWith("|h")) - Number(a[0].endsWith("|h")) || (a[0] < b[0] ? -1 : 1))[0][0];
    const lead = found[set.find((i) => keyOf(found[i]) === key)!];
    const g = out.get(key) ?? { key, make: lead.car.make ?? "", model: baseModel(lead.car.model ?? ""), hybrid: lead.car.hybrid === true ? true : null, rows: [] };
    g.rows.push(...set.map((i) => found[i]));
    out.set(key, g);
  }
  return [...out.values()];
}
