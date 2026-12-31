/**
 * What a collector run found, sorted for Amogh (2026-12-10: the raw "Listings that fit" list, Facebook prices like
 * "$1,000" as names, the same car three times, no VIN or accident check, was "not even 1% useful"). Every listing the
 * run matched goes through the same checks as its search's page (`reviewFound`, with NHTSA's VIN decode), each car
 * once (by VIN, else by listing), and only a car that passes his standing rules is "worth a look":
 * - a real VIN in the listing (17 characters, check digit right) that NHTSA decodes to the car in the ad;
 * - no accident mentioned anywhere (the ad, a feed, his own check) and no sign of odometer or ownership fraud;
 * - a believable price (not "too cheap to trust": bait or a down payment shown as the price) and no serious warning;
 * - inside the search, not priced like a rebuilt or salvage car, not an overpay, not gone from the latest searches;
 * - a clean title on record (his check, Carfax, or stated in the ad). A car that passes everything else but doesn't
 *   state its title is listed apart: "ask for the title first".
 * "No accident mentioned" is never "no accidents": the page says so. Everything else is left out with its reason, so
 * nothing is hidden. Pure.
 */

import { decideFor } from "@/lib/profile/decide";
import type { BuyerPolicy } from "@/lib/profile/policy";
import { readyForDeep, type ReasonCode, twinsByVin } from "./eligibility";
import type { DeepOf } from "./deep-lookup";
import { carName } from "@/lib/deal/market";
import { isVinFormat, normalizeVin, vinCheckDigit } from "@/lib/vin";
import { MISS_TEXT } from "./match";
import type { CollectorRun, RunFit } from "./collector-run";
import { byCarKey, cleanTitleFrom, fraudDoubt, isPassed, newAccountDoubt, noAccidentSeen, onlyVinMissing, sameSeller, titleDoubt, VIN_MATCH_TEXT, BRANDED_COPY_FLAG, type Reviewed } from "./review";
import { goneText } from "./listed";

export type RunCar = { fit: RunFit; r: Reviewed | null };
export type LeftReason = "passed" | "cheap" | "accident" | "warning" | "title-risk" | "no-vin" | "bad-vin" | "vin-unconfirmed" | "outside" | "overpay" | "sold" | "unchecked";
export type RunView = {
  /** Worth a look, best first (deal tier, then out-the-door cost): every check passed, clean title on record. */
  worth: RunCar[];
  /** Every check passed except the title: the ad doesn't state it and nothing on record does. */
  askTitle: RunCar[];
  /** Left out, by reason (in this order), each car with what it was left out for. */
  left: { reason: LeftReason; cars: (RunCar & { why: string })[] }[];
  /** How many listings in the run's list were the same car again (one car on several search pages or sites). */
  repeats: number;
  /**
   * Closest calls: left out only for a missing VIN (a believable price, no accident or warning, inside the search, not
   * an overpay, still listed). The VIN from the seller is all that stands between them and the checks.
   */
  closest: RunCar[];
  /** Every listing of each VIN his searches hold, also the ones not in this run's list: a note counts their bad news too. */
  twins: Map<string, Reviewed[]>;
  /**
   * The cars in `worth` and `askTitle` the board wouldn't recommend (lib/searches/eligibility), by listing, with why:
   * passing the free checks isn't a recommendation. The card names them apart, with no deal tag (the end-to-end run of
   * Dec 24: 45 "Good deal" cards under a board that recommended one, 44 with no accident history read).
   */
  held: Map<string, string>;
};

/** The cars the run card may call worth a look: the board recommends them too. */
export const backed = (view: Pick<RunView, "worth" | "held">): RunCar[] => view.worth.filter((c) => !view.held.has(c.r!.url));

