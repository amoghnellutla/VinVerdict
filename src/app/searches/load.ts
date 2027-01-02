import "server-only";
import { marketCounts } from "@/lib/market/store";
import { cleanDays } from "@/lib/patient/history";
import { NO_PREFS } from "@/lib/patient/prefs";
import { boardView } from "@/lib/searches/board-view";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { auditLines, auditOf } from "@/lib/profile/audit-report";
import { NO_FACTS } from "@/lib/profile/facts";
import { underPause } from "@/lib/profile/guard-store";
import { factsWith, PARTS, type ProfileParts } from "@/lib/profile/parts";
import { isProfileSearch, policyFor } from "@/lib/profile/policy";
import { notSearched } from "@/lib/profile/seeds";
import { profileBoard, type ProfileBoard, type ProfileInput } from "@/lib/profile/view";
import { optionsOf } from "@/lib/searches/car-options";
import { carNames, lookView, ownAndNation, type Target } from "@/lib/searches/look";
import { lookAudit, type LookAuditInput } from "@/lib/searches/look-report";
import { whereOf } from "@/lib/searches/look-where";
import type { LookView } from "@/lib/searches/look-types";
import type { SavedSearch } from "@/lib/searches/match";
import type { Grouped } from "@/lib/searches/best";
import { checkPicks } from "@/lib/searches/pick-check";
import { listingKey, runView } from "@/lib/searches/run-view";
import { boardTargets } from "@/lib/searches/target";
import type { Board } from "@/lib/searches/standing";
import { deepAnswers, reviewActive, rulesOnce, runsOnce } from "./board-data";

/** Best so far and the held page read the same facts through here, so their counts and reasons can't differ. */
export async function loadBoard(searches: SavedSearch[]) {
  const [items, deep, mine, runs] = await Promise.all([reviewActive(searches), deepAnswers(), rulesOnce(), runsOnce()]);
  const now = new Date();
  // His nationwide policy, while its marker search is on: every page that reads the board decides under it.
  const { policy, guard } = await underPause(policyFor(searches), runs);
  const deepOf = deepLookup(deep.values());
  const rules = mine?.rules ? { noAccidents: mine.rules.noAccidents, cleanTitle: mine.rules.cleanTitle } : null;
  // The newest run report's log of what could be bought each day: the PC carries it from run to run.
  const prefs = mine?.patient ?? NO_PREFS;
  // What the PC has in line for a check, from its newest report that carries the list: nothing else may be called queued.
  const line = runs.ok ? runs.value.find((x) => x.report.recover?.length)?.report.recover ?? [] : [];
  const queued = new Set(line.filter((x) => x.state === "queued" || x.state === "running").map((x) => listingKey(x.url)));
  const choices = runs.ok ? runs.value.find((x) => x.report.choices?.length)?.report.choices ?? [] : [];
  return { items, deep, deepOf, now, rules, policy, guard, queued, where: whereOf(items, prefs, now), target: boardTargets((x: Grouped) => items.find((i) => i.search.id === x.search.id)?.rule?.() ?? null), view: boardView({ searches, items, deepOf, deepRead: runs.ok && !!mine, rules, now, policy, patient: { prefs, choices: cleanDays(choices) } }) };
}

/**
 * The nationwide board and what a car's own report needs to say the same thing, or null while the profile is off. The
 * money, evidence, ranking and source parts are plugged in at one place (lib/profile/parts `PARTS`). `board`: the one already loaded for this page, so both parts of it are decided once, at one moment.
 */
export async function loadProfile(searches: SavedSearch[], parts: ProfileParts = PARTS, board?: Awaited<ReturnType<typeof loadBoard>>): Promise<{ board: ProfileBoard; input: ProfileInput } | null> {
  if (!policyFor(searches)) return null;
  const [b, runs] = await Promise.all([board ?? loadBoard(searches), runsOnce()]);
  const policy = b.policy!;
  const zip = searches.find((s) => s.active && isProfileSearch(s))?.zip ?? null;
  const decided = b.view.groups.every;
  const of = decided.length ? factsWith(parts, { policy, now: b.now, all: decided }, (id) => b.items.find((i) => i.search.id === id)?.zip ?? zip) : () => NO_FACTS;
  // The last search that finished: one that read nothing says nothing about what's for sale, and a round of deep checks isn't one.
  const last = runs.ok ? runs.value.find((x) => x.report.kind !== "work" && x.report.pages.some((p) => !p.error || p.read > 0)) : undefined;
  const failed = last?.report.pages.filter((p) => p.error && p.read === 0).length ?? 0;
  const sources = (() => {
    try {
      return runs.ok ? parts.sources?.(runs.value, b.now) ?? null : null;
    } catch {
      return null;
    }
  })();
  const audit = runs.ok ? auditOf(runs.value.map((r) => r.report)) : null;
  const input: ProfileInput = {
    his: (x) => !isProfileSearch(searches.find((s) => s.id === x.search.id) ?? { make: "", model: "" }) || onList(x, b.now),
    policy, now: b.now, decided, ranked: b.view.ranked, facts: of, sources, coverage: b.view.coverage,
    options: (r) => optionsOf(r, b.deep, b.now),
    until: (key) => b.view.picks.find((p) => p.key === key)?.until ?? null,
    scan: last ? { at: last.ranAt, pages: last.report.pages.length, failed } : null,
    pause: b.guard ? { id: b.guard.id, words: policy.paused!, found: b.guard.trips.map((t) => t.text) } : null,
    audit: audit ? auditLines(audit) : [],
  };
  return { board: profileBoard(input), input };
}

