/**
 * Which offer the next deep check is for (app/api/collector, op "deep"). A check is started by promise, never by
 * eligibility: waiting for a car to lack only its deep check meant a stored bargain without an accident history was never
 * looked into (Dec 23 to 26, 2026: 12 runs in a row said "no car", with free checks left). So, in order: the cars that
 * lack only the check, up to 3 a day with their title on record (./place `awaitsLook`: at a fair price too), every potential Great deal, the run's own Great and Good deals, the board's other plausible cars
 * (free checks only) with up to 2 near misses a day among them (cars only the price estimate kept out), then the ones whose last check was cut short. Each is one OFFER, not one VIN: another seller's ad of
 * a car already checked is checked too, on a link that opens. It only orders and leaves out: how many run, and whether
 * the paid price check does, stays with lib/usage. "Potential" is a place in this queue and is never shown as a deal. Pure.
 */
import { deepState } from "./deep-complete";
import { aboutCar, answersFor, listingKeys, vinOfCar } from "./deep-lookup";
import type { DeepResult } from "./deep-result";
import { decide, evidenceRev, readyForDeep, twinsByVin, type Decision } from "./eligibility";
import { listedKey, resting, type Ledger } from "./listed";
import { closedSite } from "./closed-pages";
import { LOOK_ON } from "./look-flag";
import { awaitsLook, LEAD_MILES } from "./place";
import { byCarKey, TOO_CHEAP, titleDoubt, titleOpen, type Reviewed } from "./review";
import { listingKey } from "./run-view";
import { milesBetween, type Point } from "@/lib/geo/distance";

export type DeepPlanInput = {
  /** Every car the searches hold, reviewed. */
  board: Reviewed[];
  /** The run's own candidates (lib/searches/run-view `deepCandidates`), best first. */
  run: Reviewed[];
  /** What the collector checked in the last 7 days: listing key to the price checked. */
  done: Map<string, number>;
  /** Those checks' answers (none from an older collector: then only `done` is known). */
  answers: DeepResult[];
  /** Listings asked for twice today that never gave an answer. */
  tried?: Set<string>;
  /**
   * Answers the PC can finish without a new check: it kept their report, and the facts for the AI review when that's
   * what's missing (lib/searches/deep-ai). Never paid for again.
   */
  resumable?: Set<string>;
  /** The paid price check may run now. */
  paid: boolean;
  /** The collector's ledger of listing pages, and the sites that refused its browser this run: which links can be opened. */
  ledger?: Ledger;
  walled?: Set<string>;
  /** Listings checked at any time before (the PC's work list): the others go first, so a full line can't starve anyone. */
  before?: Set<string>;
  /** Where he lives (his ZIP's middle): cars within a day's trip take every second place among the plausible ones. */
  home?: Point | null;
  now?: Date;
};

const TIER = { great: 0, good: 1, fair: 2, overpay: 3 } as const;

/** The cars that pass everything except the deep check, best priced first. The deep answer itself is left to the plan. */
export function readyCars(board: Reviewed[], now?: Date): Reviewed[] {
  const twins = twinsByVin([{ reviewed: board }]);
  return board
    .filter((r) => readyForDeep(decide(r, { now, twins: twins.get(vinOfCar(r)) })))
    .sort((a, b) => (a.tier ? TIER[a.tier] : 4) - (b.tier ? TIER[b.tier] : 4) || (b.below ?? -Infinity) - (a.below ?? -Infinity) || byCarKey(a, b));
}

/** Cars whose only gap may be NHTSA's match for the VIN: the ones worth decoding to know whether they're ready. */
export function almostReady(board: Reviewed[], now?: Date): Reviewed[] {
  const twins = twinsByVin([{ reviewed: board }]);
  return board.filter((r) => {
    const d = decide(r, { now, twins: twins.get(vinOfCar(r)) });
    return (d.code === "vin-not-matched" || d.code === "vin-no-answer") && d.checks.every((c) => c.id === "vin" || c.status === "ok" || c.status === "na");
  });
}