/** The run as a funnel: each stage keeps the cars that passed every check up to it, in the order they're checked. */
export function runFunnel(view: RunView, read: number): { label: string; n: number }[] {
  const out = (reasons: LeftReason[]) => view.left.filter((g) => reasons.includes(g.reason)).reduce((n, g) => n + g.cars.length, 0);
  const cars = view.worth.length + view.askTitle.length + out(ORDER) - out(["passed"]);
  const steps: [string, LeftReason[]][] = [
    ["Believable price", ["cheap"]],
    ["No accident or serious warning", ["accident", "warning", "title-risk"]],
    ["VIN confirmed by NHTSA", ["bad-vin", "no-vin", "vin-unconfirmed"]],
    ["Inside your search, not overpriced", ["outside", "overpay", "sold", "unchecked"]],
  ];
  const rows = [{ label: "Listings read", n: read }, { label: "Cars that matched your filters", n: cars }];
  let n = cars;
  for (const [label, reasons] of steps) rows.push({ label, n: (n -= out(reasons)) });
  rows.push({ label: "Clean title (on record, or stated in the ad)", n: view.worth.length });
  rows.push({ label: "No accidents reported by a current history source, a complete deep check, and nothing else missing", n: backed(view).length });
  return rows;
}

export const LEFT_TEXT: Record<LeftReason, string> = {
  passed: "You marked it not interested",
  cheap: "Price too low to be real (bait, a down payment shown as the price, or a scam)",
  accident: "An accident, or a sign of odometer or ownership fraud",
  warning: "A serious warning",
  "title-risk": "Priced like a rebuilt or salvage car, and no clean title on record",
  "no-vin": "No VIN in the listing",
  "bad-vin": "The VIN isn't real or belongs to another car",
  "vin-unconfirmed": "VIN not confirmed yet (NHTSA didn't answer in time; checked again on the next visit)",
  outside: "Just outside your search",
  overpay: "Priced above most similar cars (overpay)",
  sold: "Taken down (its listing's own page said so), or not seen in the latest searches (may have sold)",
  unchecked: "Not checked: not among your search's saved cars (removed since, or not kept)",
};
const ORDER: LeftReason[] = ["passed", "cheap", "accident", "warning", "title-risk", "bad-vin", "no-vin", "vin-unconfirmed", "outside", "overpay", "sold", "unchecked"];
const TIER_RANK = { great: 0, good: 1, fair: 2, overpay: 3 } as const;

/** One key per listing: the address without its query, fragment, "www." or trailing slash (a Facebook item by its number). */
export function listingKey(url: string): string {
  const before = keys.get(url);
  if (before !== undefined) return before;
  // Every list a key goes through keeps 300 characters of it (the PC's work list, the deep checks' answers).
  const key = keyOf(url).slice(0, 300);
  if (keys.size >= 10_000) keys.clear();
  keys.set(url, key);
  return key;
}
/** Keys already worked out: a full board asks for the same few thousand addresses many times over. */
const keys = new Map<string, string>();
function keyOf(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    const fb = host === "facebook.com" || host.endsWith(".facebook.com") ? u.pathname.match(/\/marketplace\/item\/(\d+)/) : null;
    return fb ? `facebook:${fb[1]}` : `${host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url;
  }
}

/** A car's report on its own page (app/reports/car): by VIN, else by its listing. */
export const reportHref = (r: Pick<Reviewed, "url" | "vin" | "car">) => {
  const v = r.vin ?? r.car.vin;
  return v ? `/reports/car?vin=${encodeURIComponent(v)}` : `/reports/car?u=${encodeURIComponent(r.url)}`;
};

/** The listing's VIN, upper-cased, when it has one. */
const vinOf = (r: Reviewed) => {
  const v = r.vin ?? r.car.vin;
  return v ? normalizeVin(v) : null;
};

/** Why a checked car is left out, or null when it passes (the title is judged apart). */
export function leftFor(r: Reviewed): { reason: LeftReason; why: string } | null {
  if (isPassed(r)) return { reason: "passed", why: LEFT_TEXT.passed };
  // Taken down (its listing's own page said so): left out whatever else it has, with when and what showed it.
  if (r.gone) return { reason: "sold", why: goneText(r.gone) };
  const stop = r.flags.find((f) => f.level === "stop");
  if (stop && /too cheap to trust/i.test(stop.text)) return { reason: "cheap", why: stop.text };
  const accident = r.flags.find((f) => f.level !== "good" && /accident|record of damage|odometer|A dealer lists (?:this same VIN|what looks like)/i.test(f.text));
  if (!noAccidentSeen(r) || fraudDoubt(r)) return { reason: "accident", why: accident?.text ?? "The listing or a feed reports an accident" };
  if (stop && /VIN/.test(stop.text)) return { reason: "bad-vin", why: stop.text };
  if (stop) return { reason: "warning", why: stop.text };
  if (r.titleRisk) return { reason: "title-risk", why: titleDoubt(r) === BRANDED_COPY_FLAG ? BRANDED_COPY_FLAG : LEFT_TEXT["title-risk"] };
  const vin = vinOf(r);
  if (!vin) return { reason: "no-vin", why: "No VIN in the listing: ask the seller for it, then check it here" };
  if (!isVinFormat(vin) || vinCheckDigit(vin) !== vin[8]) return { reason: "bad-vin", why: `The VIN ${vin} fails its check digit: it's mistyped or made up` };
  if (!r.flags.some((f) => f.text === VIN_MATCH_TEXT)) return { reason: "vin-unconfirmed", why: LEFT_TEXT["vin-unconfirmed"] };
  if (r.car.miss) return { reason: "outside", why: `Just outside your search: ${MISS_TEXT[r.car.miss]}` };
  // Under the buyer policy its value gate judges the price (lib/profile/gates).
  if (r.tier === "overpay" && !r.buyer) return { reason: "overpay", why: LEFT_TEXT.overpay };
  if (r.maybeSold) return { reason: "sold", why: LEFT_TEXT.sold };
  return null;
}

