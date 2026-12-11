import Link from "next/link";
import type { ReactNode } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { carName } from "@/lib/deal/market";
import { mi, usd } from "@/lib/format";
import type { CollectorRun } from "@/lib/searches/collector-run";
import type { PickCheck } from "@/lib/searches/pick-check";
import { cleanTitleFrom, SEARCH_TIER_TEXT } from "@/lib/searches/review";
import { LEFT_TEXT, runCarText, type RunCar, type RunView } from "@/lib/searches/run-view";

/**
 * The collector's last run, for Amogh (2026-12-10: "make it look good and easy to read"): the picks first, each with
 * VinVerdict's full free check laid out as one row per question (VIN, title, accidents, price, the listing, recalls,
 * safety, battery), what's still to do, and its actions; the cars left out folded away, grouped by why; the run's
 * pages and earlier runs last. Server-rendered, no client code.
 */

type Tone = "good" | "ask" | "bad" | "info";
const TONE_TEXT: Record<Tone, string> = { good: "text-good", ask: "text-warn", bad: "text-bad", info: "text-muted" };
const TONE_LABEL: Record<Tone, string> = { good: "Passed", ask: "To check", bad: "Problem", info: "For your information" };

/** One drawn mark per tone (same 1.75 stroke, 16px), with its meaning for screen readers: never color alone. */
function Mark({ tone }: { tone: Tone }) {
  const path = {
    good: <path d="M3.5 8.5l3 3 6-7" />,
    ask: <><circle cx="8" cy="8" r="6" /><path d="M8 4.75v4M8 11.1v.15" /></>,
    bad: <><path d="M8 1.75l6.5 11.5h-13z" /><path d="M8 6.25v3.25M8 11.4v.1" /></>,
    info: <><circle cx="8" cy="8" r="6" /><path d="M8 7.5v3.75M8 4.9v.1" /></>,
  }[tone];
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={`mt-[3px] shrink-0 ${TONE_TEXT[tone]}`} role="img" aria-label={TONE_LABEL[tone]}>
      {path}
    </svg>
  );
}

function Row({ label, tone, children }: { label: string; tone: Tone; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[7.5rem_1fr]">
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd className="flex gap-2 text-[0.95rem] leading-snug">
        <Mark tone={tone} />
        <span>{children}</span>
      </dd>
    </div>
  );
}

const Source = ({ href, children }: { href: string; children: ReactNode }) => (
  <>
    {" "}
    <ExternalLink href={href} className="link text-sm">{children}</ExternalLink>
  </>
);

const TITLE_FROM = { you: "Clean, from your history check", carfax: "Clean, from Carfax (through the dealer's feed)", listing: "Clean title stated in the ad (the ad's word, not a history report)" } as const;

