import "server-only";
import { withinBudget } from "@/lib/budget";
import { FEED_PAGE, fetchFeedPage } from "@/lib/deal/client";
import type { MarketCar } from "@/lib/deal/market";
import type { Claim } from "@/lib/meter";
import { isProfileSearch } from "@/lib/profile/policy";
import { nearMiss, toRow, whyNot, type SavedSearch } from "./match";
import { FEED_SOURCE } from "./review";

/**
 * Dealers' cars from Auto.dev's national feed, a page or two at a time (Phase 4, 2026-12-31). MarketCheck's dealer search reads only
 * the 100 cheapest cars (on Dec 30 that ended at $8,977 for a 2013-20 Camry Hybrid) and stops when its month runs low (none from
 * Dec 23 to 29), so 41 of 203 cars that fit were never seen. Auto.dev's free 1,000 calls were mostly unused. Each six-hour run
 * reads one page of the cheapest-first list, a different one each time, and once a day the newest cars.
 *
 * What the feed says is only a lead: about one car in eight was sold already, and it says nothing about a title. So it is read like
 * any find: the same rules, its own page opened before anything is said, its accidents taken as bad news and never its silence as good.
 */

/** Pages in one round of a search's list: 20 runs are five days. */
export const FEED_ROUND = 20;
const SLOT = 6 * 3_600_000;

/** Calls one run can make for a search: this run's page, one more when the list is shorter than the round, and the newest once a day. */
export const FEED_CALLS = 3;

/** Which page this run reads, and whether it's the day's first six hours (UTC), when the newest cars are read too. Pure. */
export function feedTurn(now: Date): { page: number; newest: boolean } {
  const slot = Math.floor(now.getTime() / SLOT);
  return { page: (slot % FEED_ROUND) + 1, newest: slot % 4 === 0 };
}

export type FeedRow = { url: string; source: string; car: MarketCar; price: number; vin: string | null };
export type FeedRun = { rows: FeedRow[]; read: number; failed: boolean };

/** The feed's cars that fit the search or sit just outside it, one row per VIN. A car with no VIN or no page of its own is left out. Pure. */
export function feedRows(cars: MarketCar[], s: SavedSearch, now = new Date()): FeedRow[] {
  const seen = new Set<string>();
  return cars.flatMap((c) => {
    if (!c.vin || seen.has(c.vin)) return [];
    seen.add(c.vin);
    const fits = whyNot(c, s, now) === null;
    const miss = fits ? null : nearMiss(c, s, now);
    if (!fits && !miss) return [];
    const row = toRow(miss ? { ...c, miss } : c, FEED_SOURCE);
    return row ? [row] : [];
  });
}

/** The most a run waits for the feed: it shares its request with the dealer search, which must never be lost to a slow answer. */
export const FEED_WAIT_MS = 12_000;

export async function feedRun(s: SavedSearch, claim: Claim, now = new Date(), waitMs = FEED_WAIT_MS): Promise<FeedRun> {
  if (isProfileSearch(s) || s.seller === "private") return { rows: [], read: 0, failed: false };
  const turn = feedTurn(now);
  const cars: MarketCar[] = [];
  let failed = false;
  const until = Date.now() + waitMs;
  const read = async (page: number, newest = false) => {
    const left = until - Date.now();
    const r = left > 0 ? await withinBudget(fetchFeedPage(s, { page, newest }, claim), left) : null;
    if (r) cars.push(...r.cars);
    else failed = true;
    return r;
  };
  const first = await read(turn.page);
  // A list shorter than the round: one of its own pages instead, so no run reads nothing.
  if (first && !first.cars.length && first.total) await read(((turn.page - 1) % Math.ceil(first.total / FEED_PAGE)) + 1);
  if (turn.newest) await read(1, true);
  return { rows: feedRows(cars, s, now), read: cars.length, failed };
}

/** What the run's log says of it. `had`: the search's saved listings. Pure. */
export function feedNote(r: FeedRun, had: { url: string; vin: string | null; car: Pick<MarketCar, "vin" | "accident"> }[], on: boolean): string {
  if (r.failed && !r.read) return "Dealer feed (Auto.dev): it didn't answer.";
  const byVin = new Map(had.flatMap((h) => { const v = (h.vin ?? h.car.vin)?.toUpperCase(); return v ? [[v, h] as const] : []; }));
  const urls = new Set(had.map((h) => h.url));
  const fit = r.rows.filter((x) => !x.car.miss);
  const fresh = fit.filter((x) => !byVin.has(x.vin!) && !urls.has(x.url));
  const bad = r.rows.filter((x) => { const was = byVin.get(x.vin!); return x.car.accident === "reported" && !!was && was.car.accident !== "reported"; }).length;
  const name = (x: FeedRow) => `${x.car.year} ${x.car.model} $${x.price.toLocaleString("en-US")} ${x.vin!.slice(-6)}`;
  const names = fresh.length ? ` (${fresh.slice(0, 5).map(name).join("; ")}${fresh.length > 5 ? "; and more" : ""})` : "";
  return `Dealer feed (Auto.dev${on ? "" : ", only counted for now"}): ${r.read} read, ${fit.length} fit, ${fresh.length} not seen before${names}${bad ? `, an accident on record for ${bad} saved car${bad === 1 ? "" : "s"}` : ""}.`;
}