/**
 * The run's listings, each with its checked car (by listing address), each car once, sorted as above. `serious`: what
 * VinVerdict's full check (lib/searches/pick-check) found serious in a pick's listing, by its address: such a car is
 * left out with a serious warning. `deepOf`: the deep checks' answers (lib/searches/deep-lookup): without them every car is
 * held, since a recommendation needs a complete one.
 */
export function runView(fits: RunFit[], reviewed: Reviewed[], serious?: Map<string, string[]>, deepOf?: DeepOf, policy: BuyerPolicy | null = null): RunView {
  const byKey = new Map<string, Reviewed>();
  // One listing in two overlapping searches has a row in each: the one that fits a search wins over one just outside a
  // narrower search (overnight brief A1: a $14,800 car fitting the $15,000 search showed as "just outside" the $14,000
  // one's limits, whichever search was read last).
  const put = (k: string, r: Reviewed, over: boolean) => {
    const had = byKey.get(k);
    if (!had || (over && !(r.car.miss && !had.car.miss))) byKey.set(k, r);
  };
  for (const r of reviewed) {
    put(listingKey(r.url), r, true);
    // The same car on other sites is one row on the search page: its other links find it too.
    for (const a of r.alsoOn) put(listingKey(a.url), r, false);
  }
  const seen = new Set<string>();
  const byVin = new Map<string, Reviewed[]>();
  let repeats = 0;
  const worth: RunCar[] = [];
  const decided = new Map<string, ReturnType<typeof decideFor>>();
  const twins = twinsByVin([{ reviewed }]);
  const askTitle: RunCar[] = [];
  const left = new Map<LeftReason, (RunCar & { why: string })[]>();
  const add = (reason: LeftReason, c: RunCar & { why: string }) => left.set(reason, [...(left.get(reason) ?? []), c]);
  // A car he said Not interested to anywhere is shown as that listing (so its Undo reaches the row passed).
  const passedRow = new Map(reviewed.filter((r) => r.track?.status === "passed" && vinOf(r)).map((r) => [vinOf(r)!, r]));
  // A dealer's fee can take a car past one search's limit and not another's: judged under the one it fits (2026-12-26),
  // whichever of its listings the run read first.
  const overLimit = (r: Reviewed) => decideFor(policy, r, { twins: twins.get(vinOf(r) ?? "") }).code === "charges-over-limit";
  const fitting = (r: Reviewed) => {
    const others = (twins.get(vinOf(r)!) ?? []).filter((x) => x.searchId !== r.searchId && !x.car.miss && sameSeller(x, r));
    return others.length && overLimit(r) ? others.find((x) => !overLimit(x)) ?? r : r;
  };
  for (const fit of fits) {
    const own = byKey.get(listingKey(fit.url)) ?? null;
    const r = own && own.track?.status !== "passed" && vinOf(own) ? passedRow.get(vinOf(own)!) ?? fitting(own) : own;
    // One row per car: the same listing on several search pages, the same car on two sites, the same VIN anywhere.
    // Another seller's listing of the same VIN is its own offer (review `sameSeller`): its own row, so a suspect copy
    // never hides the real one, whichever the run read first.
    const vin = r ? vinOf(r) : null;
    const offers = vin ? (byVin.get(vin) ?? []) : [];
    const k = vin ? `vin:${vin}:${offers.findIndex((o) => sameSeller(o, r!))}` : r ? `car:${r.searchId}:${r.id}` : listingKey(fit.url);
    if (seen.has(k)) {
      repeats++;
      continue;
    }
    if (vin) {
      byVin.set(vin, [...offers, r!]);
      seen.add(`vin:${vin}:${offers.length}`);
    } else seen.add(k);
    if (!r) {
      add("unchecked", { fit, r, why: LEFT_TEXT.unchecked });
      continue;
    }
    const found = serious?.get(r.url) ?? [];
    const out = found.length ? { reason: "warning" as const, why: `VinVerdict's check of the listing: ${found.join("; ")}` } : leftFor(r);
    if (out) add(out.reason, { fit, r, why: out.why });
    else {
      const d = decideFor(policy, r, { twins: twins.get(vinOf(r) ?? ""), deep: deepOf?.(r) });
      decided.set(r.url, d);
      // A pick's clean title can be on record where the ad's words don't say it (the listing's own history section).
      (cleanTitleFrom(r) || d.outcome === "best" ? worth : askTitle).push({ fit, r });
    }
  }
  const best = (a: RunCar, b: RunCar) => (a.r!.tier ? TIER_RANK[a.r!.tier] : 4) - (b.r!.tier ? TIER_RANK[b.r!.tier] : 4) || a.r!.cost - b.r!.cost || byCarKey(a.r!, b.r!);
  worth.sort(best);
  askTitle.sort(best);
  const closest = (left.get("no-vin") ?? []).filter((c) => !c.r!.car.miss && c.r!.tier !== "overpay" && !c.r!.maybeSold && onlyVinMissing(c.r!));
  const held = new Map([...worth, ...askTitle].flatMap(({ r }) => {
    const d = decided.get(r!.url)!;
    return d.outcome === "best" ? [] : [[r!.url, d.reason] as const];
  }));
  return { twins, held, worth, askTitle, left: ORDER.filter((x) => left.has(x)).map((reason) => ({ reason, cars: left.get(reason)! })), repeats, closest };
}

