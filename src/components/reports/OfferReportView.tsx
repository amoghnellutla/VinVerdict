import type { ReactNode } from "react";
import { CarOptions } from "@/components/CarOptions";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { WhileCurrent } from "@/components/searches/WhileCurrent";
import type { OfferReport } from "@/lib/profile/report";
import type { Tone } from "@/lib/profile/view";
import type { DeepOption } from "@/lib/searches/car-options";

const TONE: Record<Tone, string> = { good: "text-good", warn: "text-warn", bad: "text-bad", plain: "" };

/**
 * One car's report under the nationwide profile (lib/profile/report). On paper: page one is the answer, page two the
 * cost and what's still open, and the full copy adds every source with its date (globals.css "offer-page"). The time it
 * was made and where the answer now can be seen are printed on page one, because a saved copy goes stale.
 */
export function OfferReportView({ rep, attach, listing }: { rep: OfferReport; attach?: ReactNode; listing: { url: string; fill?: string; deepLink: DeepOption | null; taken?: boolean; place: string | null } }) {
  const { row, costs } = rep;
  return (
    <>
      <section className="offer-page" aria-labelledby="offer-name">
        <h1 id="offer-name" className="text-2xl font-semibold [overflow-wrap:anywhere] [text-wrap:balance]">{row.name}</h1>
        <CarOptions car={row.name} url={listing.url} place={listing.place} fill={listing.fill} deep={listing.deepLink} gone={listing.taken} />
        <WhileCurrent until={row.until}>
          <p className={`report-verdict mt-3 text-xl font-semibold ${row.outcome === "best" ? TONE.good : row.outcome === "excluded" ? TONE.bad : TONE.warn}`}>{rep.status}</p>
          {rep.pending && <p className="mt-2 max-w-[70ch] rounded-md border border-border-strong bg-warn-soft px-3 py-2 [overflow-wrap:anywhere]">{rep.pending}</p>}
          <h2 className="mt-5 text-lg font-semibold">{row.outcome === "best" ? "Why this one" : "Why it stands there"}</h2>
          <ul className="nums mt-1 max-w-[72ch] list-disc space-y-1 pl-5 [overflow-wrap:anywhere]">
            {rep.reasons.map((x) => <li key={x}>{x}</li>)}
          </ul>
          <p className="mt-3 max-w-[72ch] [overflow-wrap:anywhere]"><span className="font-semibold">Next:</span> {row.next}</p>
        </WhileCurrent>
        <h2 className="mt-5 text-lg font-semibold">The car</h2>
        <dl className="nums mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-[8rem_1fr]">
          {rep.identity.map((x) => (
            <div key={x.label} className="contents">
              <dt className="text-muted">{x.label}</dt>
              <dd className="mb-1 min-w-0 [overflow-wrap:anywhere]">{x.value}</dd>
            </div>
          ))}
        </dl>
        <h2 className="mt-5 text-lg font-semibold">The price</h2>
        <ul className="nums mt-1 max-w-[72ch] list-disc space-y-1 pl-5 [overflow-wrap:anywhere]">
          {rep.basis.map((x) => <li key={x}>{x}</li>)}
        </ul>
        <p className="nums mt-5 max-w-[72ch] text-sm text-muted [overflow-wrap:anywhere]">
          Made {rep.made}. A saved copy goes out of date. With your login, where this car stands now is at {rep.current}
        </p>
      </section>

      <section className="offer-page mt-10" aria-labelledby="offer-cost">
        <h2 id="offer-cost" className="text-lg font-semibold">What the cost is made of</h2>
        {costs.rows.length > 0 && (
          <ul className="nums mt-2 divide-y divide-border border-y border-border">
            {costs.rows.map((x) => (
              <li key={x.label} className="py-1.5">
                <p className="flex flex-wrap justify-between gap-x-6"><span>{x.label}</span><span className="font-semibold">{x.amount}</span></p>
                <p className="text-sm text-muted [overflow-wrap:anywhere]">{x.basis}. {x.note}{x.source && <> <ExternalLink href={x.source} className="link">Source</ExternalLink></>}</p>
              </li>
            ))}
          </ul>
        )}
        {costs.routes.map((x) => <p key={x.label} className="nums mt-2">{x.label}: {x.amount}. If you turn it down after seeing it, that part costs {x.walkAway}.</p>)}
        <p className="mt-2 max-w-[72ch] text-sm text-muted">{costs.note}</p>
        <h3 className="mt-4 font-semibold">Owning it for five years</h3>
        {row.fiveYear.rows.map((x) => <p key={x.label} className="nums flex max-w-md flex-wrap justify-between gap-x-6"><span>{x.label}</span><span>{x.amount}</span></p>)}
        <p className="nums mt-1 max-w-[72ch] text-sm text-muted">{row.fiveYear.note}</p>

        <h2 className="mt-6 text-lg font-semibold">What isn&apos;t known yet</h2>
        {rep.gaps.length ? (
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {rep.gaps.map((g) => (
              <li key={g.name} className="grid gap-x-6 py-1.5 sm:grid-cols-[11rem_1fr]">
                <span className="font-semibold">{g.name}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{g.text}{g.next ? ` ${g.next}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1">{row.checks.length ? "Every check has an answer." : "The nationwide rules haven't been applied to this car yet, so none of its checks count."}</p>
        )}
        {row.conflicts.length > 0 && (
          <>
            <h3 className="mt-4 font-semibold">Statements that disagree</h3>
            <ul className="nums list-disc pl-5 [overflow-wrap:anywhere]">{row.conflicts.map((x) => <li key={x}>{x}</li>)}</ul>
          </>
        )}
        {rep.coverage.map((x) => <p key={x} className="nums mt-2 text-sm text-warn [overflow-wrap:anywhere]">{x}</p>)}
        {row.message && (
          <div className="mt-6 print-hidden">
            <h2 className="text-lg font-semibold">Ask the seller</h2>
            <p className="mt-1 max-w-[72ch] whitespace-pre-wrap [overflow-wrap:anywhere]">{row.message}</p>
            <CopyButton text={row.message} label={row.asks} className="btn btn-secondary mt-2 text-sm" />
            <p className="mt-1 text-sm text-muted">You send it yourself. Add the report they send back below.</p>
          </div>
        )}
        {attach}
      </section>

      <section className="offer-page report-full-only mt-10" aria-labelledby="offer-sources">
        <h2 id="offer-sources" className="text-lg font-semibold">Every check, source and date</h2>
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {row.checks.map((c) => (
            <li key={c.id} className="grid gap-x-6 py-1.5 sm:grid-cols-[11rem_1fr]">
              <span className="font-semibold">{c.name}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]"><span className={`font-semibold ${TONE[c.tone]}`}>{c.state}.</span> {c.text}</span>
            </li>
          ))}
        </ul>
        {row.sources.length ? (
          <ul className="nums mt-4 space-y-1.5 text-sm">
            {row.sources.map((e) => (
              <li key={e.id} className="[overflow-wrap:anywhere]">
                {e.url ? <ExternalLink href={e.url} className="link">{e.from}</ExternalLink> : e.from}, on {e.field}: {e.says}{/[.…!?]$/.test(e.says) ? "" : "."} {e.dated ? `Dated ${e.dated}, read ${e.read}.` : `No date on it, read ${e.read}.`}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-muted">Where a check has a source, it names it. There&apos;s no separate list of sources for this car yet.</p>
        )}
        <div className="nums mt-4 text-sm text-muted">{row.history.map((x) => <p key={x}>{x}</p>)}<p>{row.changed}</p></div>
      </section>
    </>
  );
}
