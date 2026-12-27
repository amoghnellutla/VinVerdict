import Link from "next/link";
import type { ReactNode } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { pasteHref, webUrl } from "@/lib/listing/paste";
import type { DeepOption } from "@/lib/searches/car-options";

const TARGET = "relative inline-flex min-h-6 items-center pointer-coarse:min-h-10";

/**
 * The same options on every car (the owner, 2026-12-25), in one quiet line: open its listing, its deep check's results,
 * and paste it into VinVerdict's checker (which only fills the box). `children`: more links for the same line.
 *
 * `deep`: leave it out on anything a visitor can see (deep checks are the owner's: no option, no hint of one). On the
 * owner's pages it's the car's deep check, or null when it has none, said in plain text and never as a dead link.
 */
export function CarOptions({ car, url, fill, deep, gone = false, openLabel = "Open the listing", className = "mt-1", children }: {
  /** The car in words, for screen readers: "Open the listing: 2016 Toyota Camry". */
  car: string;
  url: string | null | undefined;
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
      {web ? <ExternalLink href={web} className={`link ${TARGET}`}>{openLabel}{which}</ExternalLink> : <span className="text-muted">No link to its listing</span>}
      {gone && <span className="text-muted">Taken down</span>}
      {deep === undefined ? null : deep ? (
        <span className="inline-flex flex-wrap items-center gap-x-1">
          <Link href={deep.href} prefetch={false} className={`link ${TARGET}`}>Deep check results{which}</Link>
          {deep.note && <span className="text-muted">({deep.note})</span>}
        </span>
      ) : (
        <span className="text-muted">Not deep-checked yet</span>
      )}
      {/* A plain link: the checker's page reads the address when it loads, and again when it's already open. */}
      {paste && <a href={pasteHref(paste)} className={`link ${TARGET}`}>Paste in VinVerdict{which}</a>}
      {children}
    </div>
  );
}
