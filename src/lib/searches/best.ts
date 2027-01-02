/**
 * "Best for you right now": the strongest cars across all of the owner's searches together (Amogh shops a Camry Hybrid
 * and an Accord Hybrid at once: he shouldn't have to compare two lists). Pure.
 *
 * Only cars whose shared decision is "best" (lib/searches/eligibility, Best so far fix 2026-12-24): still listed,
 * inside his search and rules, a VIN NHTSA matched, a clean title on record and "no accidents" from an independent,
 * named, current source, priced Fair or better with the fees known, nothing unresolved, and a complete deep check at this
 * price (the owner, 2026-12-25: lib/searches/deep-complete). An unknown accident history is
 * unknown, never "none seen" (a 2014 Camry Hybrid with 4 accidents reported led the board on Dec 24 for that reason).
 * The rest is grouped apart (`boardGroups`): needs review, most promising to investigate, excluded.
 * A car the deep check answered for: a Skip is excluded (`ruledOut` lists it), Strong and Closer look rise.
 */
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { byCarKey, freeChecks, fraudDoubt, isPassed, noAccidentSeen, onlyVinMissing, titleOpen, type Reviewed } from "./review";
import { decide, freeReport, readyForDeep, twinsByVin, type Decision, type DecideContext, type Outcome } from "./eligibility";
import type { DeepOf } from "./deep-lookup";
import type { DeepShown } from "./deep-result";
import { listingKey } from "./run-view";
import { inPolicyOrder } from "@/lib/profile/pick-order";

export type BestCar = { search: { id: number; name: string }; r: Reviewed; verified: boolean; done: string[]; left: string[]; decision: Decision; deep?: DeepShown };
export type { DeepOf };

const heavy = (r: Reviewed) => r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR;

/** Candidates the deep check said to skip (an accident on record, priced high...): never on the board, listed apart. */
export function ruledOut(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], deepOf: DeepOf): { search: { id: number; name: string }; r: Reviewed; deep: DeepShown }[] {
  const seen = new Set<string>();
  return items.flatMap(({ search, reviewed }) =>
    reviewed.flatMap((r) => {
      const d = deepOf(r);
      if (!d || d.decision !== "skip" || seen.has(d.key) || r.track?.status === "passed") return [];
      seen.add(d.key);
      return [{ search, r, deep: d }];
    }),
  );
}

/**
 * Worth asking the seller about (Amogh 2026-12-11, "one stop for the best listings so far"): the best-priced cars from
 * every run that only lack a VIN, which Facebook and Craigslist sellers rarely post, so the board can't hold them and
 * they used to show only on the run that found them. Never picks: a VIN and a clean title on record come first. Only
 * cars that fit, nothing serious (bait included), no fraud doubt, still listed, not passed on; priced Good or Great for
 * their generation, or far enough under a typical price that the title has to be checked first. Biggest saving first,
 * each car once.
 */
/** The cars he said Not interested to in any search (by VIN, else by listing): not interested means the car, wherever it's listed. */
export function passedCars(items: { reviewed: Reviewed[] }[]): Set<string> {
  return new Set(items.flatMap((i) => i.reviewed).filter((r) => r.track?.status === "passed").flatMap((r) => [carKey(r), ...r.alsoOn.map((o) => listingKey(o.url).toUpperCase())]));
}
export const carKey = (r: Reviewed) => (r.vin ?? r.car.vin ?? listingKey(r.url)).toUpperCase();

export function askFirst(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], max = 4): { search: { id: number; name: string }; r: Reviewed }[] {
  const shown = new Set<string>();
  const passed = passedCars(items);
  return items
    .flatMap(({ search, reviewed }) =>
      reviewed
        .filter((r) => !(r.vin ?? r.car.vin) && !isPassed(r) && !passed.has(carKey(r)) && !r.stop && !r.car.miss && !r.maybeSold && !fraudDoubt(r) && noAccidentSeen(r) && r.check?.level !== "stop" && (r.below ?? 0) > 0)
        .filter((r) => (r.tier === "great" || r.tier === "good" || r.titleRisk) && onlyVinMissing(r, true))
        .map((r) => ({ search, r })),
    )
    .sort((a, b) => (b.r.below ?? 0) - (a.r.below ?? 0) || byCarKey(a.r, b.r))
    .filter(({ r }) => {
      const keys = [r.url, ...(r.alsoOn ?? []).map((o) => o.url)].map(listingKey);
      if (keys.some((k) => shown.has(k))) return false;
      keys.forEach((k) => shown.add(k));
      return true;
    })
    .slice(0, max);
}

