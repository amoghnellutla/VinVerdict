import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { SetupNote } from "@/components/cars/SetupNote";
import { CarOptions } from "@/components/CarOptions";
import { findPlace } from "@/lib/listing/parse";
import { accidentText, cleanRecord, mpgText, powertrainText, titleText } from "@/lib/cars/display";
import { listCars, priceChange } from "@/lib/cars/store";
import { mi, shortDate, usd, usdWithFee, VERDICT_TAG, VERDICT_TEXT } from "@/lib/format";
import { dealSummaryText } from "@/lib/deal/summary";
import { savedDealText } from "@/lib/value/estimate";
import { linkedDeep } from "@/lib/searches/car-options";
import { deepLinks } from "../searches/board-data";

export const metadata: Metadata = { title: "My cars" };

export default function CheckedCarsPage() {
  return (
    <>
      <OwnerHub active="/checked" description="Every car you've checked, newest first. Tick two or three to compare them." />
      {/* The list reads your login cookie, so it renders at request time inside Suspense. */}
      <Suspense fallback={<p className="text-muted">Loading your cars…</p>}>
        <CarList />
      </Suspense>
    </>
  );
}

async function CarList() {
  // Request-time only: the login check reads the clock (Cache Components flags it while prerendering).
  await connection();
  const [r, deep] = await Promise.all([listCars(), deepLinks()]);
  if (!r.ok) return r.error === "not-set-up" ? <SetupNote /> : <p className="text-bad">Couldn&apos;t load your cars just now. Reload to try again.</p>;
  if (r.value.length === 0) {
    return (
      <p className="text-lg">
        No cars yet. <Link href="/" className="link">Check a car</Link> and it&apos;s saved here automatically.
      </p>
    );
  }
  return (
    <form action="/compare" method="get">
      <ul className="divide-y divide-border border-y border-border">
        {r.value.map((c) => {
          const change = priceChange(c);
          return (
            <li key={c.id} className="flex gap-4 py-4">
              <input type="checkbox" name="ids" value={c.id} aria-label={`Compare ${c.title}`} className="mt-1.5 size-4 shrink-0 accent-[var(--accent)]" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <Link href={`/car/${c.id}`} className="font-serif text-lg font-semibold hover:underline">{c.title}</Link>
                  <span className="nums font-semibold">{usdWithFee(c.price, c.facts.docFee)}</span>
                </div>
                <div className="nums mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.95rem] text-muted">
                  <span className={`tag ${VERDICT_TAG[c.verdict]}`}>{VERDICT_TEXT[c.verdict]}</span>
                  {c.dealLabel && <span className="font-semibold text-foreground">{savedDealText(c)}</span>}
                  {c.facts.deal && <span>{dealSummaryText(c.facts.deal)}</span>}
                  <span>{mi(c.miles)}</span>
                  {mpgText(c.facts) && <span>{mpgText(c.facts)}</span>}
                  {powertrainText(c.facts) && <span>{powertrainText(c.facts)}</span>}
                  {c.sourceHost && <span>{c.sourceHost}</span>}
                  <span className={cleanRecord(c.facts) ? "font-semibold text-good" : (c.facts.title && !["clean", "unknown"].includes(c.facts.title)) || c.facts.accident === "reported" ? "font-semibold text-bad" : ""}>
                    {cleanRecord(c.facts) ? "Clean title, no accidents reported" : `${titleText(c.facts)}, ${accidentText(c.facts).toLowerCase()}`}
                  </span>
                  <span>Checked {shortDate(c.updatedAt)}</span>
                  {change && (
                    <span className={change.diff < 0 ? "font-semibold text-good" : "font-semibold text-bad"}>
                      {change.diff < 0 ? "Price dropped" : "Price up"} {usd(Math.abs(change.diff))}
                    </span>
                  )}
                </div>
                <CarOptions car={c.title} url={c.sourceUrl} place={c.listingText ? findPlace(c.listingText) : null} fill={c.listingText ?? c.vin ?? undefined} deep={linkedDeep(deep, c.sourceUrl, c.vin)} />
              </div>
            </li>
          );
        })}
      </ul>
      <button type="submit" className="btn btn-primary mt-5">Compare selected</button>
    </form>
  );
}
