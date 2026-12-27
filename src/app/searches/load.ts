import "server-only";
import { marketCounts } from "@/lib/market/store";
import { cleanDays } from "@/lib/patient/history";
import { NO_PREFS } from "@/lib/patient/prefs";
import { boardView } from "@/lib/searches/board-view";
import { deepLookup } from "@/lib/searches/deep-lookup";
import type { SavedSearch } from "@/lib/searches/match";
import { checkPicks } from "@/lib/searches/pick-check";
import { runView } from "@/lib/searches/run-view";
import type { Board } from "@/lib/searches/standing";
import { deepAnswers, reviewActive, rulesOnce, runsOnce } from "./board-data";

/** Best so far and the held page read the same facts through here, so their counts and reasons can't differ. */
export async function loadBoard(searches: SavedSearch[]) {
  const [items, deep, mine, runs] = await Promise.all([reviewActive(searches), deepAnswers(), rulesOnce(), runsOnce()]);
  const now = new Date();
  const deepOf = deepLookup(deep.values());
  const rules = mine?.rules ? { noAccidents: mine.rules.noAccidents, cleanTitle: mine.rules.cleanTitle } : null;
  // The newest run report's log of what could be bought each day: the PC carries it from run to run.
  const choices = runs.ok ? runs.value.find((x) => x.report.choices?.length)?.report.choices ?? [] : [];
  return { items, deep, deepOf, now, rules, view: boardView({ searches, items, deepOf, deepRead: runs.ok && !!mine, rules, now, patient: { prefs: mine?.patient ?? NO_PREFS, choices: cleanDays(choices) } }) };
}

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
  const first = runView(last.report.fits, reviewed, undefined, deepOf);
  const zip = searches.find((s) => s.active && s.zip)?.zip ?? null;
  const checks = await checkPicks([...first.worth, ...first.askTitle].map((c) => c.r!), zip);
  const serious = new Map([...checks].filter(([, c]) => c.serious.length).map(([url, c]) => [url, c.serious]));
  return { state: "ok" as const, last, earlier, reviewed, deep, zip, market, view: serious.size ? runView(last.report.fits, reviewed, serious, deepOf) : first };
}