/** What the board decides with: the clock, his rules, and his reports bound to each VIN (lib/searches/eligibility). */
export type BoardContext = { now?: Date; rules?: DecideContext["rules"]; reports?: (vin: string) => DecideContext["reports"] };
/** `ready`: count the cars that lack only the deep check too. For choosing which pages the PC re-opens (lib/searches/listed-plan), never for showing. */
export type PickContext = BoardContext & { ready?: boolean };

/**
 * Every car's decision (one per car, whichever searches and sites found it), with its search. A caller that wants both the
 * picks and the rest passes it to `bestAcross` and `boardGroups` as `decided`: each car is decided once, from one clock.
 */
export function decideAll(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], deepOf?: DeepOf, ctx: BoardContext = {}): { search: { id: number; name: string }; r: Reviewed; decision: Decision; deep?: DeepShown; others?: Reviewed[] }[] {
  const twins = twinsByVin(items);
  const passed = passedCars(items);
  return items.flatMap(({ search, reviewed }) =>
    reviewed.map((r) => {
      const vin = (r.vin ?? r.car.vin ?? "").toUpperCase();
      const deep = deepOf?.(r);
      // Passed in one search is passed in the overlapping one too (overnight brief AS-02).
      const rr = passed.has(carKey(r)) && !isPassed(r) ? { ...r, passedElsewhere: true } : r;
      const others = vin ? twins.get(vin) : undefined;
      const decision = decide(rr, { now: ctx.now, rules: ctx.rules, deep, twins: others, reports: vin ? ctx.reports?.(vin) : undefined });
      return { search, r: rr, decision, ...(deep ? { deep } : {}), ...(others && others.length > 1 ? { others } : {}) };
    }),
  );
}

/**
 * Best so far: only cars whose decision is "best" (lib/searches/eligibility: every check a pick needs is in and current,
 * nothing unresolved), ranked among themselves. Nothing else is ever on the board, not as "closest to verified" either:
 * those are "Most promising to investigate" (`boardGroups`). Within the picks: the deep check's Strong first, then not
 * heavy use, the better deal, the bigger saving, and the VIN as the last word (said in `tie`).
 */
export function bestAcross(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], max = 5, deepOf?: DeepOf, ctx: PickContext = {}, decided?: Grouped[]): BestCar[] {
  const all: BestCar[] = (decided ?? decideAll(items, deepOf, ctx))
    .filter((x) => x.decision.outcome === "best" || (ctx.ready === true && readyForDeep(x.decision)))
    .map((x) => {
      const c = freeChecks(x.r);
      return { search: x.search, r: x.r, verified: true, done: c.done, left: c.left, decision: x.decision, ...(x.deep ? { deep: x.deep } : {}) };
    });
  const tier = (r: Reviewed) => (r.tier === "great" ? 0 : r.tier === "good" ? 1 : 2);
  // At most 3 from one search when there are several, so the models can be compared side by side.
  const perSearch = items.length > 1 ? Math.max(3, Math.ceil(max / 2)) : max;
  const deepRank = (x: BestCar) => (x.deep?.decision === "strong" ? 0 : x.deep?.decision === "closer-look" ? 1 : 2);
  const taken = new Map<number, number>();
  // One car once, whichever searches found it (two searches can overlap, and one car is listed on several sites).
  const shown = new Set<string>();
  // Under the buyer policy its own order decides, and one nationwide search may fill the list (lib/profile/pick-order).
  const policy = all.length > 0 && all.every((x) => !!x.decision.gates);
  const ordered = policy ? inPolicyOrder(all) : all.sort(
      (a, b) =>
        deepRank(a) - deepRank(b) ||
        Number(heavy(a.r)) - Number(heavy(b.r)) ||
        (heavy(a.r) && heavy(b.r) ? (a.r.perYear ?? Infinity) - (b.r.perYear ?? Infinity) : 0) ||
        tier(a.r) - tier(b.r) ||
        (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity) ||
        byCarKey(a.r, b.r),
    );
  return ordered
    .filter((x) => {
      const k = carKey(x.r);
      if (shown.has(k) || (x.r.alsoOn ?? []).some((o) => shown.has(listingKey(o.url).toUpperCase()))) return false;
      const n = taken.get(x.search.id) ?? 0;
      if (!policy && n >= perSearch) return false;
      taken.set(x.search.id, n + 1);
      shown.add(k);
      shown.add(listingKey(x.r.url).toUpperCase());
      return true;
    })
    .slice(0, max);
}