function Pick({ c, check, askTitle }: { c: RunCar; check: PickCheck | undefined; askTitle: boolean }) {
  const r = c.r!;
  const car = r.car;
  const vin = r.vin ?? car.vin;
  const title = cleanTitleFrom(r);
  const history = r.track?.history === "clean";
  const place = [car.city, car.state].filter(Boolean).join(", ");
  const todo = [askTitle ? "Ask the seller whether the title is clean, in their name, with no loan on it" : null, history ? null : "Get a history report for this VIN (Carfax or AutoCheck): accidents, owners, title", check?.recalls?.count ? "Check this VIN's open recalls on NHTSA" : null, "Have a mechanic look it over before paying"].filter((x): x is string => !!x);
  return (
    <article className="border-t border-border pt-5 first:border-t-0 first:pt-0">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm text-muted">
            {r.tier && <span className={`tag mr-2 ${r.tier === "great" || r.tier === "good" ? "bg-good-soft text-good" : "bg-surface-muted text-foreground"}`}>{SEARCH_TIER_TEXT[r.tier]}</span>}
            {c.fit.where}, for {c.fit.search || "your search"}
          </p>
          <h4 className="mt-1 text-xl font-semibold tracking-[-0.015em] [text-wrap:balance]">{carName(car) || c.fit.label}</h4>
          <p className="nums mt-0.5 text-[0.95rem] text-muted">
            {car.miles != null ? mi(car.miles) : "Miles not shown"}
            {r.perYear != null ? ` (${r.perYear.toLocaleString("en-US")} a year)` : ""}
            {place ? `, ${place}` : ""}
            {check?.away != null ? `, about ${check.away.toLocaleString("en-US")} miles from you` : ""}
          </p>
        </div>
        <div className="nums text-left sm:text-right">
          <p className="text-2xl font-bold tracking-[-0.02em]">{usd(r.price)}</p>
          <p className="text-sm text-muted">{check?.total ? `${usd(check.total.amount)} out the door in ${check.total.state}` : car.fee?.amount ? `plus a ${usd(car.fee.amount)} fee` : "asking price"}</p>
        </div>
      </header>

      <dl className="mt-3 divide-y divide-border border-y border-border">
        <Row label="VIN" tone="good">
          <span className="nums [overflow-wrap:anywhere]">{vin}</span> is the car in the ad (NHTSA){check?.decoded ? `: ${check.decoded}` : ""}
        </Row>
        <Row label="Title" tone={title === "you" || title === "carfax" ? "good" : title ? "info" : "ask"}>
          {title ? TITLE_FROM[title] : "Not stated in the ad, and nothing on record: ask before going"}
        </Row>
        <Row label="Accidents" tone={history ? "good" : "info"}>
          {history ? "None, from your history check" : "None mentioned in the ad or the listing feeds. That isn't proof of none: the history report settles it"}
        </Row>
        <Row label="Price" tone={r.tier === "great" || r.tier === "good" ? "good" : "info"}>
          {r.below != null && r.below > 0
            ? `About ${usd(r.below)} under a typical price for a ${car.year ?? "car"} with its miles`
            : r.below != null
              ? `About ${usd(-r.below)} over a typical price for its year and miles`
              : "No typical price for it yet (too few similar cars)"}
          {r.tier ? ` (${SEARCH_TIER_TEXT[r.tier].toLowerCase()} among what your search found)` : ""}
        </Row>
        <Row label="The listing" tone={check?.ask.length ? "ask" : check ? "good" : "info"}>
          {!check ? "Not checked this time" : check.ask.length ? `Ask about: ${check.ask.join("; ")}` : "No scam signs in its words (VinVerdict's scam rules)"}
        </Row>
        {check?.recalls && (
          <Row label="Recalls" tone={check.recalls.parkIt ? "bad" : check.recalls.count ? "ask" : "good"}>
            {check.recalls.count
              ? `${check.recalls.count} recall${check.recalls.count === 1 ? "" : "s"} for the ${car.year} model year${check.recalls.parkIt ? ", one says to park it until it's fixed" : ""}: check which are still open on this VIN`
              : `No recalls for the ${car.year} model year`}
            <Source href={check.recalls.href}>NHTSA</Source>
          </Row>
        )}
        {(check?.stars || check?.complaints != null) && (
          <Row label="Safety" tone="info">
            {[check.stars ? `${check.stars.label} overall crash rating` : null, check.complaints != null ? `${check.complaints.toLocaleString("en-US")} owner complaints for the model year` : null].filter(Boolean).join("; ")}
            <Source href={check.stars?.href ?? check.recalls?.href ?? "https://www.nhtsa.gov/ratings"}>NHTSA</Source>
          </Row>
        )}
        {check?.battery && (
          <Row label="Hybrid battery" tone={check.battery.over ? "ask" : "good"}>
            {check.battery.text}
            <Source href={check.battery.href}>warranty terms</Source>
          </Row>
        )}
      </dl>

      <div className="mt-3">
        <p className="text-sm font-semibold">Still to do</p>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-[0.95rem]">
          {todo.map((t) => <li key={t}>{t}</li>)}
        </ol>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <ExternalLink href={c.fit.url} className="btn btn-primary">Open the listing</ExternalLink>
        {check && <a href={check.href} className="btn btn-secondary">Full VinVerdict check</a>}
        <Link href={`/searches/${r.searchId}`} className="btn btn-secondary">See it in its search</Link>
      </div>
    </article>
  );
}

