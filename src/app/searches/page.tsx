import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { CollectorSetup, NewSearchForm, SearchRowActions } from "@/components/searches/SearchControls";
import { mi, usd } from "@/lib/format";
import { isProfileSearch } from "@/lib/profile/policy";
import type { SavedSearch } from "@/lib/searches/match";
import { collectorKeyInfo, listSearches } from "@/lib/searches/store";
import { GENERATIONS } from "@/lib/cars/generations";
import { agoWords } from "@/lib/searches/until";
import { generationPrices } from "@/lib/searches/generation-price";
import { watchAction } from "@/app/actions/searches";
import { askCarsAction } from "@/app/actions/ask-cars";
import { AskCars } from "@/components/searches/AskCars";
import { BestBoard } from "@/components/searches/BestBoard";
import { LookBoard } from "@/components/searches/LookBoard";
import { ProfileBoard } from "@/components/searches/ProfileBoard";
import { LastRunCard } from "@/components/searches/LastRunCard";
import { SearchedSummary } from "@/components/searches/SearchedSummary";
import { YourPc } from "@/components/agent/YourPc";
import { carsStarters } from "@/lib/assistant/cars";
import { askedCars } from "@/lib/assistant/cars-from";
import { emptyBest } from "@/lib/searches/look";
import { firstRows } from "@/lib/searches/look-state";
import { searchedView } from "@/lib/searches/run-lanes";
import { genRowsOnce, runsOnce } from "./board-data";
import { loadBoard, loadLastRun, loadProfile, LOOK_ON, lookParts } from "./load";

export const metadata: Metadata = { title: "Auto search" };

export default function SearchesPage() {
  return (
    <>
      <OwnerHub
        active="/searches"
        description="VinVerdict searches the US every day and checks every car it finds."
      />
      <Suspense fallback={<p className="text-muted">Loading your searches…</p>}>
        <Searches />
      </Suspense>
    </>
  );
}

const ago = (iso: string | null) => (iso ? agoWords(iso, new Date()) : "not yet");