/** A car two searches found shows once, as the search that says the most for it sees it (his limits differ by search). */
const OUTCOME_RANK: Record<Outcome, number> = { best: 0, review: 1, checking: 2, excluded: 3, unavailable: 4 };

/** What to call each check in a one-line summary. */
const CHECK_WORD: Record<string, string> = { vin: "VIN", listed: "availability", miles: "mileage", price: "price", fees: "fees", title: "title", accidents: "history" };
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const list = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(", ")} and ${x[x.length - 1]}` : x[0] ?? "");
/** "History missing. Fees and mileage checked.": what a car still being checked has and lacks. */
export function checkSummary(d: Decision): string {
  const by = (f: (s: string) => boolean) => d.checks.filter((c) => CHECK_WORD[c.id] && f(c.status)).map((c) => CHECK_WORD[c.id]);
  const lack = by((s) => s === "missing" || s === "unavailable");
  const open = by((s) => s === "concern");
  const have = d.checks.filter((c) => c.status === "ok" && ["fees", "miles", "title", "accidents", "vin"].includes(c.id)).map((c) => CHECK_WORD[c.id]);
  return [lack.length ? `${cap(list(lack))} missing.` : null, open.length ? `${cap(list(open))} not settled.` : null, have.length ? `${cap(list(have))} checked.` : null].filter(Boolean).join(" ");
}

export type Finish = Grouped & { summary: string; free: { url: string; label: string } | null };
/**
 * "Finish checking": at most `max` cars closest to a decision that the buyer can move himself, never called deals. One
 * whose dealer links a free history report first, then the ones with the fewest checks missing, then a quote or an
 * availability check before a report he has to ask for, then the VIN (never the price, so it doesn't read as a ranking of deals).
 */
export function finishChecking(checking: Grouped[], max = 3): Finish[] {
  const HIS = new Set(["history-stale", "history-unread", "history-missing", "title-missing", "fees-missing", "price-unsettled", "not-a-price", "conditional-price", "offer-stale"]);
  const missing = (d: Decision) => d.checks.filter((c) => c.status === "missing" || c.status === "unavailable").length;
  const kind = (x: Finish) => (x.free && x.decision.code.startsWith("history") ? 0 : 1);
  const quick = (x: Finish) => (["fees-missing", "price-unsettled", "conditional-price", "offer-stale"].includes(x.decision.code) ? 0 : 1);
  return checking
    .filter((x) => HIS.has(x.decision.code) || (x.decision.code === "policy-pending" && !/^Nothing to do/.test(x.decision.action)))
    .map((x) => ({ ...x, summary: checkSummary(x.decision), free: freeReport(x.r) }))
    .sort((a, b) => kind(a) - kind(b) || missing(a.decision) - missing(b.decision) || quick(a) - quick(b) || byCarKey(a.r, b.r))
    .slice(0, max);
}

export type Moved = { key: string; r: Reviewed; was: string; on: string; now: string; outcome: Outcome | "gone-from-searches" };
/**
 * Cars VinVerdict once told him were worth going after (its own notes, newest first) that aren't picks now, with why:
 * so a car leaving Best so far is explained, never silently gone. Each car once, notes from the last `days`.
 */
export function movedPicks(notes: { title: string; url: string | null; at: string }[], all: Grouped[], now: Date, days = 14): Moved[] {
  const seen = new Set<string>();
  const out: Moved[] = [];
  for (const n of [...notes].sort((a, b) => (a.at < b.at ? 1 : -1))) {
    if (!n.url || now.getTime() - Date.parse(n.at) > days * 86_400_000) continue;
    const key = listingKey(n.url);
    const rows = all.filter((x) => [x.r.url, ...x.r.alsoOn.map((a) => a.url)].some((u) => listingKey(u) === key)).sort((a, b) => OUTCOME_RANK[a.decision.outcome] - OUTCOME_RANK[b.decision.outcome]);
    const x = rows[0];
    if (!x || seen.has(carKey(x.r))) continue;
    seen.add(carKey(x.r));
    if (x.decision.outcome === "best") continue;
    out.push({ key: carKey(x.r), r: x.r, was: n.title.split(":")[0], on: n.at, now: x.decision.reason, outcome: x.decision.outcome });
  }
  return out;
}

export type Grouped = { search: { id: number; name: string }; r: Reviewed; decision: Decision; deep?: DeepShown; /** Every found offer of its VIN, when there's more than one. */ others?: Reviewed[] };
/**
 * Everything else the board shows, each car once (by VIN, else listing): "Needs review" (bad news known),
 * "Most promising to investigate" (a check missing: the fewest missing first, then the bigger saving; never called a
 * pick), and "Excluded" (with the reason, the report kept). With counts of every outcome, for the empty state.
 */
export function boardGroups(items: { search: { id: number; name: string }; reviewed: Reviewed[] }[], deepOf?: DeepOf, ctx: BoardContext = {}, decided?: Grouped[]) {
  const seen = new Set<string>();
  const every = decided ?? decideAll(items, deepOf, ctx);
  const all = [...every].sort((a, b) => OUTCOME_RANK[a.decision.outcome] - OUTCOME_RANK[b.decision.outcome]).filter((x) => {
    const keys = [carKey(x.r), ...[x.r.url, ...x.r.alsoOn.map((o) => o.url)].map((u) => listingKey(u).toUpperCase())];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
  const counts = { best: 0, review: 0, checking: 0, excluded: 0, unavailable: 0 } as Record<Decision["outcome"], number>;
  for (const x of all) counts[x.decision.outcome]++;
  const missing = (d: Decision) => d.checks.filter((c) => c.status === "missing" || c.status === "unavailable").length;
  // Over his miles a year by model year, under it by the report's own figure: his to decide, so it's shown. Under the buyer
  // policy neither the old limits nor the price rating say which cars are shown.
  const good = (x: Grouped) => (!!x.decision.gates || !x.r.car.miss || x.decision.code === "mileage-basis") && (!!x.decision.gates || x.r.tier === "great" || x.r.tier === "good" || x.r.tier === "fair");
  const review = all.filter((x) => x.decision.outcome === "review" && good(x)).sort((a, b) => (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity) || byCarKey(a.r, b.r));
  const checking = all
    .filter((x) => x.decision.outcome === "checking" && good(x) && !!(x.r.vin ?? x.r.car.vin))
    .sort((a, b) => missing(a.decision) - missing(b.decision) || (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity) || byCarKey(a.r, b.r));
  const excluded = all.filter((x) => x.decision.outcome === "excluded" && x.decision.code !== "accident-rule" && !x.r.car.miss && !isPassed(x.r) && (x.r.tier === "great" || x.r.tier === "good" || x.deep));
  // Reported accidents under his "no accidents" rule: out, with the same facts as a car for review (the count, the use, the prices).
  const hurt = all.filter((x) => x.decision.code === "accident-rule" && good(x)).sort((a, b) => (b.r.below ?? -Infinity) - (a.r.below ?? -Infinity) || byCarKey(a.r, b.r));
  // Pass everything except a complete deep check: next in line for one.
  const ready = checking.filter((x) => readyForDeep(x.decision));
  // Held for one open question, the title: no price label (a low price can't be called a deal), so no list above has them.
  // Until 2026-12-31 the cheapest cars found, 50 on Dec 25, were on no page at all.
  const titles = all.filter((x) => x.decision.code === "title-risk" && titleOpen(x.r) && !!(x.r.vin ?? x.r.car.vin)).sort((a, b) => Number(!!freeReport(b.r)) - Number(!!freeReport(a.r)) || a.r.price - b.r.price || byCarKey(a.r, b.r));
  // What's most often missing, for "No cars meet your checks yet".
  const why = new Map<string, number>();
  for (const x of all.filter((y) => y.decision.outcome === "checking" && good(y))) why.set(x.decision.action, (why.get(x.decision.action) ?? 0) + 1);
  const topMissing = [...why.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([action, n]) => ({ action, n }));
  return { counts, review, checking, ready, excluded, hurt, titles, topMissing, finish: finishChecking(checking), every };
}
