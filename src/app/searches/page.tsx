import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { CollectorSetup, NewSearchForm, SearchRowActions } from "@/components/searches/SearchControls";
import { LastLook } from "@/components/searches/LastLook";
import { mi, usd } from "@/lib/format";
import { ExternalLink } from "@/components/ExternalLink";
import { researcher } from "@/lib/ai/researchers";
import { allResearch, getResearch } from "@/lib/ai/research-store";
import { notesOf } from "@/lib/ai/research-auto";
import { bestAcross, type BestCar } from "@/lib/searches/best";
import { batteryFor, batteryText } from "@/lib/deal/battery";
import { REF } from "@/lib/sources";
import { cleanTitleFrom, reviewFound, SEARCH_TIER_TEXT } from "@/lib/searches/review";
import { observation, trainPriceModel } from "@/lib/searches/price-model";
import { carName } from "@/lib/deal/market";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { zipToState } from "@/lib/geo/zip";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import type { SavedSearch } from "@/lib/searches/match";
import { collectorKeyInfo, listCollectorRuns, listFound, listSearches, listTraining, vinSightings } from "@/lib/searches/store";
import { vinInfo } from "@/lib/searches/vin-info";
import { marketCounts } from "@/lib/market/store";
import { LEFT_TEXT, runCarText, runView, type RunCar } from "@/lib/searches/run-view";

export const metadata: Metadata = { title: "Auto search" };

export default function SearchesPage() {
  return (
    <>
      <OwnerHub
        active="/searches"
        description="Say what you're shopping for. Every day VinVerdict searches the whole US (dealers and private sellers) and your PC adds Facebook Marketplace and Craigslist; every car found is checked (VIN, scam signs, price) and ranked out the door."
      />
      <Suspense fallback={<p className="text-muted">Loading your searches…</p>}>
        <Searches />
      </Suspense>
    </>
  );
}

const ago = (iso: string | null) => {
  if (!iso) return "not yet";
  const h = Math.round((Date.now() - Date.parse(iso)) / 3_600_000);
  return h < 1 ? "just now" : h < 48 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
};