async function Searches() {
  // "How long ago" reads the clock: render per request (Cache Components).
  await connection();
  const [r, key] = await Promise.all([listSearches(), collectorKeyInfo()]);
  if (!r.ok && r.reason === "not-set-up") return <SetupSteps />;
  if (!r.ok) return <p className="text-bad">Couldn&apos;t load your searches just now. Reload to try again.</p>;
  return (
    <div className="space-y-10">
      <Suspense fallback={<p className="text-muted">Loading Best so far…</p>}>
        <BestSoFar searches={r.value} />
      </Suspense>
      <section aria-label="Your PC">
        <YourPc />
        <Suspense fallback={null}>
          <Searched any={r.value.some((s) => s.active)} nation={r.value.some((s) => s.active && isProfileSearch(s))} />
        </Suspense>
      </section>
      <Suspense fallback={null}>
        <LastRuns searches={r.value} />
      </Suspense>
      <section>
        <h2 className="section-title">New search</h2>
        <NewSearchForm />
      </section>
      <section>
        <h2 className="section-title">Your searches</h2>
        {r.value.length === 0 ? (
          <p className="text-muted">None yet. Add one above, for example a Camry Hybrid, 2020 to 2024, up to $15,000, 15,000 miles a year or less.</p>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {r.value.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
                <div className="min-w-0">
                  <Link href={`/searches/${s.id}`} className="link text-lg font-semibold">{s.name}</Link>
                  {!s.active && <span className="tag ml-2 bg-surface-muted text-muted">Paused</span>}
                  {isProfileSearch(s) ? (
                    <p className="nums text-sm text-muted">Only the cars on your nationwide list, in <Link href="/settings#nationwide" className="link">Settings</Link></p>
                  ) : <p className="text-sm text-muted">
                    {s.minYear}–{s.maxYear} {s.make} {s.model}{s.hybrid ? " Hybrid" : ""}
                    {s.maxPrice ? ` · up to ${usd(s.maxPrice)}` : ""}{s.maxMiles ? ` · up to ${mi(s.maxMiles)}` : ""}
                    {s.maxPerYear ? ` · ${s.maxPerYear.toLocaleString("en-US")} miles a year or less` : ""}
                    {s.seller !== "all" ? ` · ${s.seller === "dealer" ? "dealers" : "private sellers"} only` : ""}{s.cleanTitle ? " · clean title" : ""}
                  </p>}
                  <p className="text-sm text-muted">{isProfileSearch(s) ? "Your PC" : `Dealers and private sellers: ${ago(s.lastDealerRun)}. Facebook and Craigslist (your PC)`}: {ago(s.lastCollectorRun)}.</p>
                </div>
                <SearchRowActions id={s.id} active={s.active} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="section-title">Facebook Marketplace and Craigslist, automatically</h2>
        <CollectorSetup hasKey={key.ok && !!key.value} lastUsed={key.ok && key.value ? key.value.lastUsed : null} />
      </section>
    </div>
  );
}

function SetupSteps() {
  return (
    <div className="card max-w-2xl">
      <p className="font-semibold">One step before the first search: create its tables in Supabase.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>Open supabase.com, sign in, and open the VinVerdict project.</li>
        <li>In the left menu click <strong>SQL Editor</strong>, then <strong>New query</strong>.</li>
        <li>Open <code>supabase/migrations/20261206_saved_searches.sql</code> from the project, copy all of it, and paste it in.</li>
        <li>Click <strong>Run</strong> (bottom right). It should say &quot;Success. No rows returned&quot;.</li>
        <li>Come back here and reload this page.</li>
      </ol>
    </div>
  );
}

async function BestSoFar({ searches }: { searches: SavedSearch[] }) {
  if (!searches.some((s) => s.active)) return null;
  const board = await loadBoard(searches);
  const profile = await loadProfile(searches, undefined, board);
  const look = LOOK_ON ? lookParts(board, searches, profile?.board.scan.next ?? null, profile ? [profile.board.best, ...profile.board.others, ...profile.board.groups.filter((g) => g.id === "promising").flatMap((g) => g.rows)].flatMap((r) => (r ? [r.key] : [])) : board.view.picks.map((p) => p.key)) : null;
  const none = look && emptyBest({ counts: { ...look.own.counts, look: look.own.counts.look + (look.nation?.counts.look ?? 0) } });
  const ask = <AskCars starters={carsStarters(askedCars(board.view.groups.every, board.now, board.where))} onAsk={askCarsAction} />;
  // What he came for first, the question box under it.
  // The first cars of each list are drawn at once; every car follows in the same answer, a moment behind them.
  const first = look && { own: firstRows(look.own), nation: look.nation && firstRows(look.nation) };
  const rest = look && first && (first.own !== look.own || first.nation !== look.nation) ? new Promise<typeof look>((done) => setTimeout(() => done(look), 30)) : null;
  const under = <>{first && <LookBoard view={first.own} nation={first.nation} rest={rest} onWatch={watchAction} />}{ask}</>;
  if (profile) return <ProfileBoard b={profile.board} look={none ? { board: under, none } : undefined} />;
  return <div className="space-y-6"><BestBoard view={board.view} none={none} />{under}</div>;
}

/** What each search covered, and whether one is missing: from the stored runs and the clock, so it's said with the PC off. */
async function Searched({ any, nation }: { any: boolean; nation: boolean }) {
  const runs = await runsOnce();
  // Nothing is claimed while the runs can't be read: the run card below says so.
  return any && runs.ok ? <SearchedSummary view={searchedView(runs.value, new Date(), nation)} /> : null;
}

/**
 * The PC collector's last run, in numbers (Amogh, 2026-12-09: shown automatically, not on request). The cars it found,
 * with their reasons, are on the held page. The phone's note links here (#last-run).
 */
async function LastRuns({ searches }: { searches: SavedSearch[] }) {
  const [run, genRows] = await Promise.all([loadLastRun(searches), genRowsOnce()]);
  if (run.state !== "ok") {
    if (run.state === "none") return null;
    return <p className="text-sm text-muted">{run.state === "not-set-up" ? "The collector's run reports appear here once supabase/migrations/20261209_collector_runs.sql has been run in Supabase." : "The collector's run reports couldn't be read just now. Reload to try again."}</p>;
  }
  const { last, earlier, view, market: m } = run;
  const market =
    m.ok && m.value.some((x) => x.total > 0)
      ? `Comparison data kept: ${m.value.map((x) => `${x.label} ${x.total.toLocaleString("en-US")} (${x.cleanWords.toLocaleString("en-US")} say clean title)`).join(", ")}.`
      : null;
  // What each generation the active searches cover asks.
  const active = searches.filter((s) => s.active);
  const gens = GENERATIONS.filter((g) => active.some((s) => s.hybrid !== false && s.make.toLowerCase() === g.make.toLowerCase() && s.model.toLowerCase() === g.model.toLowerCase() && s.minYear <= (g.to ?? 9999) && s.maxYear >= g.from));
  return <LastRunCard ranAt={last.ranAt} ago={ago(last.ranAt)} run={last.report} view={view} earlier={earlier} market={market} strip={genRows.ok ? generationPrices(genRows.value, gens) : []} />;
}
