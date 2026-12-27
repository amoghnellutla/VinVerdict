import Link from "next/link";
import { ExternalLink } from "@/components/ExternalLink";
import { generationOf, generationText, type Generation } from "@/lib/cars/generations";
import { usd } from "@/lib/format";
import { loggedOutPage, type CollectorRun } from "@/lib/searches/collector-run";
import type { GenPrice } from "@/lib/searches/generation-price";
import { backed, runCounts, runFunnel, runSentence, type RunCar, type RunView } from "@/lib/searches/run-view";
import { HELD_HREF } from "./BestBoard";

export type GenStrip = { gen: Generation; price: GenPrice | null; n: number }[];

/**
 * The collector's last run in numbers: what it read, how many cars got through each check, and the pages that read
 * nothing. It names no car and calls none a deal (the owner, 2026-12-26: only Best so far recommends): the cars it
 * found, each with what holds it, are on the held page (components/searches/RunFound).
 */

/** Each generation in the active searches: what its clean-title listings ask, and what this run found of it. */
function Generations({ rows, view }: { rows: GenStrip; view: RunView }) {
  const all = [...view.worth, ...view.askTitle, ...view.left.flatMap((g) => g.cars)];
  const count = (gen: Generation, cars: RunCar[]) => cars.filter((c) => c.r && generationOf(c.r.car.make, c.r.car.model, c.r.car.year) === gen).length;
  return (
    <details className="mt-6 border-t border-border pt-4">
      <summary className="cursor-pointer font-semibold">Typical asking prices by generation</summary>
      <p className="mt-1 text-sm text-muted">Asking prices of listings saying clean title, last 90 days, any miles (the middle half).</p>
      <ul className="nums mt-2 divide-y divide-border border-y border-border text-sm">
        <li className="hidden gap-x-4 py-1.5 text-muted sm:grid sm:grid-cols-[minmax(0,1fr)_12rem_6rem_7rem]" aria-hidden="true">
          <span>Generation</span>
          <span>Typical asking</span>
          <span className="text-right">This run: matched</span>
          <span className="text-right">Passed the free checks</span>
        </li>
        {rows.map(({ gen, price, n }) => (
          <li key={`${gen.make}${gen.name}`} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,1fr)_12rem_6rem_7rem]">
            <span className="font-semibold sm:font-normal">{generationText(gen)}</span>
            <span>
              <span className="sm:hidden">Typical asking: </span>
              {price ? (
                <>
                  {usd(price.low)}–{usd(price.high)}
                  <span className="text-muted sm:block"> ({price.n} listings{price.assumption ? ", a rough guide" : ""})</span>
                </>
              ) : (
                <span className="text-muted">not enough listings yet ({n})</span>
              )}
            </span>
            <span className="sm:text-right"><span className="sm:hidden">This run: </span>{count(gen, all)}<span className="sm:hidden"> matched</span></span>
            <span className="sm:text-right">{count(gen, [...view.worth, ...view.askTitle])}<span className="sm:hidden"> passed the free checks</span></span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The run as steps: each bar is the share of the cars that matched the filters still in at that step. */
function Funnel({ steps }: { steps: { label: string; n: number }[] }) {
  const [read, matched, ...rest] = steps;
  const base = Math.max(1, matched.n);
  return (
    <div className="mt-2">
      <p className="sr-only">{read.n.toLocaleString("en-US")} listings read; then, one check at a time:</p>
      <ol className="space-y-1.5">
        {[matched, ...rest].map((s, i) => (
          <li key={s.label} className="grid grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-x-3 sm:grid-cols-[16rem_minmax(0,1fr)_2.5rem]">
            <span className={`text-sm ${i === 0 ? "text-muted" : ""}`}>{s.label}</span>
            <span className="col-span-2 row-start-2 h-2 overflow-hidden rounded-full bg-surface-muted sm:col-span-1 sm:row-start-auto" aria-hidden="true">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${s.n ? Math.max(2, (s.n / base) * 100) : 0}%` }} />
            </span>
            <span className="nums col-start-2 row-start-1 text-right text-sm font-semibold sm:col-start-auto sm:row-start-auto">{s.n}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export function LastRunCard({ ranAt, ago, run, view, earlier, market, strip }: {
  ranAt: string;
  /** "3 hours ago" (worked out by the page, which renders per request). */
  ago: string;
  run: CollectorRun;
  view: RunView;
  earlier: { ranAt: string; report: CollectorRun }[];
  market: string | null;
  strip: GenStrip;
}) {
  const read = run.pages.reduce((n, p) => n + p.read, 0);
  // One outcome per car, and pages, cards, listings and cars apart (overnight brief AS-04: why the search looks empty).
  const counts = runCounts(run, view);
  const incomplete = counts.pages > 0 && counts.failed === counts.pages;
  const onBoard = backed(view).length;
  const steps = runFunnel(view, read);
  const matched = steps[1].n;
  // Pages that read nothing or failed: Facebook logged out, a site blocking the PC, a changed page.
  // A site's bot check (the collector says so, and skips that site's other pages for the run) is told apart: logging in
  // again doesn't help there.
  const walled = run.pages.filter((p) => p.error && /bot check/i.test(p.error));
  const SITE_NAME: Record<string, string> = { autotempest: "AutoTempest", autotrader: "Autotrader", truecar: "TrueCar", carvana: "Carvana", offerup: "OfferUp", carmax: "CarMax", autolist: "Autolist" };
  const wallSites = [...new Set(walled.map((p) => {
    const [kind, site] = p.where.split(" ");
    return kind === "Web" && site ? SITE_NAME[site] ?? site : kind;
  }))];
  // Facebook logged out in the collector's browser: its pages read, but only the first 24 listings each (Dec 15).
  const loggedOut = run.pages.filter(loggedOutPage);
  const trouble = run.pages.filter((p) => (p.error || p.read === 0) && !walled.includes(p) && !loggedOut.includes(p));
  return (
    <section id="last-run" className="card scroll-mt-20">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-xl font-semibold">Last collector run</h2>
        <p className="nums text-sm text-muted">
          {ago}, {when(ranAt)} Eastern
        </p>
      </div>
      {/* Every page failed: the run read nothing, which says nothing about what's for sale (never "no deals"). */}
      {incomplete && (
        <p className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-[0.95rem] text-foreground">
          <strong>{runSentence(counts)}</strong>
          {earlier[0] ? ` The run before it, ${when(earlier[0].ranAt)} Eastern, is under Earlier runs. Cars found before still count.` : " Cars found before still count."}
        </p>
      )}
      {!incomplete && <p className="nums mt-1 text-[0.95rem]">
        {read.toLocaleString("en-US")} listings read on {run.pages.length} pages; {matched} different car{matched === 1 ? "" : "s"} matched your filters, {onBoard || "none"} of them on Best so far.
      </p>}
      {!incomplete && counts.cars > 0 && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">{runSentence(counts)}</summary>
          <ul className="nums mt-1 space-y-0.5 pl-5 list-disc">
            <li>{counts.fit.toLocaleString("en-US")} fit your search and passed the free checks, which alone don&apos;t make a pick</li>
            <li>{counts.evidence.toLocaleString("en-US")} need something first (the VIN, the title on record, NHTSA&apos;s answer)</li>
            <li>{counts.out.toLocaleString("en-US")} outside your limits or with a serious finding</li>
            <li>{counts.passed.toLocaleString("en-US")} you marked not interested</li>
          </ul>
          <p className="nums mt-1 text-muted">
            Each car counts once. {counts.cards.toLocaleString("en-US")} listing cards read on {counts.pages.toLocaleString("en-US")} page{counts.pages === 1 ? "" : "s"}
            {counts.failed ? ` (${counts.failed} couldn't be read)` : ""}; {counts.offers.toLocaleString("en-US")} listing{counts.offers === 1 ? "" : "s"} fit, which are {counts.cars.toLocaleString("en-US")} different car{counts.cars === 1 ? "" : "s"}
            {counts.repeats ? ` (${counts.repeats.toLocaleString("en-US")} were a car already counted: the same car on another page, site or search)` : ""}.
          </p>
        </details>
      )}
      {trouble.length > 0 && (
        <p className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-sm text-foreground">
          <strong>{trouble.length} page{trouble.length === 1 ? "" : "s"} read nothing</strong> ({trouble.slice(0, 4).map((p) => p.where).join(", ")}{trouble.length > 4 ? ` and ${trouble.length - 4} more` : ""}
          {trouble.find((p) => p.error) ? `; for example: ${trouble.find((p) => p.error)!.error}` : ""}).
          {/* Facebook is read logged out on purpose: a Facebook page that showed nothing asked to log in, and waits for the next run. */}
          {trouble.some((p) => p.where.startsWith("Facebook") && !p.error) ? " A Facebook page that shows nothing asked to log in: it is read logged out on purpose, and tried again next run." : ""}
        </p>
      )}
      {loggedOut.length > 0 && (
        <p className="mt-2 text-sm text-muted">
          Facebook is read without logging in, so no Facebook account is at risk: {loggedOut.length === 1 ? "its page" : `each of its ${loggedOut.length} pages`} showed its first 24 listings.
        </p>
      )}
      {wallSites.length > 0 && (
        <p className="mt-2 text-sm text-muted">
          {wallSites.join(", ")} showed a bot check instead of listings, so the collector left {wallSites.length === 1 ? "that site" : "those sites"} for the next run. Nothing to do: big sites do this at times.
        </p>
      )}

      {!incomplete && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">How the run narrowed it down{view.repeats ? ` (${view.repeats} repeat listings merged)` : ""}</summary>
          <Funnel steps={steps} />
        </details>
      )}

      {counts.cars > onBoard && (
        <p className="mt-3 text-sm">
          <Link href={`${HELD_HREF}#run-found`} className="link">What the run found, and why each car was held</Link>
        </p>
      )}

      {strip.length > 0 && <Generations rows={strip} view={view} />}

      <div className="mt-6 space-y-2 border-t border-border pt-4 text-sm">
        {market && <p className="nums text-muted">{market} <Link href="/searches/market" className="link">See every listing kept</Link></p>}
        <details>
          <summary className="cursor-pointer text-muted hover:text-foreground">Every page searched ({run.pages.length})</summary>
          <ul className="mt-2 space-y-0.5">
            {run.pages.map((pg, i) => (
              <li key={i} className="nums [overflow-wrap:anywhere]">
                {pg.url ? <ExternalLink href={pg.url} className="link">{pg.where}</ExternalLink> : pg.where}: {pg.read} read, {pg.fit} matched the filters, {pg.added} new
                {pg.error ? <span className="text-warn"> ({pg.error})</span> : null} <span className="text-muted">({pg.search})</span>
              </li>
            ))}
          </ul>
        </details>
        {earlier.length > 0 && (
          <details>
            <summary className="cursor-pointer text-muted hover:text-foreground">Earlier runs</summary>
            <ul className="mt-2 space-y-0.5 text-muted">
              {earlier.map((e) => {
                const t = e.report.pages.reduce((a, p) => ({ read: a.read + p.read, added: a.added + p.added }), { read: 0, added: 0 });
                return <li key={e.ranAt} className="nums">{when(e.ranAt)}: {e.report.pages.length} pages, {t.read.toLocaleString("en-US")} listings read, {t.added} new</li>;
              })}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
