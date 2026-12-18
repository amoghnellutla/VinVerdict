import Link from "next/link";
import type { ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { NotInterested } from "@/components/searches/RunControls";
import { PutBack } from "@/components/searches/PutBack";
import type { Track } from "@/lib/searches/match";

/**
 * "Best so far" (Amogh 2026-12-11: "one stop for the best listings so far"; the old list was "clumsy": every check of
 * every car spelled out). One line per car: what it is, what it costs out the door, where, how it compares, and the
 * deep check's answer when there is one; everything else folds into "Checks and what's left".
 */
export type BoardRow = {
  key: string;
  name: string;
  /** "$12,825 out the door in NJ", else the asking price. */
  money: string;
  moneyNote: string;
  /** Miles, place and distance, and how it compares with a typical price, in one line. */
  meta: string;
  verified: boolean;
  /** The tag for a verified car: "Clean title on record", or "The ad says clean title, not on record yet". */
  titleTag: string;
  deep: { label: string; good: boolean; body: string } | null;
  done: string[];
  left: string[];
  battery: { text: string; href: string } | null;
  search: { name: string; href: string };
  url: string;
  report: { url: string; label: string } | null;
  /** The last check of its listing's page: "Still listed (checked Dec 17)", "Couldn't check the listing on Dec 17 ...". */
  listedNote?: string | null;
};

/** A car taken off because its listing's own page showed it's gone (lib/searches/listed). */
export type GoneRow = { key: string; name: string; money: string; when: string; url: string; urls: string[] };

/** A car worth asking about: it lacks only a VIN (lib/searches/best `askFirst`). */
export type AskRow = {
  key: string;
  id: number;
  track: Track | null;
  name: string;
  /** The asking price. */
  money: string;
  meta: string;
  /** Priced far enough under a typical price that the title has to be checked before anything else. */
  titleFirst: boolean;
  /** The message asking the seller for the VIN and the title. */
  message: string;
  url: string;
};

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
      {a.titleFirst && <p className="mt-1 text-sm">Priced like a car with a branded title: ask for a photo of the title before anything else.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <CopyButton text={a.message} label="Copy a message asking for the VIN and title" className="btn btn-secondary" />
        <ExternalLink href={a.url} className="btn btn-secondary">Open the listing</ExternalLink>
        <NotInterested id={a.id} track={a.track} />
      </div>
    </li>
  );
}

function Row({ r, n }: { r: BoardRow; n: number }) {
  return (
    <li className="border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="min-w-0 font-semibold [text-wrap:balance]">
          <span className="nums mr-2 text-muted">{n}.</span>
          {r.name}
        </p>
        <p className="nums font-semibold">
          {r.money} <span className="text-sm font-normal text-muted">{r.moneyNote}</span>
        </p>
      </div>
      <p className="nums mt-0.5 text-sm text-muted">{r.meta}</p>
      {r.listedNote && <p className="mt-0.5 text-sm text-muted">{r.listedNote}.</p>}
      <p className="mt-1 text-sm">
        <span className={`tag mr-2 ${r.verified ? "bg-good-soft text-good" : "bg-surface-muted text-foreground"}`}>{r.verified ? r.titleTag : "Title not confirmed yet"}</span>
        {r.deep && (
          <>
            <span className={r.deep.good ? "font-semibold text-good" : "font-semibold"}>Deep check: {r.deep.label}.</span> {r.deep.body}
          </>
        )}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <ExternalLink href={r.url} className="link font-semibold">Open the listing</ExternalLink>
        {r.report && <ExternalLink href={r.report.url} className="link">Its free {r.report.label}</ExternalLink>}
        <details className="group w-full">
          <summary className="cursor-pointer text-muted hover:text-foreground">Checks and what&apos;s left ({r.done.length} done, {r.left.length} left)</summary>
          <div className="mt-2 space-y-1.5 pl-1">
            {r.done.length > 0 && <p><span className="font-semibold">Done:</span> {r.done.join("; ")}.</p>}
            {r.left.length > 0 && <p><span className="font-semibold">Still to do:</span> {r.left.join("; ")}.</p>}
            {r.battery && (
              <p>
                {r.battery.text} <ExternalLink href={r.battery.href} className="link">warranty terms</ExternalLink>
              </p>
            )}
            <p className="text-muted">
              From <Link href={r.search.href} className="link">{r.search.name}</Link>.
            </p>
          </div>
        </details>
      </div>
    </li>
  );
}

export function BestBoard({ since, considered, rows, near, ask, ruledOut, gone = [], advice }: {
  /** The first time any of these cars was found ("Dec 6"). */
  since: string | null;
  considered: number;
  rows: BoardRow[];
  near: BoardRow[];
  ask: AskRow[];
  ruledOut: { key: string; name: string; why: string; url: string }[];
  /** Taken down: its listing's own page showed it's gone. */
  gone?: GoneRow[];
  /** The free AI's "which one first" (streamed in; nothing when the AI is busy). */
  advice: ReactNode;
}) {
  return (
    <section className="card" aria-labelledby="best-so-far">
      <h2 id="best-so-far" className="text-xl font-semibold">Best so far</h2>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">
        The strongest of the {considered.toLocaleString("en-US")} cars your searches have found{since ? ` since ${since}` : ""}, from every run, still listed. Cars with a clean title (on record, or stated in the ad, said which) come first; nothing with a serious warning or a deep check that said skip.
      </p>
      {advice}
      <ol className="mt-3">
        {rows.map((r, i) => <Row key={r.key} r={r} n={i + 1} />)}
      </ol>
      {near.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Close enough to see in person</h3>
          <ol className="mt-1">
            {near.map((r, i) => <Row key={r.key} r={r} n={rows.length + i + 1} />)}
          </ol>
        </>
      )}
      {ask.length > 0 && (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            Worth asking the seller about <span className="nums font-normal text-muted">({ask.length})</span>
          </summary>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">Priced well for their year and miles, but the listing has no VIN, so nothing can be checked yet. Ask for the VIN and a photo of the title first; once you have the VIN, paste it into VinVerdict.</p>
          <ul className="mt-1">
            {ask.map((a) => <Ask key={a.key} a={a} />)}
          </ul>
        </details>
      )}
      {ruledOut.length > 0 && (
        <details className="mt-4 border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">Ruled out by the deep check ({ruledOut.length})</summary>
          <ul className="mt-2 space-y-1">
            {ruledOut.map((x) => (
              <li key={x.key}>
                <ExternalLink href={x.url} className="link">{x.name}</ExternalLink>: {x.why}
              </li>
            ))}
          </ul>
        </details>
      )}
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
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-3">
                  <ExternalLink href={g.url} className="link">The listing</ExternalLink>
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
