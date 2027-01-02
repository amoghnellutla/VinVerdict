"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { knownCarAction } from "@/app/actions/searches";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { carFill } from "@/lib/listing/paste";
import { mi, usd } from "@/lib/format";
import type { KnownCar as Known } from "@/lib/searches/known";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * "Your searches have seen this car": the owner's own stored listings of this exact car (same VIN or link), with its
 * price history and every site it's on. Free leverage for the offer. Nothing shows when it hasn't been seen.
 */
export function KnownCar({ vin, url, price, privateSeller }: { vin: string | null; url: string | null; price: number | null; privateSeller: boolean }) {
  const key = `${vin}|${url}`;
  const [got, setGot] = useState<{ key: string; k: Known | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (!vin && !url) return;
    knownCarAction({ vin, url })
      .then((k) => live && setGot({ key, k }))
      .catch(() => live && setGot({ key, k: null }));
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const k = got?.key === key ? got.k : null;
  if (!k) return null;
  const cheapest = k.listings.find((l) => !l.self);
  const cheaperElsewhere = price != null && cheapest && cheapest.price <= price - 100 ? cheapest : null;
  return (
    <div className="card mt-4 text-[0.95rem]">
      <p>
        <strong>Your searches have seen this car</strong> since {day(k.firstSeen)} ({k.days} day{k.days === 1 ? "" : "s"}), first {k.firstWhere} at {usd(k.firstPrice)}.
        {k.history.length >= 2 ? <span className="nums"> Price: {k.history.map((x) => `${usd(x.p)} (${day(x.at)})`).join(" → ")}.</span> : null}
        {k.dropped ? <span className="text-good"> Its price has come down {usd(k.dropped)}: it isn&apos;t selling at its first price.</span> : null}
      </p>
      {cheaperElsewhere && (
        <p className="mt-1 font-semibold text-good">
          The same car is listed {cheaperElsewhere.where} for {usd(cheaperElsewhere.price)}, {usd(price! - cheaperElsewhere.price)} less:{" "}
          <ExternalLink href={cheaperElsewhere.url} className="link">open it</ExternalLink>. Ask this seller to match it.
        </p>
      )}
      {privateSeller && k.listings.some((l) => l.where === "by a dealer") && (
        <p className="mt-1 font-semibold text-warn">
          A dealer lists this same VIN, but this ad says private seller: it may be the dealer posing as a private seller, or someone using the dealer&apos;s car to take a deposit. See the title in the seller&apos;s name before any money.
        </p>
      )}
      {k.milesSpread && (
        <p className="mt-1 text-warn">Its listings disagree on miles ({mi(k.milesSpread.low)} and {mi(k.milesSpread.high)}): ask for a photo of the odometer.</p>
      )}
      {k.listings.length > 1 && (
        <ul className="nums mt-2 text-sm">
          {k.listings.map((l) => (
            <li key={l.url}>
              {usd(l.price)} {l.where}{l.miles != null ? `, ${mi(l.miles)}` : ""}, last seen {day(l.lastSeen)}
              <CarOptions className="" car={`this car ${l.where}`} url={l.url} place={l.place ?? null} fill={carFill({ name: "", price: l.price, miles: l.miles, vin, url: l.url })} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-sm text-muted">From the listings your <Link href="/searches" className="link">Auto searches</Link> stored. Free: no lookups used.</p>
    </div>
  );
}
