import { createHash } from "node:crypto";

/**
 * One model's review, remembered (2027-01-02). A run's requests each judge his whole list several times over, and nearly all
 * of it hasn't changed since the last one: at 6,000 cars that's more server time than the free plan has. The key is
 * everything the answer is worked out from, so a model is judged again as soon as one of its ads, prices, VIN answers or
 * notes changes, and an answer can't be another list's. The clock counts in steps of ten minutes. In this server's memory
 * only. Pure, but for that.
 */
const STEP = 10 * 60_000;
/** Cars remembered at most, over all models: the oldest used go first. */
const ROOM = 20_000;
type Entry = { n: number; value: object[] };
const KEPT = new Map<string, Entry>();
let cars = 0;

/** A function or a table is the same one or it isn't: what's inside can't be read. */
const IDS = new WeakMap<object, number>();
let last = 0;
export const idOf = (x: object | null | undefined): number => { if (!x) return 0; if (!IDS.has(x)) IDS.set(x, ++last); return IDS.get(x)!; };

export const sigOf = (x: unknown): string => createHash("sha1").update(JSON.stringify(x) ?? "").digest("base64");

/** Each row is given as a copy of its own: what a caller adds to one never reaches the next. */
export function remembered<T extends object>(parts: unknown, now: Date, make: () => T[]): T[] {
  const key = sigOf([parts, Math.floor(now.getTime() / STEP)]);
  const had = KEPT.get(key);
  if (had) {
    KEPT.delete(key);
    KEPT.set(key, had);
    return (had.value as T[]).map((r) => ({ ...r }));
  }
  const value = make();
  KEPT.set(key, { n: value.length, value: value.map((r) => ({ ...r })) });
  cars += value.length;
  for (const [k, e] of KEPT) {
    if (cars <= ROOM || k === key) break;
    KEPT.delete(k);
    cars -= e.n;
  }
  return value;
}
/** For the tests, and to measure. */
export const forget = (): void => { KEPT.clear(); cars = 0; };
export const held = () => ({ models: KEPT.size, cars });