/** A car left out, on one line: what it is, why (when there's more to say than its group's heading), its link. */
function LeftRow({ c, why }: { c: RunCar; why: string }) {
  const vin = c.r ? (c.r.vin ?? c.r.car.vin) : null;
  const more = [why, vin && !why.includes(vin) ? `VIN ${vin}` : null].filter(Boolean).join(". ");
  return (
    <li className="py-2 sm:flex sm:items-baseline sm:justify-between sm:gap-x-4">
      <div className="min-w-0 flex-1">
        <p className="nums text-[0.95rem] [overflow-wrap:anywhere]">{runCarText(c)}</p>
        {more && <p className="text-sm text-muted [overflow-wrap:anywhere]">{more}</p>}
      </div>
      <ExternalLink href={c.fit.url} className="link mt-0.5 inline-block shrink-0 text-sm sm:mt-0">Listing on {c.fit.where.split(" ")[0] || "the site"}</ExternalLink>
    </li>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function LastRunCard({ ranAt, run, view, checks, earlier, market }: {
  ranAt: string;
  run: CollectorRun;
  view: RunView;
  checks: Map<string, PickCheck>;
  earlier: { ranAt: string; report: CollectorRun }[];
  market: string | null;
}) {
  const leftOut = view.left.reduce((n, g) => n + g.cars.length, 0);
  const cars = view.worth.length + view.askTitle.length + leftOut;
  const read = run.pages.reduce((n, p) => n + p.read, 0);
  return (
    <section id="last-run" className="card scroll-mt-20">
      <h2 className="text-xl font-semibold">Last collector run</h2>
      <p className="nums mt-1 text-sm text-muted">
        {when(ranAt)} Eastern. {run.pages.length} pages searched, {read.toLocaleString("en-US")} listings read, {cars} different car{cars === 1 ? "" : "s"} matched your searches&apos; filters
        {view.repeats ? ` (and ${view.repeats} repeats of the same cars)` : ""}.
      </p>
      <p className="nums mt-3 text-[1.05rem]">
        <strong>{view.worth.length}</strong> worth a look{view.askTitle.length ? <>, <strong>{view.askTitle.length}</strong> to ask about the title first</> : null}, <strong>{leftOut}</strong> left out.
      </p>
      <p className="text-sm text-muted">
        A car gets through only with a VIN that NHTSA confirms is the car in the ad, no accident mentioned, a believable price, no serious warning and a clean title on record. Each one
        then gets VinVerdict&apos;s full free check.
      </p>

      <div className="mt-5 space-y-6">
        {view.worth.length ? (
          view.worth.map((c) => <Pick key={c.fit.url} c={c} check={checks.get(c.r!.url)} askTitle={false} />)
        ) : (
          <p className="rounded-md bg-surface-muted px-4 py-3 text-[0.95rem]">No car this run passed every check. Why each was left out is below.</p>
        )}
      </div>

      {view.askTitle.length > 0 && (
        <>
          <h3 className="mt-8 text-lg font-semibold">Passed the checks, but ask about the title first</h3>
          <p className="text-sm text-muted">The ad doesn&apos;t say the title is clean and nothing on record does.</p>
          <div className="mt-4 space-y-6">
            {view.askTitle.map((c) => <Pick key={c.fit.url} c={c} check={checks.get(c.r!.url)} askTitle />)}
          </div>
        </>
      )}

      {view.left.length > 0 && (
        <details className="group mt-8 border-t border-border pt-4">
          <summary className="cursor-pointer list-none">
            <span className="font-semibold">Left out ({leftOut})</span>
            <span className="ml-2 text-sm text-accent group-open:hidden">Show why</span>
            <span className="mt-0.5 block text-sm text-muted">
              {view.left.map((g) => `${LEFT_TEXT[g.reason].split(" (")[0]} (${g.cars.length})`).join(", ")}
            </span>
          </summary>
          <div className="mt-4 space-y-5">
            {view.left.map((g) => (
              <div key={g.reason}>
                <h4 className="text-[0.95rem] font-semibold">
                  {LEFT_TEXT[g.reason]} <span className="nums font-normal text-muted">({g.cars.length})</span>
                </h4>
                <ul className="mt-1 divide-y divide-border">{g.cars.map((c) => <LeftRow key={c.fit.url} c={c} why={c.why === LEFT_TEXT[g.reason] ? "" : c.why} />)}</ul>
              </div>
            ))}
          </div>
        </details>
      )}

      <div className="mt-6 space-y-2 border-t border-border pt-4 text-sm">
        {market && <p className="nums text-muted">{market} <Link href="/searches/market" className="link">See every listing kept</Link></p>}
        <details>
          <summary className="cursor-pointer text-muted hover:text-foreground">Every page searched ({run.pages.length})</summary>
          <ul className="mt-2 space-y-0.5">
            {run.pages.map((pg, i) => (
              <li key={i} className="nums [overflow-wrap:anywhere]">
                {pg.url ? <ExternalLink href={pg.url} className="link">{pg.where}</ExternalLink> : pg.where}: {pg.read} read, {pg.fit} matched the filters, {pg.added} new <span className="text-muted">({pg.search})</span>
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