/**
 * How promising an offer is to look into, by the price labels as they are (no other line is drawn): "great", or
 * "plausible" for a Good price, one whose prices fall on both sides of a line, one with nothing to compare it with yet,
 * and any car lacking only its deep check. Null once something known rules it out, or it's fairly priced or dearer.
 * Under a buyer policy the price rating decides nothing: any car whose identity, year, body, gearbox and MPG are settled is
 * plausible, since the check is what reads the rest.
 */
const SPEC_GATES = ["identity", "year", "body", "transmission", "mpg"];
export function promising(r: Reviewed, d: Decision): "great" | "plausible" | null {
  if (d.outcome !== "checking" && d.outcome !== "best") return null;
  if (r.tier === "great") return "great";
  if (d.gates && SPEC_GATES.every((id) => d.gates!.find((g) => g.id === id)?.state === "pass")) return "plausible";
  // Too cheap for its miles to be rated (./review `askedByWorse`): its title has to be read either way.
  if (!r.titleRisk && titleDoubt(r)) return "plausible";
  return r.tier === "good" || !!d.price.held || d.code === "no-typical" || readyForDeep(d) || d.outcome === "best" ? "plausible" : null;
}

/** A drive there and back in a day. A car this near can win on the trip alone, so it isn't left behind a line of far ones. */
export const DAY_TRIP = 300;

/**
 * The plausible line in the order to check it. Most of a check is about the VIN, so a car's second ad (another seller, or
 * the same car on a marketplace) waits until every car had its first (`checked`: VINs whose page was read; one that failed leaves the other ad its place); and a car near home takes every second place. On
 * Dec 25, 2026 8 of 84 places went to second ads, and two of the four cars within 100 miles were 73rd and 84th.
 */
export function inLine(line: Reviewed[], opens: (r: Reviewed) => boolean, home?: Point | null, checked: Set<string> = new Set()): Reviewed[] {
  const first = new Map<string, Reviewed>();
  for (const r of line) {
    if (checked.has(vinOfCar(r))) continue;
    const have = first.get(vinOfCar(r));
    if (!have || (!opens(have) && opens(r))) first.set(vinOfCar(r), r);
  }
  const lead = line.filter((r) => first.get(vinOfCar(r)) === r);
  const isNear = (r: Reviewed) => !!home && r.car.lat != null && r.car.lng != null && milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) <= DAY_TRIP;
  const [near, far] = [lead.filter(isNear), lead.filter((r) => !isNear(r))];
  const woven = Array.from({ length: Math.max(near.length, far.length) }, (_, k) => [near[k], far[k]]).flat().filter((r) => !!r);
  return [...woven, ...line.filter((r) => first.get(vinOfCar(r)) !== r)];
}

/** Free checks a day kept for near misses, out of the day's own: the price model may have undervalued them. */
export const NEAR_MISSES_A_DAY = 2;
/**
 * Cars with their title on record checked a day before the Great deals: the rest wait behind the first plausible ones. On
 * Dec 25, 2026 8 of 903 cars had one and none was ever deep-checked, because most were fairly priced ("Have a look").
 */
export const TITLED_A_DAY = 3;
/**
 * Cars held for one open question, their title (./review `titleOpen`), checked a day behind the Great deals: the check reads
 * the seller's own page for the VIN, the title's words and a free history report. The rest wait behind the first
 * plausible ones. It never makes one a pick: only a record of the title does.
 */
export const TITLE_ASKS_A_DAY = 3;
/** Whether an offer is held for its title alone, so its research goes on. */
export const asksTitle = (r: Reviewed, d: Decision): boolean => d.code === "title-risk" && titleOpen(r);
/**
 * Lower-mileage cars checked a day ahead of the run's own finds. The line went by price alone, so one at a fair price was
 * never looked into: on Jan 1, 2027 46 cars had a VIN, 130,000 miles or less, a fair or better price and nothing against
 * them, and 5 had ever been checked. Being checked never makes one a pick.
 */
