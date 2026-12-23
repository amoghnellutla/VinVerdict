import Link from "next/link";
import type { ReactNode } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { carName } from "@/lib/deal/market";
import { generationOf, generationText, type Generation } from "@/lib/cars/generations";
import { genCompare, genPlace, genPriceText, type GenPrice } from "@/lib/searches/generation-price";

import { mi, usd } from "@/lib/format";
import { loggedOutPage, type CollectorRun } from "@/lib/searches/collector-run";
import type { PickCheck } from "@/lib/searches/pick-check";
import { cleanTitleFrom, SEARCH_TIER_TEXT } from "@/lib/searches/review";
import { LEFT_TEXT, listingKey, runCarText, runCounts, runFunnel, runSentence, type RunCar, type RunView } from "@/lib/searches/run-view";
import type { DeepShown } from "@/lib/searches/deep-result";
import { DeepAnswer, Mark, Source, type Tone } from "./DeepAnswer";
import type { Decision } from "@/lib/verdict/analyst";
import { CopyButton } from "@/components/CopyButton";
import { LeftChips, NotInterested, type ChipGroup } from "./RunControls";

export type GenStrip = { gen: Generation; price: GenPrice | null; n: number }[];

/**
 * The collector's last run, for Amogh (2026-12-10: "make it look good and easy to read"): the picks first, each with
 * VinVerdict's full free check laid out as one row per question (VIN, title, accidents, price, the listing, recalls,
 * safety, battery), what's still to do, and its actions. Above them the run as a funnel (how many cars got through
 * each check) and a warning when pages read nothing; below them the closest calls (only the VIN missing, with a
 * ready message for the seller) and the cars left out as reason chips. Server-rendered, with two small client
 * controls (RunControls: Not interested, the chips).
 */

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

const DECISION_RANK: Record<Decision, number> = { strong: 0, "closer-look": 1, skip: 3 };

/** A pick's deep check, by its listing or the same car's other listings. */
const deepOf = (deep: Map<string, DeepShown>, c: RunCar) => (c.r ? [c.r.url, ...c.r.alsoOn.map((a) => a.url)].map((u) => deep.get(listingKey(u))).find(Boolean) : undefined);

const TITLE_FROM = { you: "Clean, from your history check", carfax: "Clean, from Carfax (through the dealer's feed)", listing: "Clean title stated in the ad (the ad's word, not a history report)" } as const;

function Pick({ c, check, askTitle, gen, deep }: { c: RunCar; check: PickCheck | undefined; askTitle: boolean; gen: GenPrice | null | undefined; deep?: DeepShown }) {
  const r = c.r!;
  const car = r.car;
  const vin = r.vin ?? car.vin;
  const title = cleanTitleFrom(r);
  const history = r.track?.history === "clean";
  const place = [car.city, car.state].filter(Boolean).join(", ");
  const basic = [askTitle ? "Ask the seller whether the title is clean, in their name, with no loan on it" : null, history ? null : "Get a history report for this VIN (Carfax or AutoCheck): accidents, owners, title", check?.recalls?.count ? "Check this VIN's open recalls on NHTSA" : null, "Have a mechanic look it over before paying"].filter((x): x is string => !!x);
  // The deep check's to-dos first; a basic one that says the same thing ("Get a history report for this VIN (Carfax or
  // AutoCheck)" and the same with ": accidents, owners, title") isn't listed twice.
  const same = (t: string) => t.split(":")[0].trim().toLowerCase();
  const todo = deep ? [...deep.todo, ...basic].filter((t, i, all) => all.findIndex((x) => same(x) === same(t)) === i).slice(0, 7) : basic;
  // The VIN price check (this car's own listing history and similar cars) outranks the search's rough ranking: the live
  // audit found a car tagged Good deal by the search that the price check called Priced high.
  const vinLabel = deep?.money?.label ?? null;
  const tag = vinLabel ?? (r.tier ? SEARCH_TIER_TEXT[r.tier] : null);
  const tagGood = vinLabel ? /^(great|good)/i.test(vinLabel) : r.tier === "great" || r.tier === "good";
  return (
    <article className="border-t border-border pt-5 first:border-t-0 first:pt-0">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm text-muted">
            {tag && <span className={`tag mr-2 ${tagGood ? "bg-good-soft text-good" : "bg-surface-muted text-foreground"}`}>{tag}{vinLabel ? ", VIN price check" : ""}</span>}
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

      {deep && <DeepAnswer d={deep} asking={r.price} />}

      <Checks asks={[!title ? "the title" : null, check?.ask.length ? "what the listing says" : null, check?.recalls?.count ? "open recalls" : null, check?.battery?.over ? "the hybrid battery" : null].filter((x): x is string => !!x)}>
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
        <Row label="Price" tone={tagGood ? "good" : "info"}>
          {r.below != null && r.below > 0
            ? `About ${usd(r.below)} under a typical price for a ${car.year ?? "car"} with its miles`
            : r.below != null
              ? `About ${usd(-r.below)} over a typical price for its year and miles`
              : "No typical price for it yet (too few similar cars)"}
          {r.tier ? ` (${SEARCH_TIER_TEXT[r.tier].toLowerCase()} among what your search found)` : ""}
          {vinLabel && deep?.money ? `. The VIN price check says ${vinLabel.toLowerCase()} (fair ${usd(deep.money.low)} to ${usd(deep.money.high)})` : ""}
        </Row>
        {gen && <GenRow p={gen} car={{ price: r.price, fee: r.car.fee }} />}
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
      </Checks>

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
        <NotInterested id={r.id} track={r.track ?? null} />
      </div>
    </article>
  );
}

