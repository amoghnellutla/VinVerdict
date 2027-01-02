import Link from "next/link";
import type { ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { PriceCardLines } from "@/components/reports/PriceCardLines";
import { NotInterested } from "@/components/searches/RunControls";
import { PutBack } from "@/components/searches/PutBack";
import type { PriceCard } from "@/lib/deal/offers";
import type { DeepOption } from "@/lib/searches/car-options";
import { heldWords, type BoardView } from "@/lib/searches/board-view";
import type { Track } from "@/lib/searches/match";

/**
 * "Why cars were held" (app/searches/held): every car that isn't a pick, by what holds it, with the exact missing or
 * adverse fact and what to do about it. The only page that names them (the owner, 2026-12-26: Best so far shows
 * finished picks and nothing else). Nothing here recommends a car or compares its price.
 */
/** What every row's three options need (lib/searches/car-options `optionsOf`): its paste, its deep check, taken down. */
export type RowOptions = { fill?: string; deepLink?: DeepOption | null; taken?: boolean; place?: string | null };

/**
 * A car with bad news known (lib/searches/eligibility "review"): never a pick, its biggest concern first, one action,
 * its report. The Dec 24 case: "4 accidents reported. Severity unknown." on a 2014 Camry Hybrid that had led the board.
 */
export type ReviewRow = RowOptions & {
  key: string;
  name: string;
  /** "106,055 mi, Westchester, IL". */
  meta: string;
  /** "Hold off on traveling. 4 accidents reported." */
  concern: string;
  /** "AutoCheck also flags taxi use. Prior-use labels differ across sites." */
  use: string | null;
  /** "Clean title reported. Accident severity and repair quality unknown." */
  title: string;
  /** "$10,900 before undisclosed charges. Another listing showed $11,278 with dealer fees included." */
  price: string;
  /** Its offers side by side, when its price has to be confirmed first: shown instead of `price`. */
  offers?: PriceCard | null;
  action: string;
  /** "History from AutoCheck via truecar.com, Oct 24, 2026". */
  sources: string | null;
  report: string;
  message: string;
  url: string;
};
/** A car a check is missing for (lib/searches/eligibility "checking"): never a pick. */
export type CheckingRow = RowOptions & { key: string; name: string; money: string; meta: string; reason: string; action: string; tally: string; offers?: PriceCard | null; report: string; url: string; free?: { url: string; label: string } | null };
/** One of at most three cars he can finish checking himself (lib/searches/best `finishChecking`): never called a deal. */
export type FinishRow = RowOptions & { key: string; name: string; money: string; meta: string; summary: string; action: string; offers?: PriceCard | null; free: { url: string; label: string } | null; paste: string; message: string; report: string; url: string };
/** A car an earlier note recommended that isn't a pick now, and why (lib/searches/best `movedPicks`). */
export type MovedRow = RowOptions & { key: string; name: string; was: string; on: string; now: string; report: string; url: string };
/** Out, with the reason, the report kept: his rules, a stop finding, the deep check's Skip. */
export type ExcludedRow = RowOptions & { key: string; name: string; why: string; report: string; url: string };

/** Out by the deep check's own Skip. */
export type RuledOutRow = RowOptions & { key: string; name: string; why: string; url: string };

/** A car taken off because its listing's own page showed it's gone (lib/searches/listed). */
export type GoneRow = RowOptions & { key: string; name: string; money: string; when: string; url: string; urls: string[] };

/** A car worth asking about: it lacks only a VIN (lib/searches/best `askFirst`). */
export type AskRow = RowOptions & {
  key: string;
  id: number;
  track: Track | null;
  name: string;
  /** The asking price. */
  money: string;
  meta: string;
  /** Priced far enough under a typical price that the title has to be checked before anything else. */
  /** Why the title comes first (`titleDoubt`), or null. */
  titleFirst: string | null;
  /** The message asking the seller for the VIN and the title. */
  message: string;
  url: string;
};

function Options({ x, children }: { x: RowOptions & { name: string; url: string }; children?: ReactNode }) {
  return <CarOptions car={x.name} url={x.url} place={x.place ?? null} fill={x.fill} deep={x.deepLink ?? null} gone={x.taken}>{children}</CarOptions>;
}

function Ask({ a }: { a: AskRow }) {
  return (
    <li className="border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="min-w-0 font-semibold [text-wrap:balance]">{a.name}</p>
        <p className="nums font-semibold">
          {a.money} <span className="text-sm font-normal text-muted">asking</span>
        </p>
      </div>
      <p className="nums mt-0.5 text-sm text-muted">{a.meta}</p>
      {a.titleFirst && <p className="mt-1 text-sm">{a.titleFirst}: ask for a photo of the title before anything else.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <CopyButton text={a.message} label="Copy a message asking for the VIN and title" className="btn btn-secondary" />
        <NotInterested id={a.id} track={a.track} />
      </div>
      <Options x={a} />
    </li>
  );
}

function Review({ x }: { x: ReviewRow }) {
  return (
    <li className="border-t border-border py-3 first:border-t-0">
      <p className="font-semibold [text-wrap:balance]">{x.name}</p>
      <p className="nums mt-0.5 text-sm text-muted">{x.meta}</p>
      <p className="mt-1 font-semibold text-bad">
        <span aria-hidden="true">⚠ </span>
        {x.concern}
      </p>
      {x.use && <p className="mt-0.5">{x.use}</p>}
      <p className="mt-0.5">{x.title}</p>
      {x.offers ? <PriceCardLines card={x.offers} sources /> : <p className="nums mt-0.5">{x.price}</p>}
      <p className="mt-1 font-semibold">{x.action}</p>
      {x.sources && <p className="mt-0.5 text-sm text-muted">{x.sources}.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Link href={x.report} className="btn btn-secondary">View the report</Link>
        <CopyButton text={x.message} label="Ask the dealer (copy a message)" className="btn btn-secondary" />
        <Link href={`${x.report}&print=quick`} className="btn btn-secondary">Print or save as PDF</Link>
      </div>
      <Options x={x} />
    </li>
  );
}

/** "(6)", or "(6 of 41)" when the list is cut. */
function Shown({ n, of }: { n: number; of?: number }) {
  return <span className="nums font-normal text-muted">({n}{of && of > n ? ` of ${of.toLocaleString("en-US")}` : ""})</span>;
}

function Finish({ x }: { x: FinishRow }) {
  return (
    <li className="border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="min-w-0 font-semibold [text-wrap:balance]">{x.name}</p>
        <p className="nums">{x.money} <span className="text-sm text-muted">asking</span></p>
      </div>
      <p className="nums mt-0.5 text-sm text-muted">{x.meta}</p>
      <p className="mt-1">{x.summary}</p>
      {x.offers && <PriceCardLines card={x.offers} sources />}
      <p className="mt-1 text-sm"><span className="font-semibold">Next:</span> {x.action}.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {x.free ? <ExternalLink href={x.free.url} className="btn btn-secondary">Open its free {x.free.label}</ExternalLink> : <CopyButton text={x.message} label="Copy a message asking the dealer" className="btn btn-secondary" />}
        <Link href={x.paste} className="btn btn-secondary">Paste a report</Link>
        <Link href={x.report} className="link text-sm">View its report</Link>
      </div>
      <Options x={x} />
    </li>
  );
}

function Checking({ x }: { x: CheckingRow }) {
  return (
    <li className="border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="min-w-0 font-semibold [text-wrap:balance]">{x.name}</p>
        <p className="nums font-semibold">{x.money}</p>
      </div>
      <p className="nums mt-0.5 text-sm text-muted">{x.meta}</p>
      <p className="mt-1 text-sm"><span className="font-semibold">Missing:</span> {x.reason}. <span className="font-semibold">Next:</span> {x.action}.</p>
      <p className="mt-0.5 text-sm text-muted">{x.tally}.</p>
      {x.offers && <PriceCardLines card={x.offers} sources />}
      <Options x={x}>
        <Link href={x.report} className="link font-semibold">View the report</Link>
        {x.free && <ExternalLink href={x.free.url} className="link">Its free {x.free.label}</ExternalLink>}
      </Options>
    </li>
  );
}

export type HeldLists = {
  finish: FinishRow[];
  /** Unusually cheap, held until a record of the title turns up (lib/searches/best `titles`). */
  titles: FinishRow[];
  ready: CheckingRow[];
  review: ReviewRow[];
  checking: CheckingRow[];
  /** Out by his "no accidents" rule: reported accidents, with the same facts as a car for review. */
  hurt: ReviewRow[];
  /** The seller says "clean title" and no record backs it: never enough for Have a look. */
  said: CheckingRow[];
  ask: AskRow[];
  /** Cars an earlier note named that aren't picks now. */
  moved: MovedRow[];
  /** Out by the deep check's own Skip. */
  ruledOut: RuledOutRow[];
  excluded: ExcludedRow[];
  /** Taken down: its listing's own page showed it's gone. */
  gone: GoneRow[];
  /** How many cars each list stands for (each shows the first few). */
  totals: { review: number; titles: number; checking: number; ready: number; hurt: number; excluded: number; said: number };
};

/** `anchors`: Have a look's "Still investigating" and "Excluded" land here; off when the nationwide lists above take them (./ProfileBoard `ProfileGroups`). */
export function HeldBoard({ view, lists, anchors = true }: { view: Pick<BoardView, "counts" | "total" | "since" | "coverage" | "picks">; lists: HeldLists; anchors?: boolean }) {
  const { finish, titles, ready, review, checking, hurt, said, ask, moved, ruledOut, excluded, gone, totals } = lists;
  return (
    <section className="card" aria-labelledby="held">
      <h2 id="held" className="text-xl font-semibold">Why cars were held</h2>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">None of these is a recommendation. Each says what holds it: a check that isn&apos;t done, something known against it, or your own rules.</p>
      {view.coverage.length > 0 && <p className="mt-2 max-w-[70ch] rounded-md bg-warn-soft px-3 py-2 text-sm text-foreground">{view.coverage.join(" ")} Cars that couldn&apos;t be checked haven&apos;t been turned down.</p>}
      <p className="nums mt-2 max-w-[70ch] text-sm text-muted">
        {view.total.toLocaleString("en-US")} car{view.total === 1 ? "" : "s"} found{view.since ? ` since ${view.since}` : ""}, each counted once: {view.picks.length.toLocaleString("en-US")} on Best so far, {heldWords(view.counts)}.
      </p>
      <div id={anchors ? "investigating" : undefined} className="scroll-mt-20">
      {finish.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Finish checking</h3>
          <p className="max-w-[70ch] text-sm text-muted">Closest to a decision, with one thing each you can do. Not recommendations.</p>
          <ul className="mt-1">
            {finish.map((x) => <Finish key={x.key} x={x} />)}
          </ul>
        </>
      )}
      {titles.length > 0 && (
        <details id="checking-title" className="mt-4 scroll-mt-20 border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            Unusually cheap, checking the title <Shown n={titles.length} of={totals.titles} />
          </summary>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">The price is far under similar cars and nothing on record explains it yet. It could be a bargain or a branded title: the price alone can&apos;t say. Your PC checks up to 3 a day; a site that refuses it holds that car up. A full history report attached to it settles it.</p>
          <ul className="mt-1">
            {titles.map((x) => <Finish key={x.key} x={x} />)}
          </ul>
        </details>
      )}
      {ready.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Next in line for a deep check <Shown n={ready.length} of={totals.ready} /></h3>
          <p className="max-w-[70ch] text-sm text-muted">These passed every other check. Not picks until their deep check is complete; your PC&apos;s next runs do these first, within the free daily limit.</p>
          <ul className="mt-1">
            {ready.map((x) => <Checking key={x.key} x={x} />)}
          </ul>
        </>
      )}
      {review.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Needs review <Shown n={review.length} of={totals.review} /></h3>
          <p className="max-w-[70ch] text-sm text-muted">Something is known against these: never picks until it&apos;s explained.</p>
          <ul className="mt-1">
            {review.map((x) => <Review key={x.key} x={x} />)}
          </ul>
        </>
      )}
      {checking.length > 0 && (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            Still being checked <Shown n={checking.length} of={totals.checking} />
          </summary>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">A check a pick needs is missing. Not recommendations: each says what&apos;s missing and what to do.</p>
          <ul className="mt-1">
            {checking.map((x) => <Checking key={x.key} x={x} />)}
          </ul>
        </details>
      )}
      {said.length > 0 && (
        <details id="seller-says" className="mt-4 scroll-mt-20 border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            The seller says clean title, no record yet <Shown n={said.length} of={totals.said} />
          </summary>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">Only the seller&apos;s word. A car needs a dated record of its title before it can be in Have a look.</p>
          <ul className="mt-1">
            {said.map((x) => <Checking key={x.key} x={x} />)}
          </ul>
        </details>
      )}
      </div>
      {ask.length > 0 && (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            Worth asking the seller for a VIN <span className="nums font-normal text-muted">({ask.length})</span>
          </summary>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">Their listings have no VIN, so nothing about them can be checked yet. Ask for the VIN and a photo of the title; once you have the VIN, paste it into VinVerdict.</p>
          <ul className="mt-1">
            {ask.map((a) => <Ask key={a.key} a={a} />)}
          </ul>
        </details>
      )}
      {moved.length > 0 && (
        <details className="mt-4 border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer font-semibold">What changed since your last notes <span className="nums font-normal text-muted">({moved.length})</span></summary>
          <p className="mt-1 max-w-[70ch] text-muted">VinVerdict told you about these before. They aren&apos;t picks now, and this is why.</p>
          <ul className="mt-1 divide-y divide-border">
            {moved.map((m) => (
              <li key={m.key} className="py-2">
                <p className="font-semibold">{m.name}</p>
                <p>{m.on}: sent as &ldquo;{m.was}&rdquo;. Now: {m.now}. <Link href={m.report} className="link">Its report</Link></p>
                <Options x={m} />
              </li>
            ))}
          </ul>
        </details>
      )}
      <div id={anchors ? "excluded" : undefined} className="scroll-mt-20">
      {hurt.length > 0 && (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            Out for reported accidents <Shown n={hurt.length} of={totals.hurt} />
          </summary>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">Your rules say no accidents, so these are never picks, however good the price.</p>
          <ul className="mt-1">
            {hurt.map((x) => <Review key={x.key} x={x} />)}
          </ul>
        </details>
      )}
      {(ruledOut.length > 0 || excluded.length > 0) && (
        <details className="mt-4 border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">Excluded <Shown n={ruledOut.length + excluded.length} of={totals.excluded} /></summary>
          <ul className="mt-2 divide-y divide-border">
            {ruledOut.map((x) => (
              <li key={x.key} className="py-2">
                <p><span className="font-semibold">{x.name}</span>: {x.why}</p>
                <Options x={x} />
              </li>
            ))}
            {excluded.map((x) => (
              <li key={x.key} className="py-2">
                <p><span className="font-semibold">{x.name}</span>: {x.why}. <Link href={x.report} className="link">Its report</Link></p>
                <Options x={x} />
              </li>
            ))}
          </ul>
        </details>
      )}
      </div>
      {gone.length > 0 && (
        <details className="mt-4 border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">No longer listed ({gone.length})</summary>
          <p className="mt-1 max-w-[70ch] text-muted">Your PC re-opens these cars&apos; listings: each of these showed it was taken down or sold. A page it couldn&apos;t read (a bot check, a log-in wall, a timeout) never counts. If one is still there, put it back.</p>
          <ul className="mt-1 divide-y divide-border">
            {gone.map((g) => (
              <li key={g.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                <div className="min-w-0">
                  <p className="nums">
                    {g.name}, {g.money}
                  </p>
                  <p className="text-muted">{g.when}</p>
                  <Options x={{ ...g, taken: true }} />
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-3">
                  <PutBack urls={g.urls} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