export const LEADS_A_DAY = 6;
export const leadOffer = (r: Reviewed, d: Decision): boolean =>
  d.outcome === "checking" && !!vinOfCar(r) && !r.maybeSold && !r.titleRisk && !r.stop && r.car.miles != null && r.car.miles > 0 && r.car.miles <= LEAD_MILES && (r.tier === "great" || r.tier === "good" || r.tier === "fair") && !r.flags.some((f) => f.level === "stop");
/** Fewer miles first, by 25,000s, and the better price among those alike. */
const byLead = (a: Reviewed, b: Reviewed) => Math.floor(a.car.miles! / 25_000) - Math.floor(b.car.miles! / 25_000) || (b.typical ? (b.below ?? 0) / b.typical : 0) - (a.typical ? (a.below ?? 0) / a.typical : 0) || byCarKey(a, b);
/** They go after this many plausible cars: a long line can't keep them out, and they never delay the best of it. */
const NEAR_AFTER = 5;

/**
 * A car the price alone kept out: "too cheap to trust" with nothing else against it, or a Fair price that's still under
 * typical. A free check may show what the price model couldn't. It never makes the car a pick: its decision stands
 * until the evidence changes it (Patient Buyer, 2026-12-27).
 */
export function nearMissOffer(r: Reviewed, d: Decision): boolean {
  if (!vinOfCar(r) || r.maybeSold || r.titleRisk) return false;
  const stops = r.flags.filter((f) => f.level === "stop");
  if (stops.length) return d.outcome === "excluded" && stops.every((f) => f.text.includes(TOO_CHEAP));
  return d.outcome === "checking" && r.tier === "fair" && (r.below ?? 0) > 0 && promising(r, d) === null;
}

/** A listing's site by the names the collector uses ("cargurus", "craigslist"; tools/auto_collect.py `listing_site`). */
export function siteName(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    if (host === "craigslist.org" || host.endsWith(".craigslist.org")) return "craigslist";
    const parts = host.split(".");
    return parts.length >= 2 ? parts[parts.length - 2] : host;
  } catch {
    return "";
  }
}

/** Whether a listing's page can be asked for now: not closed to automated visitors (./closed-pages), not seen gone, not resting after a failed read, its site not refusing this run. */
export function canOpen(url: string, now: Date, ledger?: Ledger, walled?: Set<string>): boolean {
  const e = ledger?.get(listedKey(url));
  return !closedSite(url) && e?.state !== "gone" && !resting(e, now) && !walled?.has(siteName(url));
}

/** The car as the listing of it whose page can be opened: its own, else the same seller's on another site, with that listing's own price. */
export function openable(r: Reviewed, now: Date, ledger?: Ledger, walled?: Set<string>): Reviewed | null {
  if (canOpen(r.url, now, ledger, walled)) return r;
  const m = (r.merged ?? []).find((x) => !x.maybeSold && canOpen(x.url, now, ledger, walled));
  return m ? { ...m, alsoOn: [{ source: r.source, url: r.url, price: r.price }, ...r.alsoOn.filter((a) => a.url !== m.url)] } : null;
}

/**
 * One turn for the deep check. `free`: without the paid price check. That one runs last, when everything else a pick needs is
 * known (`ready`), together with a new AI review and report: so they all rest on the same evidence, and one offer isn't paid
 * for twice (independent review, 2026-12-26). `rev`: that evidence (`evidenceRev`). `extra`: past the day's 20 it waits.
 */
/**
 * A price that can't be what the car costs: under about a third of its typical one, or, with none, under $2,500 for a car of
 * the last ten years ($1,000 for any). Nearly always a down payment or bait. Its place in line is behind every car with a
 * believable price; it's never left out (on 2027-01-02 a $500 2024 Civic and an $800 2018 Fusion took two of the day's checks).
 */
