"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { similarFoundAction } from "@/app/actions/searches";
import { ExternalLink } from "@/components/ExternalLink";
import { mi, usd } from "@/lib/format";
import type { SimilarCar } from "@/lib/searches/similar";

type Props = { make: string; model: string; hybrid: boolean | null; year: number; miles: number; cost: number; feeKnown: boolean; url: string | null; vin: string | null };

/**
 * "Your searches found similar cars for less": cheaper comparable cars from the owner's own stored listings, with
 * links, for the offer. Free (no lookups). Nothing shows when there are none.
 */
export function SimilarFound(p: Props) {
  const key = `${p.make}|${p.model}|${p.hybrid}|${p.year}|${p.miles}|${p.cost}|${p.url}|${p.vin}`;
  const [got, setGot] = useState<{ key: string; cars: SimilarCar[] } | null>(null);
  useEffect(() => {
    let live = true;
    similarFoundAction({ make: p.make, model: p.model, hybrid: p.hybrid === true, year: p.year, miles: p.miles, cost: p.cost, url: p.url, vin: p.vin })
      .then((cars) => live && setGot({ key, cars }))
      .catch(() => live && setGot({ key, cars: [] }));
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const cars = got?.key === key ? got.cars : [];
  if (!cars.length) return null;
  return (
    <div className="card mt-4 text-[0.95rem]">
      <p>
        <strong>Your searches found {cars.length === 1 ? "a similar car" : `${cars.length} similar cars`} for less</strong>
        {p.feeKnown ? "" : " (compared before this car's dealer fee, which isn't known)"}. Quote {cars.length === 1 ? "it" : "them"} when you make your offer:
      </p>
      <ul className="nums mt-2 space-y-1">
        {cars.map((c) => (
          <li key={c.url}>
            <strong>{usd(c.cost)}</strong>: {c.title}, {mi(c.miles)}{c.state ? `, ${c.state}` : ""}, {c.where}, <span className="text-good">{usd(c.saves)} less</span>.{" "}
            <ExternalLink href={c.url} className="link">Open it</ExternalLink>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-sm text-muted">
        A model year either side, similar or fewer miles, seen in your <Link href="/searches" className="link">Auto searches</Link> in the last 7 days; price plus any known dealer fee. Free: no lookups used.
      </p>
    </div>
  );
}
