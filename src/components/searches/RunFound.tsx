import Link from "next/link";
import type { ReactNode } from "react";
import { CarOptions } from "@/components/CarOptions";
import { CopyButton } from "@/components/CopyButton";
import { carName } from "@/lib/deal/market";
import { carFill } from "@/lib/listing/paste";
import { optionsOf, type DeepAnswers } from "@/lib/searches/car-options";
import { backed, LEFT_TEXT, reportHref, runCarText, type RunCar, type RunView } from "@/lib/searches/run-view";
import { LeftChips, NotInterested, type ChipGroup } from "./RunControls";

const SHORT: Record<string, string> = {
  passed: "Not interested",
  cheap: "Too cheap to be real",
  accident: "Accident or fraud sign",
  warning: "Serious warning",
  "title-risk": "Low price, title not checked",
  "no-vin": "No VIN",
  "bad-vin": "Bad VIN",
  "vin-unconfirmed": "VIN not confirmed yet",
  outside: "Just outside your search",
  overpay: "Overpriced",
  sold: "Taken down or may have sold",
  unchecked: "Not checked",
};

/**
 * What the last run found that isn't on Best so far, on the held page: each car once, with what holds it. No deal
 * labels, no "strong candidate", no green marks: a car here isn't recommended, whatever one check said about it.
 */
export function RunFound({ view, messages, deep, previews }: {
  view: RunView;
  /** The messages asking sellers for the VIN, by listing address. */
  messages: Map<string, string>;
  deep: DeepAnswers;
  /** "Why didn't this match?": the one limit that would let a just-outside car in, by listing address (never saved). */
  previews?: Map<string, string>;
}) {
  const now = new Date();
  // One not among his search's saved cars has only what its card said.
  const opts = (c: RunCar) => (c.r ? optionsOf(c.r, deep, now) : { fill: carFill({ name: c.fit.label, url: c.fit.url }), deepLink: null, taken: false, place: null });
  const picks = new Set(backed(view));
  const waiting = [...view.worth, ...view.askTitle].filter((c) => !picks.has(c));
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
        ...opts(c),
      };
    }),
  }));
  if (!waiting.length && !groups.length) return null;
  const row = (c: RunCar, children: ReactNode, link?: ReactNode) => {
    const o = opts(c);
    return (
      <li key={c.fit.url} className="border-t border-border py-3 first:border-t-0">
        <p className="nums font-semibold [overflow-wrap:anywhere]">{runCarText(c)}</p>
        {children}
        <CarOptions car={carName(c.r!.car) || c.fit.label} url={c.fit.url} place={o.place} fill={o.fill} deep={o.deepLink} gone={o.taken}>{link}</CarOptions>
      </li>
    );
  };
  return (
    <section id="run-found" className="card scroll-mt-20" aria-labelledby="run-found-title">
      <h2 id="run-found-title" className="text-xl font-semibold">What the last run found</h2>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">The cars from the collector&apos;s last run that aren&apos;t picks, each with what holds it.</p>
      {waiting.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">Passed the free checks, held for something else <span className="nums font-normal text-muted">({waiting.length})</span></h3>
          <ul className="mt-1">
            {waiting.map((c) => row(
              c,
              <>
                <p className="mt-0.5">{view.held.get(c.r!.url) ?? "Ask about the title first"}.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2"><NotInterested id={c.r!.id} track={c.r!.track ?? null} /></div>
              </>,
              <Link href={reportHref(c.r!)} className="link">Its report</Link>,
            ))}
          </ul>
        </>
      )}
      {view.closest.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">No VIN in the listing <Shown n={Math.min(8, view.closest.length)} of={view.closest.length} /></h3>
          <p className="max-w-[70ch] text-sm text-muted">Nothing about these can be checked without a VIN. Ask the seller for it and for a photo of the title, then paste the VIN into VinVerdict.</p>
          <ul className="mt-1">
            {view.closest.slice(0, 8).map((c) => {
              const message = messages.get(c.r!.url);
              return row(c, (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {message && <CopyButton text={message} label="Copy a message asking for the VIN and title" className="btn btn-secondary" />}
                  <NotInterested id={c.r!.id} track={c.r!.track ?? null} />
                </div>
              ));
            })}
          </ul>
        </>
      )}
      {groups.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="font-semibold">Left out <span className="nums font-normal text-muted">({groups.reduce((n, g) => n + g.cars.length, 0)})</span></h3>
          <p className="mb-3 text-sm text-muted">Tap a reason to see its cars.</p>
          <LeftChips groups={groups} />
        </div>
      )}
    </section>
  );
}

const Shown = ({ n, of }: { n: number; of: number }) => <span className="nums font-normal text-muted">({n}{of > n ? ` of ${of}` : ""})</span>;
