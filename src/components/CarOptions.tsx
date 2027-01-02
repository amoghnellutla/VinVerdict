import Link from "next/link";
import type { ReactNode } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { DeepCheckButton } from "@/components/DeepCheckButton";
import { pasteHref, webUrl } from "@/lib/listing/paste";
import type { DeepOption } from "@/lib/searches/car-options";

/** The notes of a deep check worth running again now (lib/searches/car-options `NOTE`). */
const AGAIN = new Set(["incomplete", "out of date"]);
const TARGET = "relative inline-flex min-h-6 items-center pointer-coarse:min-h-10";

/**
 * The same options on every car (the owner, 2026-12-25), in one quiet line: open its listing, its deep check's results,
 * and paste it into VinVerdict's checker (which only fills the box). `children`: more links for the same line.
 *
 * `deep`: leave it out on anything a visitor can see (deep checks are the owner's: no option, no hint of one). On the
 * owner's pages it's the car's deep check, or null when it has none: then a button runs it (2027-01-02), and so does
 * "again" beside one that isn't whole or current.
 *
 * `place`: where it's sold, on every car (the owner, 2027-01-02). Null says nobody stated it; false when the row says it already.
 */
export function CarOptions({ car, url, place, fill, deep, gone = false, openLabel = "Open the listing", className = "mt-1", children }: {
  /** The car in words, for screen readers: "Open the listing: 2016 Toyota Camry". */
  car: string;
  url: string | null | undefined;
  place: string | null | false;
  /** What goes in the paste box; its address alone when nothing more is known. */
  fill?: string;
  deep?: DeepOption | null;
  /** Its listing was taken down. */
  gone?: boolean;
  openLabel?: string;
  className?: string;
  children?: ReactNode;
}) {
  const web = webUrl(url);
  const paste = fill?.trim() || web;
  const which = <span className="sr-only">: {car}</span>;
  return (
    <div className={`flex flex-wrap items-center gap-x-4 text-sm print-hidden ${className}`}>
      {place !== false && <span className="[overflow-wrap:anywhere]">{place ? `Sold in ${place}` : <span className="text-muted">Location not stated</span>}</span>}
      {web ? <ExternalLink href={web} className={`link ${TARGET}`}>{openLabel}{which}</ExternalLink> : <span className="text-muted">No link to its listing</span>}
      {gone && <span className="text-muted">Taken down</span>}
      {deep === undefined ? null : deep ? (
        <span className="inline-flex flex-wrap items-center gap-x-1">
          <Link href={deep.href} prefetch={false} className={`link ${TARGET}`}>Deep check results{which}</Link>
          {deep.note && <span className="text-muted">({deep.note})</span>}
          {web && !gone && deep.note && AGAIN.has(deep.note) && <DeepCheckButton url={web} car={car} paste={pasteHref(paste!)} label="Check again" className={`${TARGET} ml-2`} />}
        </span>
      ) : web && !gone ? (
        <DeepCheckButton url={web} car={car} paste={pasteHref(paste!)} className={TARGET} />
      ) : (
        <span className="text-muted">Not deep-checked yet</span>
      )}
      {/* A plain link: the checker's page reads the address when it loads, and again when it's already open. */}
      {paste && <a href={pasteHref(paste)} className={`link ${TARGET}`}>Paste in VinVerdict{which}</a>}
      {children}
    </div>
  );
}