/**
 * The cars a run's deep check may spend the day's paid check on, best first: worth a look and a Great or Good deal for
 * their generation. A few paid checks fit in a day (2 kept a day ahead of the dealer searches, lib/usage
 * `DEEP_KEPT_PER_DAY`), and Amogh's goal is a top deal (Dec 11: the day's only check went
 * to a 2013 at $14,111 the price check called "Priced high"). A fair-priced or unpriced car waits for a check by hand, so a
 * good deal found later that day isn't kept waiting a day for its answer.
 */
export const deepCandidates = (view: RunView): RunCar[] => view.worth.filter((c) => c.r!.tier === "great" || c.r!.tier === "good");

/** Each car's one outcome on the run card (overnight brief AS-04): the four never overlap. */
const NEEDS_EVIDENCE: LeftReason[] = ["no-vin", "vin-unconfirmed", "title-risk", "unchecked"];
export type RunCounts = {
  /** Search pages the run read, and how many of them couldn't be read at all (an error and nothing read). */
  pages: number;
  failed: number;
  /** Listing cards read on those pages (the pages' own counts). */
  cards: number;
  /** Listings that fit (each address once), and the different cars they are (one car can be several listings). */
  offers: number;
  cars: number;
  /** Listings that were a car already counted (the same car on another page, site or search). */
  repeats: number;
  /** Per car, one each: fits (his search, and the free checks), needs evidence (a VIN, the title, NHTSA's answer), outside his limits or a serious finding, passed by him. */
  fit: number;
  /** Of `fit`, the ones the board recommends too (`backed`): fitting isn't a recommendation. */
  recommended: number;
  evidence: number;
  out: number;
  passed: number;
};

