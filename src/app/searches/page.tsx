import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { CollectorSetup, NewSearchForm, SearchRowActions } from "@/components/searches/SearchControls";
import { LastLook } from "@/components/searches/LastLook";
import { mi, usd } from "@/lib/format";
import { researcher } from "@/lib/ai/researchers";
import { allResearch, getResearch } from "@/lib/ai/research-store";
import { notesOf } from "@/lib/ai/research-auto";
import { askFirst, bestAcross, ruledOut, type BestCar } from "@/lib/searches/best";
import { BOARD_MAX, type BoardCar } from "@/lib/searches/board";
import { boardPick } from "@/lib/searches/board-ai";
import { BestBoard, type AskRow, type BoardRow } from "@/components/searches/BestBoard";
import { DECISION_TEXT } from "@/lib/verdict/analyst";
import { batteryFor, batteryText } from "@/lib/deal/battery";
import { REF } from "@/lib/sources";
import { cleanTitleFrom, cleanTitleWords, reviewFound, sellerMessage, type Reviewed } from "@/lib/searches/review";
import { observation, trainPriceModel } from "@/lib/searches/price-model";
import { carName } from "@/lib/deal/market";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { zipToState } from "@/lib/geo/zip";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { matches, oneLimitPreview, type SavedSearch } from "@/lib/searches/match";
import { collectorKeyInfo, listCollectorRuns, listFound, listSearches, listTraining, vinSightings } from "@/lib/searches/store";
import { vinInfo } from "@/lib/searches/vin-info";
import { listGenRows, marketCounts } from "@/lib/market/store";
import { GENERATIONS } from "@/lib/cars/generations";
import { generationPrice, generationPrices } from "@/lib/searches/generation-price";
import { listingKey, runView } from "@/lib/searches/run-view";
import { cleanDeepList, headlineBody, withRules, type DeepShown } from "@/lib/searches/deep-result";
import { myRulesAction } from "@/app/actions/rules";
import { checkPicks } from "@/lib/searches/pick-check";
import { cleanLedger, goneText, ledgerOf } from "@/lib/searches/listed";
import { noLongerListed } from "@/lib/searches/listed-plan";
import { breaksAskFor } from "@/lib/breaks/data";
import { LastRunCard } from "@/components/searches/LastRunCard";
import { YourPc } from "@/components/agent/YourPc";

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
      <section aria-label="Your PC">
        <YourPc />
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
/** The market table's last 90 days, read once a request (each generation's asking prices). */
const genRowsOnce = cache(() => listGenRows(90));