async function Searches() {
  // "How long ago" reads the clock: render per request (Cache Components).
  await connection();
  const [r, key] = await Promise.all([listSearches(), collectorKeyInfo()]);
  if (!r.ok && r.reason === "not-set-up") return <SetupSteps />;
  if (!r.ok) return <p className="text-bad">Couldn&apos;t load your searches just now. Reload to try again.</p>;
  return (
    <div className="space-y-10">
      <Suspense fallback={null}>
        <BestForYou searches={r.value} />
      </Suspense>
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
                  <p className="text-sm text-muted">
                    {s.minYear}–{s.maxYear} {s.make} {s.model}{s.hybrid ? " Hybrid" : ""}
                    {s.maxPrice ? ` · up to ${usd(s.maxPrice)}` : ""}{s.maxMiles ? ` · up to ${mi(s.maxMiles)}` : ""}
                    {s.maxPerYear ? ` · ${s.maxPerYear.toLocaleString("en-US")} miles a year or less` : ""}
                    {s.seller !== "all" ? ` · ${s.seller === "dealer" ? "dealers" : "private sellers"} only` : ""}{s.cleanTitle ? " · clean title" : ""}
                  </p>
                  <p className="text-sm text-muted">Dealers and private sellers: {ago(s.lastDealerRun)}. Facebook and Craigslist (your PC): {ago(s.lastCollectorRun)}.</p>
                  <LastLook id={s.id} />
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

/**
 * The strongest cars across all active searches (lib/searches/best): clean title on record first, then the closest to
 * verified, with what's done and what's left. Uses only what's stored (no new web searches here), the same price model,
 * and NHTSA's free decode of the finalists' VINs.
 */
/**
 * Every active search's found cars, checked (`reviewFound`: VIN, scam signs, too cheap to trust, price against its
 * twins), from what's stored only. Shared by "Best for you" and the last run's card in one request (React `cache`).
 */
const reviewActive = cache(async (searches: SavedSearch[]) => {
  const active = searches.filter((s) => s.active).slice(0, 5);
  if (!active.length) return [];
  const can = !!(await researcher());
  const known = can ? await allResearch() : null;
  const branded = new Set((known ?? []).filter((x) => x.verdict !== "none").map((x) => x.vin));
  return (
    await Promise.all(
      active.map(async (s) => {
        const [f, training] = await Promise.all([listFound(s.id), listTraining(s.make, s.model)]);
        if (!f.ok) return null;
        // Every VIN checked like on the search's own page: its check digit, NHTSA's decode against the ad (free,
        // cached), and the same VIN listed elsewhere at another price.
        const vinList = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
        const [vins, seen] = await Promise.all([vinInfo(vinList), vinSightings(vinList)]);
        const model = training.ok ? trainPriceModel(training.value.filter((t) => (s.hybrid ? t.car.hybrid === true : t.car.hybrid !== true) && !(t.car.vin && branded.has(t.car.vin))).map((t) => observation(t.price, t.car))) : null;
        const stored = can ? await getResearch(vinList) : null;
        const reviewed = reviewFound(f.value, s, { vins, sightings: seen.ok ? seen.value : [], lastDealerRun: s.lastDealerRun, model, research: stored ? notesOf(stored) : undefined });
        return { search: { id: s.id, name: s.name }, reviewed, zip: s.zip };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
});

async function BestForYou({ searches }: { searches: SavedSearch[] }) {
  const items = await reviewActive(searches);
  if (!items.length) return null;
  const best = bestAcross(items, 5);
  if (!best.length) return null;
  // The same, within 400 miles of the search's ZIP, when that list differs: a car you can go and see.
  const NEAR = 400;
  const near = bestAcross(
    items.map((i) => {
      const home = i.zip ? zipPoint(i.zip) : null;
      return { ...i, reviewed: home ? i.reviewed.filter((r) => r.car.lat != null && r.car.lng != null && milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) <= NEAR) : [] };
    }),
    3,
  ).filter((n) => !best.slice(0, 3).some((b) => b.r.url === n.r.url));
  const zipOf = new Map(items.map((i) => [i.search.id, i.zip]));
  const row = ({ search, r, verified, done, left }: BestCar) => {
          const zip = zipOf.get(search.id) ?? null;
          const state = zip ? zipToState(zip) : null;
          const total = state && r.car.year ? Math.round(outTheDoor({ state, price: r.price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total) : null;
          const home = zip ? zipPoint(zip) : null;
          const away = home && r.car.lat != null && r.car.lng != null ? milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) : null;
          return (
            <li key={`${search.id}:${r.id}`} className="nums border-t border-border pt-2">
              <p>
                <span className={`tag mr-2 ${verified ? "bg-good-soft text-good" : "bg-surface-muted text-muted"}`}>{verified ? "Clean title on record" : "Closest to verified"}</span>
                <strong>{usd(total ?? r.cost)}</strong> {total ? "out the door" : "price + fee"}: {carName(r.car)}, {r.car.miles != null ? mi(r.car.miles) : "miles not shown"}
                {r.perYear != null ? ` (${r.perYear.toLocaleString("en-US")} a year)` : ""}, {[r.car.city, r.car.state].filter(Boolean).join(", ")}
                {away != null ? ` (${aboutMiles(away)})` : ""}
              </p>
              <p className="text-sm text-muted">
                From <Link href={`/searches/${search.id}`} className="link">{search.name}</Link>{r.below != null && r.below > 0 ? `; about ${usd(r.below)} under typical for its year and miles` : ""}.{" "}
                <ExternalLink href={r.url} className="link">Open the listing</ExternalLink>
                {r.dealerReport ? <> · <ExternalLink href={r.dealerReport.url} className="link">its free {r.dealerReport.label}</ExternalLink></> : null}
              </p>
              {done.length > 0 && <p className="text-sm text-good">{done.map((x) => `✓ ${x}`).join(" · ")}</p>}
              {(() => {
                const b = batteryFor(r.car);
                return b ? <p className="text-sm text-muted">{batteryText(b)} <ExternalLink href={REF[b.term.source].href} className="link">source</ExternalLink></p> : null;
              })()}
              {left.length > 0 && <p className="text-sm text-warn">Left: {left.join(" · ")}</p>}
            </li>
          );
  };
  return (
    <section className="card">
      <h2 className="text-xl font-semibold">Best for you right now</h2>
      <p className="text-sm text-muted">
        The strongest cars across all your searches together: a clean title on record first, then the ones that passed the most free checks (what&apos;s left is
        listed). Nothing with a serious warning, a title question, or outside your searches.
      </p>
      <ol className="mt-3 space-y-3">
        {best.map((item) => row(item))}
      </ol>
      {near.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Within {NEAR} miles of you</h3>
          <p className="text-sm text-muted">The best of the same, close enough to see in person (and to have your mechanic check).</p>
          <ol className="mt-2 space-y-3">{near.map((item) => row(item))}</ol>
        </>
      )}
    </section>
  );
}

const TITLE_FROM = { you: "clean title (your history check)", carfax: "clean title (Carfax, through the dealer's feed)", listing: "clean title stated in the ad" } as const;

/** One car the run found: what it is, its price and miles, its VIN and what was checked, where it was, and its links. */
function RunCarRow({ c, why }: { c: RunCar; why?: string }) {
  const r = c.r;
  const vin = r ? (r.vin ?? r.car.vin) : null;
  const title = r ? cleanTitleFrom(r) : null;
  const history = r?.track?.history === "clean";
  return (
    <li className="nums border-t border-border pt-2 [overflow-wrap:anywhere]">
      <p>
        {why === undefined && r?.tier && <span className={`tag mr-2 ${r.tier === "great" || r.tier === "good" ? "bg-good-soft text-good" : "bg-surface-muted text-muted"}`}>{SEARCH_TIER_TEXT[r.tier]}</span>}
        <strong>{runCarText(c)}</strong>
      </p>
      {why !== undefined ? (
        (why || vin) && <p className="text-sm text-muted">{why}{vin && !why.includes(vin) ? `${why ? " " : ""}(VIN ${vin})` : ""}</p>
      ) : (
        <>
          <p className="text-sm text-good">
            ✓ VIN {vin} matches the ad (NHTSA){title ? ` · ✓ ${TITLE_FROM[title]}` : ""} · ✓ {history ? "no accidents (your history check)" : "no accident mentioned in the ad or feeds"}
            {r?.below != null && r.below > 0 ? ` · ✓ about ${usd(r.below)} under typical for its year and miles` : ""}
          </p>
          {!history && <p className="text-sm text-warn">Left: {title ? "" : "ask for the title, "}a history report for this VIN (no accident mentioned isn&apos;t proof of none), then a mechanic&apos;s look.</p>}
        </>
      )}
      <p className="text-sm">
        <ExternalLink href={c.fit.url} className="link">Open the listing</ExternalLink> <span className="text-muted">({c.fit.where})</span>
        {r ? <>{" · "}<Link href={`/searches/${r.searchId}`} className="link">all its checks</Link></> : null}
      </p>
    </li>
  );
}

/**
 * The PC collector's last runs (Amogh, 2026-12-09: shown automatically, not on request). Every listing the newest run
 * matched is checked like on its search's page and sorted (lib/searches/run-view; Amogh 2026-12-10: the raw list of
 * links named "$1,000", the same car three times, no VIN or accident check, was useless): "Worth a look" only for a car
 * whose VIN NHTSA confirms, with no accident mentioned, a believable price, no serious warning and a clean title on
 * record; passed-but-no-title apart; the rest under "Left out", grouped by why. Every page searched and earlier runs
 * stay folded away. The phone's note links here (#last-run).
 */
async function LastRuns({ searches }: { searches: SavedSearch[] }) {
  const [r, m, checked] = await Promise.all([listCollectorRuns(5), marketCounts(), reviewActive(searches)]);
  if (!r.ok) return r.reason === "not-set-up" ? <p className="text-sm text-muted">The collector&apos;s run reports appear here once supabase/migrations/20261209_collector_runs.sql has been run in Supabase.</p> : null;
  if (!r.value.length) return null;
  const [last, ...earlier] = r.value;
  const run = last.report;
  const view = runView(run.fits, checked.flatMap((i) => i.reviewed));
  const cars = view.worth.length + view.askTitle.length + view.left.reduce((n, g) => n + g.cars.length, 0);
  const leftOut = cars - view.worth.length - view.askTitle.length;
  const read = run.pages.reduce((n, p) => n + p.read, 0);
  const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <section id="last-run" className="card scroll-mt-20">
      <h2 className="text-xl font-semibold">Last collector run</h2>
      <p className="text-sm text-muted nums">
        {when(last.ranAt)} (Eastern): {run.pages.length} pages searched, {read.toLocaleString("en-US")} listings read, {cars} different car{cars === 1 ? "" : "s"} matched your searches&apos; filters
        {view.repeats ? ` (${view.repeats} more were the same cars again)` : ""}. Each was checked: the VIN (NHTSA), accidents, the title, scam signs and the price
        against similar cars.
      </p>
      <h3 className="mt-3 font-semibold">Worth a look ({view.worth.length})</h3>
      {view.worth.length ? (
        <ol className="mt-1 space-y-3">{view.worth.map((c) => <RunCarRow key={c.fit.url} c={c} />)}</ol>
      ) : (
        <p className="text-sm text-muted">
          None this run: no car had a VIN NHTSA confirms, no accident mentioned, a believable price, no serious warning and a clean title on record.
          {leftOut ? " Why each was left out is below." : ""}
        </p>
      )}
      {view.askTitle.length > 0 && (
        <>
          <h3 className="mt-4 font-semibold">Passed every check, but ask for the title first ({view.askTitle.length})</h3>
          <p className="text-sm text-muted">The ad doesn&apos;t say the title is clean and nothing on record does: ask the seller before going.</p>
          <ol className="mt-1 space-y-3">{view.askTitle.map((c) => <RunCarRow key={c.fit.url} c={c} />)}</ol>
        </>
      )}
      {view.left.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer">
            <span className="font-semibold">Left out ({leftOut})</span>
            <span className="text-sm text-muted">: {view.left.map((g) => { const t = LEFT_TEXT[g.reason].split(" (")[0]; return `${g.cars.length} ${t.startsWith("VIN") ? t : t[0].toLowerCase() + t.slice(1)}`; }).join(", ")}</span>
          </summary>
          {view.left.map((g) => (
            <div key={g.reason} className="mt-3">
              <h4 className="font-semibold">{LEFT_TEXT[g.reason]} ({g.cars.length})</h4>
              <ul className="mt-1 space-y-2 text-sm">{g.cars.map((c) => <RunCarRow key={c.fit.url} c={c} why={c.why === LEFT_TEXT[g.reason] ? "" : c.why} />)}</ul>
            </div>
          ))}
        </details>
      )}
      {m.ok && m.value.some((x) => x.total > 0) && (
        <p className="mt-3 text-sm text-muted nums">
          Comparison data kept (every price, for judging each car against similar ones):{" "}
          {m.value.map((x) => `${x.label} ${x.total.toLocaleString("en-US")} (${x.cleanWords.toLocaleString("en-US")} say clean title)`).join(", ")}. <Link href="/searches/market" className="link">See every listing kept, linked</Link>
        </p>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-muted hover:text-foreground">Every page searched ({run.pages.length})</summary>
        <ul className="mt-1 space-y-0.5 text-sm">
          {run.pages.map((pg, i) => (
            <li key={i} className="nums [overflow-wrap:anywhere]">
              {pg.url ? <ExternalLink href={pg.url} className="link">{pg.where}</ExternalLink> : pg.where}: {pg.read} read, {pg.fit} matched the filters, {pg.added} new <span className="text-muted">({pg.search})</span>
            </li>
          ))}
        </ul>
      </details>
      {earlier.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-muted hover:text-foreground">Earlier runs</summary>
          <ul className="mt-1 space-y-0.5 text-sm text-muted">
            {earlier.map((e) => {
              const t = e.report.pages.reduce((a, p) => ({ read: a.read + p.read, added: a.added + p.added }), { read: 0, added: 0 });
              return <li key={e.ranAt} className="nums">{when(e.ranAt)}: {e.report.pages.length} pages, {t.read.toLocaleString("en-US")} listings read, {t.added} new</li>;
            })}
          </ul>
        </details>
      )}
    </section>
  );
}