/** The check rows: open, or folded under "Every check" when the deep check's answer is above them. */
/** Every check row, folded under one line that names what needs asking (Amogh 2026-12-11: less on screen at once). */
function Checks({ asks, children }: { asks: string[]; children: ReactNode }) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm hover:text-foreground">
        <span className="text-muted">Every check (VIN, title, accidents, price, the listing, recalls, safety, battery)</span>
        {asks.length > 0 && <span>: ask about {asks.join(", ")}</span>}
      </summary>
      {children}
    </details>
  );
}

const PLACE = { below: "This one asks less than most", inside: "This one is in that range", above: "This one asks more than most" } as const;
const PLACE_FEE = { below: "With its dealer fee, this one costs less than most", inside: "With its dealer fee, this one is in that range", above: "With its dealer fee, this one costs more than most" } as const;

/**
 * The car against its own generation at similar miles (market table, clean-title listings), like for like: its price
 * plus its known fee against theirs, or asking against asking (`genCompare`).
 */
function GenRow({ p, car }: { p: GenPrice; car: { price: number; fee?: { amount: number | null } | null } }) {
  const b = genCompare(p, car);
  const place = genPlace(b.value, b);
  return (
    <Row label="Its generation" tone={b.assumption ? "info" : place === "above" ? "ask" : place === "below" ? "good" : "info"}>
      {generationText(p.gen)}: similar cars {b.withFee ? "cost" : "ask"} {genPriceText(p, b)}. {(b.withFee ? PLACE_FEE : PLACE)[place]}.
      {b.assumption ? ` Only ${b.n} listings, so take it as a rough guide (an assumption), not a measurement.` : ""}
      <Source href={p.gen.source.href}>which years</Source>
    </Row>
  );
}

