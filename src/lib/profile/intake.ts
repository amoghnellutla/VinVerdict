/**
 * What the server does with the pages the collector reads for the nationwide profile. The whole country lists more cars
 * than can be stored and read back for every request (a read past 20,000 rows fails, and then nothing is recommended), so
 * each run may add only so many new ones: the cheapest of each model on a page first, and the rest are counted and said,
 * never dropped in silence. Pure.
 */
import type { MarketCar } from "@/lib/deal/market";
import { baseModel } from "@/lib/searches/price-model";

/** Cars kept for the marker search at once (those seen in the last 21 days). */
export const STORE_MAX = 6_000;
const ROOMY = 4_500;
export const RUN_NEW = 1_000;
/**
 * New cars this run may add. `cut`: the stored ones couldn't be read to their end (20261226_collector_reads.sql not run),
 * so how many there are isn't known and few are added.
 */
export function roomFor(stored: number, cut: boolean): number {
  if (cut) return 60;
  return stored <= ROOMY ? RUN_NEW : Math.max(40, Math.floor((STORE_MAX - stored) / 4));
}

type Priced = { price: number; car: Pick<MarketCar, "make" | "model" | "year" | "hybrid"> & { titleBranded?: boolean | null } };
const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** One model of one year, a hybrid apart from the gas car. */
export const askKey = (c: Priced["car"]): string | null => (c.make && c.model && c.year ? `${plain(c.make)}|${plain(baseModel(c.model))}|${c.hybrid === true ? "h" : ""}|${c.year}` : null);

/**
 * The middle asking price of each model and year among the stored cars (a year either side, 5 or more), only to choose
 * which listings the collector opens first. Never a value shown to him or a reason to leave a car out.
 */
export function middleAsks(rows: Priced[]): Record<string, number> {
  const by = new Map<string, number[]>();
  for (const r of rows) {
    if (r.car.titleBranded || !r.car.year) continue;
    for (const d of [-1, 0, 1]) {
      const k = askKey({ ...r.car, year: r.car.year + d });
      if (k) by.set(k, [...(by.get(k) ?? []), r.price]);
    }
  }
  return Object.fromEntries([...by].flatMap(([k, ps]) => (ps.length >= 5 ? [[k, Math.round(ps.sort((a, b) => a - b)[ps.length >> 1])]] : [])));
}

/** The new cars that fit in `room`: the cheapest of each model and year in turn, so one common model can't fill it. The rest are `over`. */
export function keepSome<R extends Priced>(rows: R[], room: number): { kept: R[]; over: R[] } {
  if (rows.length <= room) return { kept: rows, over: [] };
  const by = new Map<string, R[]>();
  for (const r of [...rows].sort((a, b) => a.price - b.price)) by.set(askKey(r.car) ?? "?", [...(by.get(askKey(r.car) ?? "?") ?? []), r]);
  const turns = [...by.values()];
  const kept = new Set<R>();
  for (let i = 0; kept.size < room && turns.some((t) => t[i]); i++) for (const t of turns) if (t[i] && kept.size < room) kept.add(t[i]);
  return { kept: rows.filter((r) => kept.has(r)), over: rows.filter((r) => !kept.has(r)) };
}
