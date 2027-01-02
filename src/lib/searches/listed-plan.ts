/**
 * Which listings the PC collector re-opens to see they're still there (Amogh 2026-12-17: Best so far showed cars taken
 * down or sold), and the cars taken off as "No longer listed". Pure.
 *
 * The recheck list is the cars Best so far would show, then the ones a listing page itself could settle (`readsHistory`:
 * no history read yet, everything else in place), then the best-priced ones that only lack a VIN, each of their listings
 * once, with two a run for well-priced cars the searches stopped showing (`lostReads`): never checked first, then the one confirmed longest ago. A listing already seen gone isn't re-opened. Without the
 * middle group an empty board would stay empty: a car missing only its history was never opened again, so it could never
 * show one (release review of df3fd7a: evidence collection first).
 * The collector opens a few each run inside its listing budget, never on a site that refused it (lib/searches/listed
 * reads each page).
 */
import { askFirst, bestAcross, boardGroups } from "./best";
import { ageOf, decide, twinsByVin } from "./eligibility";
import { listedKey, resting, type Ledger } from "./listed";
import { closedSite } from "./closed-pages";
import { LOOK_ON } from "./look-flag";
import { awaitsLook, lastSeen } from "./place";
import { fraudDoubt, isPassed, noAccidentSeen, type Reviewed } from "./review";

type Items = { search: { id: number; name: string }; reviewed: Reviewed[] }[];

/**
 * One listing to re-open, with the car its page should show. `read`: "history" when the page's own history section is
 * what the car lacks, or the car is a pick; the collector then reads it and sends the page like any listing it opens,
 * for `search`. "page": the car lacks its VIN, which a big site's listing page shows and its card doesn't (Dec 26: opened
 * CarGurus pages gave it 11 times of 11, Autotrader's 4 of 6; 27 well-priced cars had never been opened): sent the same way.
 */
export type RecheckItem = { url: string; expect: { year: number | null; model: string | null; vin: string | null }; search?: number; read?: "history" | "page" };

/** Sites whose listing page has a history section the collector reads (tools/auto_collect.py `read_history`). */
const HISTORY_SITES = /(?:^|\.)truecar\.com$/;
export const readsHistory = (url: string) => {
  try {
    return HISTORY_SITES.test(new URL(url).hostname) && !closedSite(url);
  } catch {
    return false;
  }
};
/** History pages a run at most: they all sit on one site, whose bot check answers a burst (the run spaces them out). */
export const HISTORY_READS = 2;
/** Picks re-read before anything else in a run: cars, not listings (Dec 26: one car on two sites took both places). */
const PICKS_FIRST = 3;
/** Pages read for a VIN, a site, a run at most: a burst on one site is what its bot check answers. */
export const VIN_READS_PER_SITE = 4;
const site = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
/** Private sellers' sites: the run already opens their pages whole, and one without a VIN has none to show. */
const OPENED_BY_THE_RUN = /(?:^|\.)(?:facebook|craigslist|offerup)\.(?:com|org)$/;

/** Well-priced cars the searches stopped showing, re-opened a run at most. */
export const LOST_READS = 2;
/**
 * Great and Good cars nobody has confirmed lately ("Not confirmed since Dec 18"), with a VIN and nothing against them, best
 * priced first. Dropping out of a search's first pages isn't being sold, and nothing else ever opened them again: on Dec
 * 25, 2026 364 of 903 cars were held for this, 53 of them well priced. The page settles it: still there, or taken down.
 */
export function lostReads(items: Items): RecheckItem[] {
  const vin = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
  const live = new Set(items.flatMap((i) => i.reviewed.filter((r) => !r.maybeSold && !r.gone).map(vin)));
  const seen = new Set<string>();
  return items
    .flatMap(({ search, reviewed }) => reviewed.map((r) => ({ search, r })))
    .filter(({ r }) => r.maybeSold && !r.gone && !!vin(r) && !live.has(vin(r)) && (r.tier === "great" || r.tier === "good") && !r.stop && !r.titleRisk && !r.car.miss && !r.car.titleBranded && !isPassed(r) && !fraudDoubt(r) && noAccidentSeen(r) && !OPENED_BY_THE_RUN.test(site(r.url)))
    .sort((a, b) => Number(b.r.tier === "great") - Number(a.r.tier === "great") || (b.r.below ?? 0) - (a.r.below ?? 0))
    .filter(({ r }) => !seen.has(vin(r)) && !!seen.add(vin(r)))
    .map(({ search, r }) => ({ url: r.url, expect: { year: r.car.year ?? null, model: r.car.model ?? null, vin: vin(r) }, search: search.id, read: "page" as const }));
}