export function runCounts(run: Pick<CollectorRun, "pages" | "fits">, view: RunView): RunCounts {
  const n = (reasons: LeftReason[]) => view.left.filter((g) => reasons.includes(g.reason)).reduce((k, g) => k + g.cars.length, 0);
  const all = view.left.reduce((k, g) => k + g.cars.length, 0);
  const evidence = view.askTitle.length + n(NEEDS_EVIDENCE);
  const passed = n(["passed"]);
  return {
    pages: run.pages.length,
    failed: run.pages.filter((p) => !!p.error && p.read === 0).length,
    cards: run.pages.reduce((k, p) => k + p.read, 0),
    offers: new Set(run.fits.map((f) => listingKey(f.url))).size,
    cars: view.worth.length + view.askTitle.length + all,
    repeats: view.repeats,
    fit: view.worth.length,
    recommended: backed(view).length,
    evidence,
    out: all - n(NEEDS_EVIDENCE) - passed,
    passed,
  };
}

/**
 * The run in one sentence, from what it actually read: "Search incomplete" when no page could be read (a failed read
 * is never an empty market), nothing invented when nothing was read, else the cars checked, how many fit, and the pages
 * that couldn't be read.
 */
export function runSentence(c: RunCounts): string {
  const s = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  if (c.pages > 0 && c.failed === c.pages) return `Search incomplete: none of the ${s(c.pages, "page")} could be read, so this run says nothing about what's for sale.`;
  if (c.cars === 0 && c.cards === 0) return "Nothing was read in this run.";
  const lost = c.failed ? ` ${s(c.failed, "page")} of ${c.pages} couldn't be read.` : "";
  return `${s(c.cars, "different car")} checked. ${c.fit.toLocaleString("en-US")} fit.${lost}`;
}

/** Why a car the run card would now leave out can't be sent as good news: what changed since its note was queued. */
export const WITHDRAW: LeftReason[] = ["passed", "cheap", "accident", "warning", "title-risk", "bad-vin", "outside", "overpay", "sold"];

/**
 * The queued notes whose car is no longer worth a look, by listing address, with why: a note waits for 7 AM or the
 * 12 PM digest, and by then a record may say rebuilt, he may have passed, the price may have gone past his limit
 * (overnight brief AS-08: "a queued bargain that is now rebuilt must never send"). Each address is judged on today's
 * rows exactly as the run card would; a car that can't be judged (not found, VIN not confirmed yet) isn't withdrawn.
 * `noted`: the price each note told him (lib/push/policy `notedPrices`): a listing now asking $100 or more above it is
 * withdrawn too (R13: still inside his limits, but the note's price is no longer true).
 */
export function withdrawn(urls: string[], reviewed: Reviewed[], noted?: Map<string, number>): Map<string, string> {
  const out = new Map<string, string>();
  const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
  for (const url of urls) {
    const view = runView([{ url, label: "", where: "", search: "" }], reviewed);
    const left = view.left.find((g) => WITHDRAW.includes(g.reason));
    if (left) {
      out.set(url, left.cars[0].why);
      continue;
    }
    const was = noted?.get(url);
    // This listing's own row (not another site's copy of the car, which has its own price).
    const r = [...view.worth, ...view.askTitle, ...view.left.flatMap((g) => g.cars)].map((c) => c.r).find((x) => !!x && listingKey(x.url) === listingKey(url));
    if (was != null && r && r.price - was >= 100) out.set(url, `The price went up since this note: ${usd(was)} then, ${usd(r.price)} now`);
  }
  return out;
}