export { LOOK_ON } from "@/lib/searches/look-flag";

/**
 * "Have a look" and the lists under it, from the very decisions the board above it shows (lib/searches/look): nothing is
 * read or judged again, so they can't disagree about a car. `next`: when the next search is due, when that's known.
 * `target`: the price a car that asks too much would pass at, by its own search's rule (lib/searches/target). Its order is
 * the same with and without the nationwide policy (lib/searches/look-rank).
 */
export function lookOf(b: Awaited<ReturnType<typeof loadBoard>>, next: string | null = null, target: (x: Grouped) => Target | null = b.target, decided: Grouped[] = b.view.groups.every, above?: ReadonlySet<string>): LookView {
  return lookView({ decided, above, now: b.now, next, target, where: b.where, queued: b.queued, options: (r) => optionsOf(r, b.deep, b.now) });
}

/** A model and year on his reliable list. A hybrid whose ad doesn't say so stays: its own checks settle that. */
const onList = (x: Grouped, now: Date) => !["model", "year"].includes(notSearched(x.r.car, x.r.car.adText ?? "", now) ?? "");

/**
 * The same board in two parts (the owner, 2027-01-02): the cars his own searches found, and under them, in a part of its own,
 * the ones only the nationwide search of his reliable list did. A car both found is his own search's, with all its offers,
 * so none is in both. `shown`: the keys of the cars the page already has above this, which aren't listed again (2027-01-02: one
 * car was under Best so far and here). `nation` is null while the nationwide search is off.
 */
export function lookParts(b: Awaited<ReturnType<typeof loadBoard>>, searches: SavedSearch[], next: string | null = null, shown: string[] = []): { own: LookView; nation: LookView | null } {
  const keys = new Set(shown);
  const above = new Set(b.view.groups.every.filter((x) => carNames(x.r).some((k) => keys.has(k))).flatMap((x) => carNames(x.r)));
  const wide = new Set(searches.filter(isProfileSearch).map((s) => s.id));
  const [own, rest] = ownAndNation(b.view.groups.every, wide);
  // Older searches kept models he never asked for: this part is his list, model and year, and nothing else.
  const nation = rest.filter((x) => onList(x, b.now));
  return { own: lookOf(b, next, b.target, own, above), nation: b.policy && wide.size ? lookOf(b, next, b.target, nation, above) : null };
}

/**
 * have-a-look-audit.md for the board as it stands (lib/searches/look-report), for whoever keeps the coverage report: pass it
 * the last one's `state`, the PC's line and when the low-budget search last read a page. Read only.
 */
export const lookAuditOf = (b: Awaited<ReturnType<typeof loadBoard>>, more: Pick<LookAuditInput, "code" | "was" | "tasks" | "recovered" | "budget">) =>
  lookAudit({ decided: b.view.groups.every, now: b.now, where: b.where, queued: b.queued, data: "the live board", ...more });

/** The board for a page that isn't the board (lib/searches/standing): null when it can't be read, so nothing gets praised. */
export async function boardOrNull(searches: SavedSearch[] | null): Promise<Board | null> {
  return searches ? loadBoard(searches).catch(() => null) : null;
}

/**
 * The collector's last run, each listing checked like on its search's page and sorted (lib/searches/run-view). The cars
 * that get through then get VinVerdict's full free check (lib/searches/pick-check): a serious finding moves one out.
 */
export async function loadLastRun(searches: SavedSearch[]) {
  const [runs, checked, deep, market] = await Promise.all([runsOnce(), reviewActive(searches), deepAnswers(), marketCounts()]);
  if (!runs.ok) return { state: runs.reason === "not-set-up" ? ("not-set-up" as const) : ("failed" as const) };
  if (!runs.value.length) return { state: "none" as const };
  // The last search, not a between-runs deep check (its answers and reports count all the same: board-data `deepAnswers`).
  const last = runs.value.find((x) => x.report.kind !== "work");
  if (!last) return { state: "none" as const };
  const earlier = runs.value.filter((x) => x !== last && x.report.kind !== "work");
  const reviewed = checked.flatMap((i) => i.reviewed);
  const deepOf = deepLookup(deep.values());
  const { policy } = await underPause(policyFor(searches), runs);
  const first = runView(last.report.fits, reviewed, undefined, deepOf, policy);
  const zip = searches.find((s) => s.active && s.zip)?.zip ?? null;
  const checks = await checkPicks([...first.worth, ...first.askTitle].map((c) => c.r!), zip);
  const serious = new Map([...checks].filter(([, c]) => c.serious.length).map(([url, c]) => [url, c.serious]));
  return { state: "ok" as const, last, earlier, reviewed, deep, zip, market, view: serious.size ? runView(last.report.fits, reviewed, serious, deepOf, policy) : first };
}