export const stubPrice = (r: Reviewed, now: Date): boolean =>
  !!r.notPrice || (r.typical != null ? r.price < 0.35 * r.typical : r.price < (r.car.year != null && r.car.year >= now.getFullYear() - 10 ? 2_500 : 1_000));

export type Turn = { r: Reviewed; why: "ready" | "titled" | "great" | "title" | "miles" | "run" | "near" | "plausible" | "again"; free: boolean; rev: string; extra: boolean };

/** Whether another car still listed at this very address has the deep check kept for it (one is kept per address). */
export function sharedWith(r: Reviewed, board: Reviewed[], answers: DeepResult[]): boolean {
  const key = listingKey(r.url);
  return answers.some((d) => d.key === key && !aboutCar(d, r) && board.some((x) => x !== r && !x.maybeSold && listingKey(x.url) === key && aboutCar(d, x)));
}

/** The offers to deep-check now, in order, each once. */
export function deepTurns(i: DeepPlanInput): Turn[] {
  const now = i.now ?? new Date();
  const answersOf = answersFor(i.answers);
  const today = now.toISOString().slice(0, 10);
  const twins = twinsByVin([{ reviewed: i.board }]);
  const decided = i.board.map((r) => ({ r, d: decide(r, { now, twins: twins.get(vinOfCar(r)) }) }));
  const revs = new Map(decided.map(({ r, d }) => [r, evidenceRev(r, d)]));
  const revOf = (r: Reviewed) => revs.get(r) ?? evidenceRev(r, decide(r, { now, twins: twins.get(vinOfCar(r)) }));
  const state = (d: DeepResult, r: Reviewed) => deepState(d, r.price, now, r.car.miles, revOf(r)).state;
  const settled = (d: DeepResult, r: Reviewed) => ["complete", "against", "open"].includes(state(d, r));
  /** The checks that say something about this offer: its own listing's, and the same seller's elsewhere once its page was read. */
  const checksOf = (r: Reviewed) => answersOf(r).filter((d) => d.key === listingKey(r.url) || d.done?.pageRead === true || settled(d, r));
  const tried = (r: Reviewed) => listingKeys(r).some((k) => i.tried?.has(k));
  const stubs = new Set(i.board.filter((r) => stubPrice(r, now)));
  const wanted = (r: Reviewed, ready: boolean, stub = false): boolean => {
    if (tried(r) || stubs.has(r) !== stub) return false;
    const mine = checksOf(r);
    // Two cars at one address: the one checked there keeps its answer while it's listed, or they'd take turns for ever.
    if (!mine.length && sharedWith(r, i.board, i.answers)) return false;
    // A price kept without its answer (an older collector sends only that) counts; one whose answer is about another car
    // (the address was reused) doesn't.
    const known = new Set(i.answers.map((d) => d.key));
    const prices = [...listingKeys(r).filter((k) => !known.has(k)).flatMap((k) => i.done.get(k) ?? []), ...mine.map((d) => d.price)];
    if (!prices.length) return true;
    const last = mine[0];
    // Nothing of it opens now: another check couldn't read its page either, and a pick needs that.
    if (last && ready && !openable(r, now, i.ledger, i.walled)) return false;
    // Price dropped since. Not for a free check when the last one is complete: it still counts at a lower price, and an
    // unpriced answer would take its place.
    if (r.price < Math.min(...prices)) return i.paid || !last || state(last, r) !== "complete";
    // Ready, but its price check hadn't run: at once when it was left out on purpose, else once a (UTC) day, the same day
    // the free quota is counted by.
    if (!ready || !i.paid || !last || state(last, r) === "against") return false;
    if (!last.priced) return last.priceTried === false || last.at.slice(0, 10) < today;
    // Its fees, history or title became known or changed since: a new check on what's known now, once a day at most.
    return !!last.rev && last.rev !== revOf(r) && last.at.slice(0, 10) < today;
  };
  // Another part failed (a photo read, the page, NHTSA) or its price went up: again once a (UTC) day, after every other
  // car, so one failed read doesn't hold a car back for a week and never costs a new car its turn.
  const again = (r: Reviewed, ready: boolean): boolean => {
    if (tried(r)) return false;
    const last = checksOf(r)[0];
    if (!last || last.at.slice(0, 10) >= today) return false;
    const s = deepState(last, r.price, now, r.car.miles, revOf(r));
    if (s.state === "partial" && s.free && i.resumable?.has(last.key)) return false;
    if (s.state === "outdated") return i.paid || !ready;
    if (s.state !== "partial") return false;
    // Its page is needed for a pick: no paid check while nothing of the car opens. Not ready: only its page is worth
    // asking for again (what's missing is on it).
    if (last.done?.pageRead === false && !openable(r, now, i.ledger, i.walled)) return false;
    return ready ? i.paid : last.done?.pageRead === false;
  };
  const best = (a: Reviewed, b: Reviewed) => (b.below ?? -Infinity) - (a.below ?? -Infinity) || byCarKey(a, b);
  const ready = readyCars(i.board, now);
  const isReady = new Set(ready);
  const rest = decided.flatMap(({ r, d }) => (isReady.has(r) ? [] : [{ r, grade: promising(r, d) }]));
  const seenBefore = (r: Reviewed) => Number(listingKeys(r).some((k) => i.before?.has(k)));
  const fresh = (a: Reviewed, b: Reviewed) => seenBefore(a) - seenBefore(b) || best(a, b);
  const great = rest.filter((x) => x.grade === "great").map((x) => x.r).sort(fresh);
  // Without a VIN little can be looked up: its page is read for one first (lib/searches/listed-plan), then it's in line.
  const plausible = rest.filter((x) => x.grade === "plausible" && vinOfCar(x.r)).map((x) => x.r).sort(fresh);
  const isGreat = new Set(great);
  const line = inLine(plausible.filter((r) => wanted(r, false)), (r) => !!openable(r, now, i.ledger, i.walled), i.home, new Set(i.answers.flatMap((d) => (d.vin && d.done?.pageRead === true ? [d.vin.toUpperCase()] : []))));
  const near = decided.filter(({ r, d }) => !isReady.has(r) && nearMissOffer(r, d)).map((x) => x.r);
  const nearLeft = NEAR_MISSES_A_DAY - near.filter((r) => checksOf(r).some((d) => d.at.slice(0, 10) === today)).length;
  const titled = !LOOK_ON ? [] : decided.filter(({ r, d }) => !isReady.has(r) && !!vinOfCar(r) && awaitsLook(r, d, now)).map((x) => x.r).sort((a, b) => (a.tier ? TIER[a.tier] : 4) - (b.tier ? TIER[b.tier] : 4) || fresh(a, b));
  const titledLeft = Math.max(0, TITLED_A_DAY - titled.filter((r) => checksOf(r).some((d) => d.at.slice(0, 10) === today)).length);
  // One that asks too much is checked behind the first plausible ones: it can only become one to wait for.
  const titledLine = titled.filter((r) => !!openable(r, now, i.ledger, i.walled) && wanted(r, false));
  const titledFirst = titledLine.filter((r) => r.tier !== "overpay").slice(0, titledLeft);
  const asking = decided.filter(({ r, d }) => asksTitle(r, d) && !!vinOfCar(r)).map((x) => x.r).sort(fresh);
  // Counted by the lane they ran in: a car its check settled has left `asking`, and still used one of the day's places.
  const askingLeft = Math.max(0, TITLE_ASKS_A_DAY - new Set(i.answers.filter((d) => d.lane === "title" && d.at.slice(0, 10) === today).map((d) => d.key)).size);
  // One place a VIN: two sellers' ads of it ask the same question about the same title.
  const asked = new Set<string>();
  const askingLine = asking.filter((r) => !!openable(r, now, i.ledger, i.walled) && wanted(r, false)).filter((r) => !asked.has(vinOfCar(r)) && !!asked.add(vinOfCar(r)));
  const leads = decided.filter(({ r, d }) => !isReady.has(r) && leadOffer(r, d)).map((x) => x.r);
  // One place a VIN here too. Counted by the lane they ran in, like the title's: what a check settled still used a place.
  const leadVins = new Set<string>();
  const leadLine = leads.filter((r) => !!openable(r, now, i.ledger, i.walled) && wanted(r, false)).sort((a, b) => seenBefore(a) - seenBefore(b) || byLead(a, b)).filter((r) => !leadVins.has(vinOfCar(r)) && !!leadVins.add(vinOfCar(r)));
  const leadsToday = leads.filter((r) => checksOf(r).some((d) => d.at.slice(0, 10) === today));
  const stillLeads = new Set(leadsToday.flatMap(listingKeys));
  const settledToday = new Set(i.answers.filter((d) => d.lane === "miles" && d.at.slice(0, 10) === today && !stillLeads.has(d.key)).map((d) => d.key));
  const leadsLeft = Math.max(0, LEADS_A_DAY - new Set(leadsToday.map(vinOfCar)).size - settledToday.size);
  const openVins = new Set(i.board.filter((r) => vinOfCar(r) && !r.maybeSold && openable(r, now, i.ledger, i.walled)).map(vinOfCar));
  const seen = new Set<string>();
  /** The offer on a link that opens. With none, a Great deal is still checked without its page, unless another ad of the VIN can be read. */
  const turn = (why: Turn["why"], free: boolean) => (r: Reviewed): Turn[] => {
    const at = openable(r, now, i.ledger, i.walled);
    if (!at && (why === "plausible" || openVins.has(vinOfCar(r)))) return [];
    const x = at ?? r;
    const keys = listingKeys(x);
    if (keys.some((k) => seen.has(k))) return [];
    keys.forEach((k) => seen.add(k));
    return [{ r: x, why, free: free || !at, rev: revOf(r), extra: free && !isGreat.has(r) && why !== "run" }];
  };
  return [
    ...ready.filter((r) => wanted(r, true)).flatMap(turn("ready", false)),
    // One priced like a bargain keeps its name: a run's first look checks those only.
    ...titledFirst.flatMap((r) => turn(isGreat.has(r) ? "great" : "titled", true)(r)),
    ...great.filter((r) => wanted(r, false)).flatMap(turn("great", true)),
    ...askingLine.slice(0, askingLeft).flatMap(turn("title", true)),
    ...leadLine.slice(0, leadsLeft).flatMap(turn("miles", true)),
    ...i.run.filter((r) => wanted(r, false)).flatMap(turn("run", true)),
    ...line.slice(0, NEAR_AFTER).flatMap(turn("plausible", true)),
    ...titledLine.filter((r) => !titledFirst.includes(r)).flatMap(turn("titled", true)),
    ...askingLine.slice(askingLeft).flatMap(turn("title", true)),
    ...leadLine.slice(leadsLeft).flatMap(turn("miles", true)),
    ...near.filter((r) => openable(r, now, i.ledger, i.walled) && wanted(r, false)).sort(fresh).slice(0, Math.max(0, nearLeft)).flatMap(turn("near", true)),
    ...line.slice(NEAR_AFTER).flatMap(turn("plausible", true)),
    ...[...titled, ...great, ...asking, ...leads, ...plausible].filter((r) => stubs.has(r) && openable(r, now, i.ledger, i.walled) && wanted(r, false, true)).flatMap(turn("plausible", true)),
    ...ready.filter((r) => again(r, true)).flatMap(turn("again", false)),
    ...[...titled, ...great, ...asking, ...plausible].filter((r) => again(r, false)).flatMap(turn("again", true)),
  ];
}

/** The cars to deep-check now, in order, each once. */
export const deepPlan = (i: DeepPlanInput): Reviewed[] => deepTurns(i).map((t) => t.r);