/**
 * The addresses whose car the board wouldn't recommend now, with why (lib/searches/eligibility): for the queued notes
 * that recommend one (lib/push/policy `recommends`). A car his searches no longer hold isn't recommended either: his
 * limits changed, or its search was paused. Only for rows that were all read (a failed read is no answer).
 * `carriesReport`: the note itself carries the car's deep-check report, so that report's place on the Deep checks page
 * isn't asked for; everything else is.
 */
export const notBacked = (urls: string[], reviewed: Reviewed[], deepOf?: DeepOf, carriesReport = false, policy: BuyerPolicy | null = null): Map<string, string> =>
  new Map([...backing(urls, reviewed, deepOf, carriesReport, policy)].map(([url, x]) => [url, x.why]));

/** Not a pick now for something that settles by itself (NHTSA or the AI answering, a run reading the listing again): the note waits instead of closing. */
const SETTLES: ReasonCode[] = ["vin-no-answer", "listing-unchecked", "offer-stale", "ai-pending", "report-pending", "records-unread"];

/** `notBacked` with whether the note may wait. `deepOf` left out (the deep checks or his rules couldn't be read): a car that lacks only that waits too. */
export function backing(urls: string[], reviewed: Reviewed[], deepOf?: DeepOf, carriesReport = false, policy: BuyerPolicy | null = null): Map<string, { why: string; wait: boolean }> {
  const out = new Map<string, { why: string; wait: boolean }>();
  const twins = twinsByVin([{ reviewed }]);
  for (const url of urls) {
    const key = listingKey(url);
    const rows = reviewed.filter((r) => [r.url, ...r.alsoOn.map((a) => a.url)].some((u) => listingKey(u) === key));
    if (!rows.length) {
      out.set(url, { why: "No longer among the cars that fit your searches", wait: false });
      continue;
    }
    // The same car can sit in two searches: one that backs it is enough.
    const all = rows.map((r) => decideFor(policy, r, { twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()), deep: deepOf?.(r) }));
    if (!all.some((d) => d.outcome === "best" || (carriesReport && d.code === "report-pending"))) out.set(url, { why: `Not recommended now: ${all[0].reason}`, wait: all.some((d) => SETTLES.includes(d.code) || (!deepOf && readyForDeep(d))) });
  }
  return out;
}

/** A listing in words: the checked car ("2021 Toyota Camry Hybrid LE, $14,500, 61,000 mi, Miami, FL"), else the run's label. */
export function runCarText(c: RunCar): string {
  const r = c.r;
  if (!r) return c.fit.label;
  const place = [r.car.city, r.car.state].filter(Boolean).join(", ");
  return [carName(r.car) || c.fit.label, `$${r.price.toLocaleString("en-US")}`, r.car.miles != null ? `${r.car.miles.toLocaleString("en-US")} mi` : "miles not shown", place || null].filter(Boolean).join(", ");
}

/**
 * The phone note for a run: only the cars worth a look that were first found since the run started (a car seen on an
 * earlier run was already reported), up to three named. Null when there are none: no note for listings that merely
 * matched the filters.
 */
export function worthSummary(view: RunView, since: string): string | null {
  const t = Date.parse(since);
  const fresh = backed(view).filter((c) => Number.isFinite(t) && Date.parse(c.r!.firstSeen) >= t && !newAccountDoubt(c.r!));
  if (!fresh.length) return null;
  const named = fresh.slice(0, 3).map(runCarText).join("; ");
  return `${fresh.length} new car${fresh.length === 1 ? "" : "s"} worth a look: ${named}${fresh.length > 3 ? `; and ${fresh.length - 3} more` : ""}`;
}