/** Cars with their title on record, re-opened a run at most. */
export const TITLED_READS = 3;
/** A price read this lately isn't read again: four runs a day, so each car's page is opened once or twice a day: a price older than a day takes it off the board. */
const TITLED_AFTER = 11 * 3_600_000;
/**
 * Cars with their title on record and nothing against them ("Have a look"), whose price hasn't been read in most of a day,
 * longest ago first: one drops off the board when its price is a day old, and a search's first pages rarely show it
 * twice. Read whole, so its price, fee and miles are today's.
 */
export function titledReads(items: Items, now: Date): RecheckItem[] {
  if (!LOOK_ON) return [];
  const twins = twinsByVin(items);
  const vin = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
  const seen = new Set<string>();
  return items
    .flatMap(({ search, reviewed }) => reviewed.map((r) => ({ search, r, d: decide(r, { now, twins: twins.get(vin(r)) }) })))
    .filter(({ r, d }) => awaitsLook(r, d, now, undefined, twins.get(vin(r))) && !((ageOf(lastSeen({ r, decision: d }, now).price, now) ?? Infinity) < TITLED_AFTER))
    .sort((a, b) => Date.parse(a.d.confirmedAt) - Date.parse(b.d.confirmedAt))
    .filter(({ r }) => !seen.has(listedKey(r.url)) && !!seen.add(listedKey(r.url)))
    .map(({ search, r }) => ({ url: r.url, expect: { year: r.car.year ?? null, model: r.car.model ?? null, vin: vin(r) || null }, search: search.id, read: readsHistory(r.url) ? "history" as const : "page" as const }));
}

/** The listings that could settle a car whose only gap is its history, closest to a decision first. */
export function historyReads(items: Items, max = HISTORY_READS): RecheckItem[] {
  const lacks = (x: string) => x === "missing" || x === "unavailable";
  return boardGroups(items)
    .checking.filter((x) => x.decision.code === "history-missing" || x.decision.code === "history-unread" || x.decision.code === "history-stale")
    // Its price, fees, miles and VIN are in place: the history (and with it the title) is what's left.
    .filter((x) => x.decision.checks.every((c) => ["accidents", "title", "listed"].includes(c.id) || !lacks(c.status)) && !x.decision.price.unsettled)
    .flatMap((x) => {
      const u = [x.r.url, ...x.r.alsoOn.map((a) => a.url)].find(readsHistory);
      return u ? [{ url: u, expect: { year: x.r.car.year ?? null, model: x.r.car.model ?? null, vin: x.r.vin ?? x.r.car.vin ?? null }, search: x.search.id, read: "history" as const }] : [];
    })
    .slice(0, max);
}

