"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CarOptions } from "@/components/CarOptions";
import { carFill } from "@/lib/listing/paste";
import { cardToCar, COLLECTED_MAX_DAYS, loadCollected, mergeCollected, readCollectHash, saveCollected } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { mi, usd } from "@/lib/format";

/**
 * Receives what the Collect bookmark gathered (in the URL fragment, which no server sees), reads each card, keeps
 * them on this device, and lists everything collected so far.
 */
const ageText = (iso: string) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

export function CollectReceiver() {
  const [cars, setCars] = useState<MarketCar[] | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const page = readCollectHash(window.location.hash);
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    let all = loadCollected();
    let message: string | null = null;
    if (page) {
      const read = page.items.map((it) => cardToCar(it, page.from)).filter((c): c is MarketCar => c !== null);
      all = mergeCollected(all, read);
      const saved = saveCollected(all);
      const noMiles = read.filter((c) => c.miles == null).length;
      message =
        `${page.items.length} listing${page.items.length === 1 ? "" : "s"} collected from ${page.from || "the page"}: ${read.length} read with a price and year` +
        (page.items.length - read.length ? `; ${page.items.length - read.length} skipped (no price or year in the card)` : "") +
        (saved ? "." : ". This browser didn't allow saving them (a private window?).") +
        (noMiles
          ? ` ${noMiles === read.length ? "None of these cards shows" : `${noMiles} of them don't show`} the miles, so the Deal finder can't compare ${noMiles === 1 ? "it" : "them"} yet (it compares cars at similar miles). Open a listing you like and click Collect on its own page: that adds it with its miles.`
          : "");
    }
    // Syncing from the URL and this device's storage, outside sources, is what effects are for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNote(message);
    setCars(all);
  }, []);

  if (!cars) return <p className="text-muted">Reading…</p>;
  return (
    <>
      {note && <p role="status" className="card mb-6 font-semibold">{note}</p>}
      {cars.length ? (
        <>
          <p className="mb-3 text-muted">
            {cars.length} collected on this device (each is kept {COLLECTED_MAX_DAYS} days: after that many have sold). Check a car and open its <strong>Deal finder</strong>: the similar ones are compared with it and listed as
            evidence. <button type="button" className="link" onClick={() => { saveCollected([]); setCars([]); setNote("Cleared."); }}>Clear all</button>
          </p>
          <ul className="divide-y divide-border border-y border-border">
            {cars.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                <span>
                  {[c.year, c.make, c.model].filter(Boolean).join(" ") || "Car"}
                  {c.hybrid ? " (hybrid)" : ""}
                  <span className="text-sm text-muted"> · {c.dealer}</span>
                </span>
                <span className="nums">
                  {usd(c.price)}
                  {c.miles != null ? ` · ${mi(c.miles)}` : <span className="text-sm text-muted"> · miles not shown</span>}{" "}
                  {c.seenAt ? <span className="text-sm text-muted">collected {ageText(c.seenAt)} </span> : null}
                </span>
                <CarOptions
                  className="basis-full"
                  car={[c.year, c.make, c.model].filter(Boolean).join(" ") || "Car"}
                  url={c.url}
                  place={null}
                  fill={carFill({ name: [c.year, c.make, c.model].filter(Boolean).join(" "), price: c.price, miles: c.miles, vin: c.vin, url: c.url })}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-muted">
          Nothing collected yet. Open a search results page on Facebook Marketplace, Craigslist, CarGurus, Cars.com or Autotrader, then click the Collect
          bookmark. <Link href="/" className="link">Check a car</Link> to get the bookmark in its Deal finder.
        </p>
      )}
    </>
  );
}