const reviewActive = cache(async (searches: SavedSearch[]) => {
  const active = searches.filter((s) => s.active).slice(0, 5);
  if (!active.length) return [];
  // What paused searches found (the searches before My rules) counts too when the car fits an active search: the best
  // so far comes from every run since the first (Amogh 2026-12-11).
  const [rows, pausedFound] = await Promise.all([
    genRowsOnce(),
    Promise.all(searches.filter((s) => !s.active).slice(0, 10).map((s) => listFound(s.id))).then((all) => all.flatMap((f) => (f.ok ? f.value : []))),
  ]);
  // A generation with few cars in a search is judged against its own generation in the market table.
  const gen = rows.ok ? (c: Parameters<typeof generationPrice>[1]) => generationPrice(rows.value, c) : undefined;
  const can = !!(await researcher());
  const known = can ? await allResearch() : null;
  // What the listings' own pages showed when the PC re-opened them: a car taken down leaves every pick.
  const listed = await ledgerOnce();
  const branded = new Set((known ?? []).filter((x) => x.verdict !== "none").map((x) => x.vin));
  return (
    await Promise.all(
      active.map(async (s) => {
        const [own, training] = await Promise.all([listFound(s.id), listTraining(s.make, s.model)]);
        if (!own.ok) return null;
        const have = new Set(own.value.map((x) => listingKey(x.url)));
        const f = { ok: true as const, value: [...own.value, ...pausedFound.filter((x) => !have.has(listingKey(x.url)) && matches({ ...x.car, price: x.price, url: x.url }, s))] };
        // Every VIN checked like on the search's own page: its check digit, NHTSA's decode against the ad (free,
        // cached), and the same VIN listed elsewhere at another price.
        const vinList = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
        const [vins, seen] = await Promise.all([vinInfo(vinList), vinSightings(vinList)]);
        const model = training.ok ? trainPriceModel(training.value.filter((t) => (s.hybrid ? t.car.hybrid === true : t.car.hybrid !== true) && !(t.car.vin && branded.has(t.car.vin))).map((t) => observation(t.price, t.car))) : null;
        const stored = can ? await getResearch(vinList) : null;
        const reviewed = reviewFound(f.value, s, { vins, sightings: seen.ok ? seen.value : [], lastDealerRun: s.lastDealerRun, model, research: stored ? notesOf(stored) : undefined, gen, breaks: breaksAskFor, listed });
        return { search: { id: s.id, name: s.name }, reviewed, zip: s.zip };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
});

/** The collector's last 5 run reports, and his saved rules, read once a request. */
const runsOnce = cache(() => listCollectorRuns(5));
const rulesOnce = cache(() => myRulesAction());
/** The collector's ledger of re-opened listing pages, from its stored run reports (each listing's newest check). */
const ledgerOnce = cache(async () => {
  const r = await runsOnce();
  return ledgerOf(r.ok ? r.value.map((x) => cleanLedger(x.report.listed)) : []);
});

/**
 * The deep checks' answers (the full check with the price check and the free AI analyst), newest first across the
 * stored runs (the collector re-sends each for a week), with his saved rules applied again: they always win.
 */
const deepAnswers = cache(async () => {
  const [r, mine] = await Promise.all([runsOnce(), rulesOnce()]);
  const deep = new Map<string, DeepShown>();
  if (r.ok) for (const run of r.value) for (const d of cleanDeepList(run.report.deep)) if (!deep.has(d.key)) deep.set(d.key, withRules(d, mine?.rules ?? null));
  return deep;
});

/** The free AI's "which one first" (lib/searches/board), or nothing when it's busy: the board stands without it. */
async function BoardAdvice({ cars }: { cars: BoardCar[] }) {
  const pick = await boardPick(cars).catch(() => null);
  if (!pick) return null;
  const name = (id: string) => cars.find((c) => c.id === id)?.name ?? "";
  return (
    <div className="mt-3 rounded-md border border-border bg-surface-muted px-4 py-3">
      <p className="font-semibold">Go after this one first: {name(pick.first)}</p>
      <p className="mt-1 max-w-[70ch] text-[0.95rem]">{pick.why}</p>
      {pick.watch && <p className="mt-1 max-w-[70ch] text-[0.95rem]"><span className="font-semibold">Before paying:</span> {pick.watch}</p>}
      {pick.notes.length > 0 && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">And the others</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {pick.notes.map((n) => <li key={n.id}><span className="font-semibold">{name(n.id)}:</span> {n.text}</li>)}
          </ul>
        </details>
      )}
      <p className="mt-2 text-xs text-muted">Written by a free AI model from the facts below; code checked every number against them.</p>
    </div>
  );
}

async function BestForYou({ searches }: { searches: SavedSearch[] }) {
  const [items, deep] = await Promise.all([reviewActive(searches), deepAnswers()]);
  if (!items.length) return null;
  const deepOf = (r: Reviewed) => [r.url, ...r.alsoOn.map((a) => a.url)].map((u) => deep.get(listingKey(u))).find(Boolean);
  const best = bestAcross(items, 8, deepOf);
  const out = ruledOut(items, deepOf);
  const asks = askFirst(items);
  const gone = noLongerListed(items);
  if (!best.length && !out.length && !asks.length && !gone.length) return null;
  // The best within 400 miles of the search's ZIP that aren't on the board already: a car you can go and see.
  const NEAR = 400;
  const near = bestAcross(
    items.map((i) => {
      const home = i.zip ? zipPoint(i.zip) : null;
      return { ...i, reviewed: home ? i.reviewed.filter((r) => r.car.lat != null && r.car.lng != null && milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) <= NEAR) : [] };
    }),
    3,
    deepOf,
  ).filter((n) => !best.some((b) => b.r.url === n.r.url));
  const zipOf = new Map(items.map((i) => [i.search.id, i.zip]));
  const facts = (x: Pick<BestCar, "search" | "r">) => {
    const { search, r } = x;
    const zip = zipOf.get(search.id) ?? null;
    const state = zip ? zipToState(zip) : null;
    const total = state && r.car.year ? Math.round(outTheDoor({ state, price: r.price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total) : null;
    const home = zip ? zipPoint(zip) : null;
    const away = home && r.car.lat != null && r.car.lng != null ? milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) : null;
    const place = [r.car.city, r.car.state].filter(Boolean).join(", ");
    const under = r.below != null && r.below > 0 ? `about ${usd(r.below)} under a typical price for its year and miles` : r.below != null && r.below < 0 ? `about ${usd(-r.below)} over a typical price for its year and miles` : null;
    const b = batteryFor(r.car);
    return { total, state, away, place, under, battery: b ? { text: batteryText(b), href: REF[b.term.source].href } : null };
  };
  const rowOf = (x: BestCar): BoardRow => {
    const { search, r, verified, done, left, deep: d } = x;
    const f = facts(x);
    const miles = r.car.miles != null ? `${mi(r.car.miles)}${r.perYear != null ? ` (${r.perYear.toLocaleString("en-US")} a year)` : ""}` : "miles not shown";
    const where = [f.place, f.away != null ? aboutMiles(f.away) + " away" : null].filter(Boolean).join(", ");
    return {
      key: `${search.id}:${r.id}`,
      name: carName(r.car) || "This car",
      money: usd(f.total ?? r.cost),
      moneyNote: f.total ? `out the door in ${f.state}` : "price + fee",
      meta: [miles, where, f.under, r.car.dealerSigns ? `sells like a dealer (${r.car.dealerSigns})` : null].filter(Boolean).join("; "),
      verified,
      titleTag: ((w) => w[0].toUpperCase() + w.slice(1))(cleanTitleWords(cleanTitleFrom(r))),
      deep: d ? { label: DECISION_TEXT[d.decision], good: d.decision === "strong", body: [headlineBody(d), d.money?.label ? `VIN price check: ${d.money.label.toLowerCase()}, fair ${usd(d.money.low)} to ${usd(d.money.high)}.` : ""].filter(Boolean).join(" ") } : null,
      done,
      left,
      battery: f.battery,
      search: { name: search.name, href: `/searches/${search.id}` },
      url: r.url,
      report: r.dealerReport ? { url: r.dealerReport.url, label: r.dealerReport.label } : null,
      listedNote: r.listedNote ?? null,
    };
  };
  // The best-priced cars that only lack a VIN, with the message asking the seller for it and the title.
  const askRows: AskRow[] = asks.map((x) => {
    const { search, r } = x;
    const f = facts(x);
    const miles = r.car.miles != null ? mi(r.car.miles) : "miles not shown";
    const where = [f.place, f.away != null ? aboutMiles(f.away) + " away" : null].filter(Boolean).join(", ");
    const otdAt = (price: number) =>
      f.state && r.car.year ? Math.round(outTheDoor({ state: f.state, price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total) : null;
    return {
      key: `${search.id}:${r.id}`,
      id: r.id,
      track: r.track ?? null,
      name: carName(r.car) || "This car",
      money: usd(r.price),
      meta: [miles, where, f.under].filter(Boolean).join("; "),
      titleFirst: r.titleRisk,
      message: sellerMessage(r, items.find((i) => i.search.id === search.id)?.reviewed ?? [], otdAt),
      url: r.url,
    };
  });
  // The facts the free AI weighs to say which one first: the same ones the board shows, numbers as written.
  const boardCars: BoardCar[] = [...best, ...near].slice(0, BOARD_MAX).map((x, i) => {
    const f = facts(x);
    const d = x.deep;
    return {
      id: `c${i + 1}`,
      name: `${carName(x.r.car) || "car"}${f.place ? ` in ${f.place}` : ""}`,
      verified: x.verified,
      title: cleanTitleWords(cleanTitleFrom(x.r)),
      facts: [
        f.total ? `${usd(f.total)} out the door in ${f.state} (asking ${usd(x.r.price)})` : `asking ${usd(x.r.price)}`,
        x.r.car.miles != null ? `${mi(x.r.car.miles)}${x.r.perYear != null ? `, ${x.r.perYear.toLocaleString("en-US")} miles a year` : ""}` : "miles not shown",
        f.away != null ? `${aboutMiles(f.away)} from the buyer` : "distance from the buyer not known",
        x.r.car.dealerSigns ? `listed as a private sale but sells like a dealer (${x.r.car.dealerSigns})` : x.r.car.seller === "private" ? "private seller" : "dealer",
        f.under ?? "no typical price to compare with",
        ...(f.battery ? [f.battery.text] : []),
        ...x.done.map((t) => `checked: ${t}`),
        ...(x.left.length ? [`not checked yet: ${x.left.join("; ")}`] : []),
        ...(d ? [`deep check: ${DECISION_TEXT[d.decision]}. ${headlineBody(d)}`, ...(d.money ? [`VIN price check: ${d.money.label ?? "no label"}, fair ${usd(d.money.low)} to ${usd(d.money.high)}, most likely ${usd(d.money.likely)}`] : []), ...d.reasons.slice(0, 3)] : []),
      ].map((t) => t.slice(0, 300)),
    };
  });
  const firstSeen = items.flatMap((i) => i.reviewed.map((r) => r.firstSeen)).sort()[0];
  const since = firstSeen ? new Date(firstSeen).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) : null;
  const considered = new Set(items.flatMap((i) => i.reviewed.map((r) => listingKey(r.url)))).size;
  return (
    <BestBoard
      since={since}
      considered={considered}
      rows={best.map(rowOf)}
      ask={askRows}
      near={near.map(rowOf)}
      ruledOut={out.map((x) => ({ key: x.deep.key, name: `${carName(x.r.car) || "This car"}, ${usd(x.r.price)}`, why: headlineBody(x.deep) || x.deep.reasons[0] || "the deep check said skip", url: x.r.url }))}
      gone={gone.map(({ search, r }) => ({ key: `${search.id}:${r.id}`, name: carName(r.car) || "This car", money: usd(r.price), when: goneText(r.gone!), url: r.gone!.url, urls: [r.url, ...r.alsoOn.map((a) => a.url)] }))}
      advice={
        boardCars.length >= 2 ? (
          <Suspense fallback={<p className="mt-3 text-sm text-muted">Comparing the top cars…</p>}>
            <BoardAdvice cars={boardCars} />
          </Suspense>
        ) : null
      }
    />
  );
}

/**
 * The PC collector's last runs (Amogh, 2026-12-09: shown automatically, not on request). Every listing the newest run
 * matched is checked like on its search's page and sorted (lib/searches/run-view; Amogh 2026-12-10: the raw list of
 * links named "$1,000", the same car three times, no VIN or accident check, was useless); the cars that get through
 * then get VinVerdict's full free check (lib/searches/pick-check), and a serious finding there moves a car out.
 * Laid out by components/searches/LastRunCard. The phone's note links here (#last-run).
 */
async function LastRuns({ searches }: { searches: SavedSearch[] }) {
  const [r, m, checked, genRows, deep] = await Promise.all([runsOnce(), marketCounts(), reviewActive(searches), genRowsOnce(), deepAnswers()]);
  if (!r.ok) return r.reason === "not-set-up" ? <p className="text-sm text-muted">The collector&apos;s run reports appear here once supabase/migrations/20261209_collector_runs.sql has been run in Supabase.</p> : null;
  if (!r.value.length) return null;
  const [last, ...earlier] = r.value;
  const reviewed = checked.flatMap((i) => i.reviewed);
  const first = runView(last.report.fits, reviewed);
  const picks = [...first.worth, ...first.askTitle].map((c) => c.r!);
  const zip = searches.find((s) => s.active && s.zip)?.zip ?? null;
  const checks = await checkPicks(picks, zip);
  const serious = new Map([...checks].filter(([, c]) => c.serious.length).map(([url, c]) => [url, c.serious]));
  const view = serious.size ? runView(last.report.fits, reviewed, serious) : first;
  const market =
    m.ok && m.value.some((x) => x.total > 0)
      ? `Comparison data kept: ${m.value.map((x) => `${x.label} ${x.total.toLocaleString("en-US")} (${x.cleanWords.toLocaleString("en-US")} say clean title)`).join(", ")}.`
      : null;
  // The closest calls' messages to the seller (asking for the VIN and the title), with out the door in the buyer's state.
  const state = zip ? zipToState(zip) : null;
  const otdAt = (price: number, r: (typeof reviewed)[number]) =>
    state && r.car.year ? Math.round(outTheDoor({ state, price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total) : null;
  const messages = new Map(
    view.closest.map((c) => {
      const r = c.r!;
      return [r.url, sellerMessage(r, reviewed.filter((x) => x.searchId === r.searchId), (p) => otdAt(p, r))];
    }),
  );
  // Each generation the active searches cover, and each pick against its own generation at similar miles.
  const rows = genRows.ok ? genRows.value : [];
  const active = searches.filter((s) => s.active);
  const gens = GENERATIONS.filter((g) => active.some((s) => s.hybrid !== false && s.make.toLowerCase() === g.make.toLowerCase() && s.model.toLowerCase() === g.model.toLowerCase() && s.minYear <= (g.to ?? 9999) && s.maxYear >= g.from));
  const strip = genRows.ok ? generationPrices(rows, gens) : [];
  const genOf = new Map([...view.worth, ...view.askTitle].map((c) => [c.r!.url, generationPrice(rows, { ...c.r!.car, url: c.r!.url, vin: c.r!.vin ?? c.r!.car.vin })]));
  // "Why didn't this match?": a just-outside car with the one limit of its own search that would let it in (a preview).
  const previews = new Map(
    (view.left.find((g) => g.reason === "outside")?.cars ?? []).flatMap((c) => {
      const s = c.r && searches.find((x) => x.id === c.r!.searchId);
      const p = s ? oneLimitPreview({ ...c.r!.car, price: c.r!.price }, s) : null;
      return p ? [[c.r!.url, p.text] as const] : [];
    }),
  );
  return <LastRunCard ranAt={last.ranAt} ago={ago(last.ranAt)} run={last.report} view={view} checks={checks} messages={messages} earlier={earlier} market={market} gens={genOf} strip={strip} deep={deep} previews={previews} />;
}