/** `items`: the searches' cars reviewed WITHOUT the ledger (a car already taken off still has its other listings checked). */
export function recheckPlan(items: Items, ledger: Ledger, max = 6, now = new Date()): RecheckItem[] {
  // The picks, and the cars that lack only a deep check (this list is made without the deep answers).
  const top = bestAcross(items, 12, undefined, { ready: true });
  const noVin = askFirst(items, 24);
  const cars = [...top.map((b) => b.r), ...noVin.map((a) => a.r)];
  const vinPages = new Map(noVin.flatMap((a) => [a.r.url, ...a.r.alsoOn.map((o) => o.url)].filter((u) => !OPENED_BY_THE_RUN.test(site(u))).map((u) => [listedKey(u), a.search.id] as const)));
  const out: (RecheckItem & { last: number; n: number })[] = [];
  const keys = new Set<string>();
  for (const r of cars) {
    const year = r.car.year ?? null;
    const model = r.car.model ?? null;
    // The other sites' listings of the car: joined by VIN or by year, miles and price, so their VIN isn't assumed.
    const own = [{ url: r.url, vin: r.vin ?? r.car.vin ?? null }, ...r.alsoOn.map((a) => ({ url: a.url, vin: null }))];
    for (const l of own) {
      const k = listedKey(l.url);
      if (keys.has(k)) continue;
      keys.add(k);
      const e = ledger.get(k);
      if (e?.state === "gone" || resting(e, now) || closedSite(l.url)) continue;
      out.push({ url: l.url, expect: { year, model, vin: l.vin }, last: e ? Date.parse(e.at) : 0, n: out.length });
    }
  }
  // A pick's own listing, re-opened to see it's still there, has its history section read again on the same visit: an
  // accident reported since then takes it off in this run, not when its history goes stale a month later.
  const picks = new Map(top.flatMap((b) => [b.r.url, ...b.r.alsoOn.map((a) => a.url)].map((u) => [listedKey(u), b.search.id] as const)));
  const rest = out.sort((a, b) => a.last - b.last || a.n - b.n).map(({ url, expect }): RecheckItem => {
    const search = picks.get(listedKey(url));
    const forVin = vinPages.get(listedKey(url));
    if (search != null && readsHistory(url)) return { url, expect, search, read: "history" };
    return forVin != null ? { url, expect, search: forVin, read: "page" } : { url, expect };
  });
  // A history page tried in the last day waits (its site refused it, or it showed none), so the next car gets a turn.
  const tried = (u: string) => {
    const e = ledger.get(listedKey(u));
    return e ? e.state === "gone" || resting(e, now) || now.getTime() - Date.parse(e.at) < 86_400_000 : false;
  };
  // Their own wait is shorter: a page opened this morning is due again tonight.
  const waits = (u: string) => {
    const e = ledger.get(listedKey(u));
    return !!e && (e.state === "gone" || resting(e, now) || now.getTime() - Date.parse(e.at) < TITLED_AFTER);
  };
  // Cars whose page was never opened come first, then the ones opened longest ago: a page that shows no history would
  // otherwise come back every day and keep the same few cars at the front.
  // One that failed was never read: once its rest is over it's as new as the others, not behind all of them (2026-12-26:
  // the page with a Camry's four accidents failed once and wasn't asked for again in five runs).
  const opened = (u: string) => {
    const e = ledger.get(listedKey(u));
    return e && e.state !== "unknown" ? Date.parse(e.at) || 0 : 0;
  };
  const reads = historyReads(items, Infinity).filter((x) => !tried(x.url)).sort((a, b) => opened(a.url) - opened(b.url)).slice(0, HISTORY_READS);
  const lost = lostReads(items).filter((x) => !closedSite(x.url) && !tried(x.url)).sort((a, b) => opened(a.url) - opened(b.url)).slice(0, LOST_READS);
  const titled = titledReads(items, now).filter((x) => !closedSite(x.url) && !waits(x.url) && !picks.has(listedKey(x.url)) && ![...reads, ...lost].some((y) => listedKey(y.url) === listedKey(x.url))).slice(0, TITLED_READS);
  const asked = new Set([...titled, ...reads, ...lost].map((x) => listedKey(x.url)));
  const perSite = new Map<string, number>();
  const left = rest.filter((x) => {
    if (asked.has(listedKey(x.url))) return false;
    if (x.read !== "page") return true;
    const n = (perSite.get(site(x.url)) ?? 0) + 1;
    perSite.set(site(x.url), n);
    return n <= VIN_READS_PER_SITE;
  });
  // A few picks first, each on the page that shows its history, then the history reads, then the rest. Before the reads,
  // because one of those can meet a bot check, which closes its site for the run: a pick with a good note waiting was
  // left unread behind one, with an accident new on its page (Dec 26, the browser test). Only a few, because with many
  // picks (each on two or three sites) the reads would never get a turn, and no new car could ever become one.
  const carOf = new Map(top.flatMap((b, i) => [b.r.url, ...b.r.alsoOn.map((a) => a.url)].map((u) => [listedKey(u), i] as const)));
  const all = left.filter((x) => picks.has(listedKey(x.url)));
  const best = new Map<number, RecheckItem>();
  for (const x of all) {
    const car = carOf.get(listedKey(x.url))!;
    const had = best.get(car);
    if (!had || (x.read === "history" && had.read !== "history")) best.set(car, x);
  }
  const first = [...best.values()].sort((a, b) => all.indexOf(a) - all.indexOf(b)).slice(0, PICKS_FIRST);
  const own = all.filter((x) => !first.includes(x));
  return [...first, ...reads, ...lost, ...own, ...titled, ...left.filter((x) => !picks.has(listedKey(x.url)))].slice(0, Math.max(0, max));
}

/** The cars taken down (newest first, each once, not the ones he passed on): Best so far's "No longer listed". */
export function noLongerListed(items: Items, max = 12): { search: { id: number; name: string }; r: Reviewed }[] {
  const seen = new Set<string>();
  return items
    .flatMap(({ search, reviewed }) => reviewed.filter((r) => r.gone && r.track?.status !== "passed").map((r) => ({ search, r })))
    .sort((a, b) => Date.parse(b.r.gone!.at) - Date.parse(a.r.gone!.at))
    .filter(({ r }) => {
      const k = (r.vin ?? r.car.vin ?? listedKey(r.url)).toUpperCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
}
