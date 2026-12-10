import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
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
import { reviewFound, VIN_MATCH_TEXT } from "@/lib/searches/review";
import { observation, trainPriceModel } from "@/lib/searches/price-model";
import { carName } from "@/lib/deal/market";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { zipToState } from "@/lib/geo/zip";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { decodeVin } from "@/lib/nhtsa/client";
import { NHTSA_PAGE_BUDGET_MS, withinBudget } from "@/lib/budget";
import { checkVin } from "@/lib/vin";
import type { SavedSearch } from "@/lib/searches/match";
import { collectorKeyInfo, listCollectorRuns, listFound, listSearches, listTraining } from "@/lib/searches/store";
import { marketCounts } from "@/lib/market/store";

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
        <LastRuns />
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
async function BestForYou({ searches }: { searches: SavedSearch[] }) {
  const active = searches.filter((s) => s.active).slice(0, 5);
  if (!active.length) return null;
  const can = !!(await researcher());
  const known = can ? await allResearch() : null;
  const branded = new Set((known ?? []).filter((x) => x.verdict !== "none").map((x) => x.vin));
  const items = (
    await Promise.all(
      active.map(async (s) => {
        const [f, training] = await Promise.all([listFound(s.id), listTraining(s.make, s.model)]);
        if (!f.ok) return null;
        const model = training.ok ? trainPriceModel(training.value.filter((t) => (s.hybrid ? t.car.hybrid === true : t.car.hybrid !== true) && !(t.car.vin && branded.has(t.car.vin))).map((t) => observation(t.price, t.car))) : null;
        const vins = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
        const stored = can ? await getResearch(vins) : null;
        const reviewed = reviewFound(f.value, s, { vins: {}, sightings: [], lastDealerRun: s.lastDealerRun, model, research: stored ? notesOf(stored) : undefined });
        return { search: { id: s.id, name: s.name }, reviewed, zip: s.zip };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
  // NHTSA's decode of the finalists' VINs (free, cached): a match is one of the free checks.
  const first = bestAcross(items, 10);
  await Promise.all(
    first.map(async ({ r }) => {
      const vin = r.vin ?? r.car.vin;
      if (!vin || !checkVin(vin).ok) return;
      const d = await withinBudget(decodeVin(vin), NHTSA_PAGE_BUDGET_MS);
      const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === (b ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (d && (!d.year || d.year === r.car.year) && same(d.make, r.car.make) && !r.flags.some((x) => x.text === VIN_MATCH_TEXT)) r.flags.push({ level: "good", text: VIN_MATCH_TEXT });
    }),
  );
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

/**
 * The PC collector's last runs (Amogh, 2026-12-09: shown automatically, not on request): the newest in full (every page
 * searched, linked, with listings read / fit / new, and every listing that fit, linked), earlier ones as a line each.
 * The phone's "new cars fit" note links here (#last-run).
 */
async function LastRuns() {
  const [r, m] = await Promise.all([listCollectorRuns(5), marketCounts()]);
  if (!r.ok) return r.reason === "not-set-up" ? <p className="text-sm text-muted">The collector&apos;s run reports appear here once supabase/migrations/20261209_collector_runs.sql has been run in Supabase.</p> : null;
  if (!r.value.length) return null;
  const [last, ...earlier] = r.value;
  const run = last.report;
  const totals = run.pages.reduce((a, p) => ({ read: a.read + p.read, fit: a.fit + p.fit, added: a.added + p.added }), { read: 0, fit: 0, added: 0 });
  const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <section id="last-run" className="card scroll-mt-20">
      <h2 className="text-xl font-semibold">Last collector run</h2>
      <p className="text-sm text-muted">
        {when(last.ranAt)} (Eastern): {run.pages.length} pages searched, {totals.read.toLocaleString("en-US")} listings read, {totals.fit} fit your searches, {totals.added} new
        {run.deals ? `, ${run.deals} new good or great deal${run.deals === 1 ? "" : "s"}` : ""}. The cars are checked and ranked on each search&apos;s page.
      </p>
      {m.ok && m.value.some((x) => x.total > 0) && (
        <p className="mt-1 text-sm text-muted nums">
          Comparison data kept (every price, for judging each car against its twins):{" "}
          {m.value.map((x) => `${x.label} ${x.total.toLocaleString("en-US")} (${x.cleanWords.toLocaleString("en-US")} say clean title)`).join(", ")}. <Link href="/searches/market" className="link">See every listing kept, linked</Link>
        </p>
      )}
      {run.fits.length > 0 && (
        <>
          <h3 className="mt-3 font-semibold">Listings that fit ({run.fits.length})</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {run.fits.slice(0, 60).map((f) => (
              <li key={f.url} className="[overflow-wrap:anywhere]">
                <ExternalLink href={f.url} className="link">{f.label}</ExternalLink> <span className="text-muted">({f.where}; {f.search})</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer font-semibold">Every page searched ({run.pages.length})</summary>
        <ul className="mt-1 space-y-0.5 text-sm">
          {run.pages.map((pg, i) => (
            <li key={i} className="nums [overflow-wrap:anywhere]">
              {pg.url ? <ExternalLink href={pg.url} className="link">{pg.where}</ExternalLink> : pg.where}: {pg.read} read, <span className={pg.fit ? "font-semibold text-good" : ""}>{pg.fit} fit</span>, {pg.added} new <span className="text-muted">({pg.search})</span>
            </li>
          ))}
        </ul>
      </details>
      {earlier.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-muted hover:text-foreground">Earlier runs</summary>
          <ul className="mt-1 space-y-0.5 text-sm text-muted">
            {earlier.map((e) => {
              const t = e.report.pages.reduce((a, p) => ({ fit: a.fit + p.fit, added: a.added + p.added }), { fit: 0, added: 0 });
              return <li key={e.ranAt} className="nums">{when(e.ranAt)}: {e.report.pages.length} pages, {t.fit} fit, {t.added} new</li>;
            })}
          </ul>
        </details>
      )}
    </section>
  );
}