/** Each generation in the active searches: what its clean-title listings ask, and what this run found of it. */
function Generations({ rows, view }: { rows: GenStrip; view: RunView }) {
  const all = [...view.worth, ...view.askTitle, ...view.left.flatMap((g) => g.cars)];
  const count = (gen: Generation, cars: RunCar[]) => cars.filter((c) => c.r && generationOf(c.r.car.make, c.r.car.model, c.r.car.year) === gen).length;
  return (
    <details className="mt-6 border-t border-border pt-4">
      <summary className="cursor-pointer font-semibold">Typical asking prices by generation</summary>
      <p className="mt-1 text-sm text-muted">Asking prices of listings saying clean title, last 90 days, any miles (the middle half). Each pick above is compared with its own generation at similar miles.</p>
      <ul className="nums mt-2 divide-y divide-border border-y border-border text-sm">
        <li className="hidden gap-x-4 py-1.5 text-muted sm:grid sm:grid-cols-[minmax(0,1fr)_12rem_6rem_7rem]" aria-hidden="true">
          <span>Generation</span>
          <span>Typical asking</span>
          <span className="text-right">This run: matched</span>
          <span className="text-right">Passed the checks</span>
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
            <span className="sm:text-right">{count(gen, [...view.worth, ...view.askTitle])}<span className="sm:hidden"> passed the checks</span></span>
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

/** A car that missed only its VIN: what it is, why it's close, the message asking for the VIN and title, its actions. */
function Closest({ c, message }: { c: RunCar; message: string | undefined }) {
  const r = c.r!;
  return (
    <li className="border-t border-border py-3 first:border-t-0">
      <p className="nums font-semibold [overflow-wrap:anywhere]">{runCarText(c)}</p>
      {r.below != null && r.below > 0 && <p className="nums text-sm text-muted">About {usd(r.below)} under a typical price for its year and miles.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {message && <CopyButton text={message} label="Copy a message asking for the VIN and title" className="btn btn-primary" />}
        <ExternalLink href={c.fit.url} className="btn btn-secondary">Open the listing</ExternalLink>
        <NotInterested id={r.id} track={r.track ?? null} />
      </div>
    </li>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const SHORT: Record<string, string> = {
  passed: "Not interested",
  cheap: "Too cheap to be real",
  accident: "Accident or fraud sign",
  warning: "Serious warning",
  "title-risk": "Priced like a salvage car",
  "no-vin": "No VIN",
  "bad-vin": "Bad VIN",
  "vin-unconfirmed": "VIN not confirmed yet",
  outside: "Just outside your search",
  overpay: "Overpriced",
  sold: "Taken down or may have sold",
  unchecked: "Not checked",
};

export function LastRunCard({ ranAt, ago, run, view, checks, messages, earlier, market, gens, strip, deep, previews }: {
  ranAt: string;
  /** "3 hours ago" (worked out by the page, which renders per request). */
  ago: string;
  run: CollectorRun;
  view: RunView;
  checks: Map<string, PickCheck>;
  /** The closest calls' seller messages, by listing address. */
  messages: Map<string, string>;
  earlier: { ranAt: string; report: CollectorRun }[];
  market: string | null;
  /** Each pick's generation price at similar miles, by listing address. */
  gens: Map<string, GenPrice | null>;
  strip: GenStrip;
  /** The deep checks' answers (his saved rules applied again), by listing. */
  deep: Map<string, DeepShown>;
  /** "Why didn't this match?": the one limit that would let a just-outside car in, by listing address (never saved). */
  previews?: Map<string, string>;
}) {
  const read = run.pages.reduce((n, p) => n + p.read, 0);
  // One outcome per car, and pages, cards, listings and cars apart (overnight brief AS-04: why the search looks empty).
  const counts = runCounts(run, view);
  const incomplete = counts.pages > 0 && counts.failed === counts.pages;
  // Deep-checked cars first, by their answer (a Skip goes last); the rest keep the run's order.
  const worth = view.worth.map((c) => ({ c, d: deepOf(deep, c) })).sort((a, b) => (a.d ? DECISION_RANK[a.d.decision] : 2) - (b.d ? DECISION_RANK[b.d.decision] : 2));
  const checkedDeep = worth.filter((x) => x.d);
  const steps = [
    ...runFunnel(view, read),
    ...(checkedDeep.length ? [{ label: "Deep-checked: price, history and analyst", n: checkedDeep.length }, { label: "Strong candidates", n: checkedDeep.filter((x) => x.d!.decision === "strong").length }] : []),
  ];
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
  const groups: ChipGroup[] = view.left.map((g) => ({
    reason: g.reason,
    label: LEFT_TEXT[g.reason],
    short: SHORT[g.reason] ?? LEFT_TEXT[g.reason],
    cars: g.cars.map((c) => {
      const vin = c.r ? (c.r.vin ?? c.r.car.vin) : null;
      const why = c.why === LEFT_TEXT[g.reason] ? "" : c.why;
      return {
        key: c.fit.url,
        text: runCarText(c),
        why: [why, vin && !why.includes(vin) ? `VIN ${vin}` : null, g.reason === "outside" && c.r ? previews?.get(c.r.url) : null].filter(Boolean).join(". "),
        url: c.fit.url,
        where: c.fit.where.split(" ")[0] || "the site",
        id: c.r?.id ?? null,
        track: c.r?.track ?? null,
      };
    }),
  }));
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
          {earlier[0] ? ` The run before it, ${when(earlier[0].ranAt)} Eastern, is below; Best so far still has every car found before.` : " Best so far still has every car found before."}
        </p>
      )}
      {/* The run in one sentence (Amogh 2026-12-11: the old card was "clumsy"); the step-by-step folds away. */}
      {!incomplete && <p className="nums mt-1 text-[0.95rem]">
        {read.toLocaleString("en-US")} listings read on {run.pages.length} pages; {steps[1]?.n ?? 0} different car{steps[1]?.n === 1 ? "" : "s"} matched your filters;{" "}
        <strong>{view.worth.length} worth a look</strong>
        {checkedDeep.length ? `, ${checkedDeep.length} deep-checked` : ""}
        {view.askTitle.length ? `, ${view.askTitle.length} to ask about the title` : ""}
        {view.closest.length ? `, ${view.closest.length} missing only the VIN` : ""}.
      </p>}
      {!incomplete && counts.cars > 0 && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">{runSentence(counts)}</summary>
          <ul className="nums mt-1 space-y-0.5 pl-5 list-disc">
            <li>{counts.fit.toLocaleString("en-US")} fit your search and passed every check</li>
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

      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-muted hover:text-foreground">How the run narrowed it down{view.repeats ? ` (${view.repeats} repeat listings merged)` : ""}</summary>
        <Funnel steps={steps} />
      </details>

      {view.worth.length > 0 && (
        <>
          <h3 className="mt-6 text-lg font-semibold">
            Worth a look <span className="nums font-normal text-muted">({view.worth.length})</span>
          </h3>
          <div className="mt-3 space-y-6">
            {worth.map(({ c, d }) => <Pick key={c.fit.url} c={c} check={checks.get(c.r!.url)} askTitle={false} gen={gens.get(c.r!.url)} deep={d} />)}
          </div>
        </>
      )}

      {view.askTitle.length > 0 && (
        <>
          <h3 className="mt-8 text-lg font-semibold">Passed the checks, but ask about the title first</h3>
          <p className="text-sm text-muted">The ad doesn&apos;t say the title is clean and nothing on record does.</p>
          <div className="mt-4 space-y-6">
            {view.askTitle.map((c) => <Pick key={c.fit.url} c={c} check={checks.get(c.r!.url)} askTitle gen={gens.get(c.r!.url)} />)}
          </div>
        </>
      )}

      {view.closest.length > 0 && (
        <>
          <h3 className="mt-8 text-lg font-semibold">
            Closest calls: only the VIN is missing <span className="nums font-normal text-muted">({view.closest.length})</span>
          </h3>
          <p className="text-sm text-muted">They passed everything else (a believable price, no accident mentioned, inside your search). Ask the seller for the VIN and the title, then paste the VIN into VinVerdict.</p>
          <ul className="mt-2">{view.closest.slice(0, 8).map((c) => <Closest key={c.fit.url} c={c} message={messages.get(c.r!.url)} />)}</ul>
        </>
      )}

      {strip.length > 0 && <Generations rows={strip} view={view} />}

      {groups.length > 0 && (
        <div className="mt-8 border-t border-border pt-4">
          <h3 className="font-semibold">
            Left out <span className="nums font-normal text-muted">({groups.reduce((n, g) => n + g.cars.length, 0)})</span>
          </h3>
          <p className="mb-3 text-sm text-muted">Tap a reason to see its cars.</p>
          <LeftChips groups={groups} />
        </div>
      )}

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
