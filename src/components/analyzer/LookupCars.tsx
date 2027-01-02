"use client";

import { useState, type ReactNode } from "react";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { feeIsExact } from "@/lib/deal/fees";
import { HEAVY_USE_PER_YEAR, milesPerYear } from "@/lib/deal/insights";
import { carName, type MarketCar } from "@/lib/deal/market";
import type { RankedCar } from "@/lib/deal/rank";
import { mi, usd } from "@/lib/format";
import { aboutMiles } from "@/lib/geo/distance";
import { carFill } from "@/lib/listing/paste";

/**
 * The cars a live lookup found (the Deal finder, the in-app search). Nobody has checked them, so they carry facts only:
 * price, miles, distance and the gap to a typical price; never a deal label, green or a recommendation (the owner,
 * 2026-12-26: no car is recommended anywhere before the complete check). `PricesOnly` says so above each list.
 */
export function PricesOnly() {
  return <p className="mt-1 max-w-[68ch] text-sm">Prices only: none of these cars has been checked. &ldquo;Paste in VinVerdict&rdquo; on a car puts it in the checker for the full check.</p>;
}

export const carTitle = (c: MarketCar) => carName(c);
/** A found car's options: open it, or paste it in the box at the top of this page. */
export const Options = ({ c, children }: { c: MarketCar; children?: ReactNode }) => (
  <CarOptions car={carTitle(c)} url={c.url} place={[c.city, c.state].filter(Boolean).join(", ") || null} fill={carFill({ name: carTitle(c), price: c.price, miles: c.miles, vin: c.vin, place: [c.city, c.state].filter(Boolean).join(", "), url: c.url })}>{children}</CarOptions>
);

/** Where a car's out-the-door cost and distance come from (the buyer's state and ZIP). */
type Cost = (c: MarketCar) => { total: number } | null;
type Away = (c: MarketCar) => number | null;

/** Cars at a miles-a-year limit, furthest under a typical price for their year and miles first. */
export function LowMilesCars({ cars, otdOf, away }: { cars: (MarketCar & { cost: number; below: number | null })[]; otdOf: Cost; away: Away }) {
  return (
    <ol className="mt-3 space-y-2">
      {cars.map((c, i) => (
        <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-border pt-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="text-muted">{i + 1}.</span> {carTitle(c)}, {mi(c.miles)} <span className="text-sm text-muted">(about {milesPerYear(c.miles!, c.year!).toLocaleString("en-US")} a year)</span>
            <span className="block text-sm text-muted">
              {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}{away(c) != null ? ` (${aboutMiles(away(c)!)})` : ""}
              {c.daysListed != null ? ` · listed ${c.daysListed} days${c.daysListed > 150 ? " (ask why it hasn't sold, and that it's still there)" : ""}` : ""}{c.oneOwner ? " · listed as one owner" : ""}{c.cleanTitle ? " · listed as clean title" : ""}
              {c.below != null ? ` · ${c.below >= 0 ? `about ${usd(c.below)} under` : `about ${usd(-c.below)} over`} typical for its year and miles` : ""}
            </span>
          </span>
          <span className="nums text-right">
            <strong>{usd(otdOf(c)?.total ?? c.cost)}</strong> <span className="text-sm text-muted">out the door{c.fee?.amount == null ? " + fee" : ""}</span>
          </span>
          <div className="basis-full"><Options c={c} /></div>
        </li>
      ))}
    </ol>
  );
}

/** Newer or lower-mileage cars for about the same money. `mine`: this car's out-the-door cost; `cost`: its price plus fee. */
export function SameMoneyCars({ cars, year, miles, mine, cost, otdOf, away }: { cars: (MarketCar & { cost: number; below: number | null })[]; year: number; miles: number; mine: number; cost: number; otdOf: Cost; away: Away }) {
  return (
    <ul className="mt-2 space-y-1.5">
      {cars.map((c) => {
        const diff = (otdOf(c)?.total ?? c.cost) - mine;
        return (
          <li key={c.id}>
            <span className="nums font-semibold">{Math.abs(diff) < 50 ? "Same money" : diff > 0 ? `${usd(diff)} more` : `${usd(-diff)} less`}</span>{" "}
            out the door{c.fee?.amount == null ? " before its dealer fee" : ""}: a {carTitle(c)} with {mi(c.miles)}{c.miles != null && c.year != null ? ` (about ${milesPerYear(c.miles, c.year).toLocaleString("en-US")} a year${milesPerYear(c.miles, c.year) > HEAVY_USE_PER_YEAR ? ": heavy use too" : ""})` : ""}
            {c.year! > year ? ` (${c.year! - year} year${c.year! - year === 1 ? "" : "s"} newer)` : ""}
            {c.miles! < miles ? ` (${mi(miles - c.miles!)} fewer)` : ""}, {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}
            {away(c) != null ? ` (${aboutMiles(away(c)!)})` : ""}
            {c.below != null && c.below > 0 ? <span className="text-sm text-muted"> · about {usd(c.below)} under typical for its year and miles</span> : null}
            {c.year! > year && c.cost < cost ? <span className="text-sm text-muted"> (newer and cheaper: check its title and history first)</span> : null}
            <Options c={c} />
          </li>
        );
      })}
    </ul>
  );
}

export function ProofCard({ c, otd, away, sameColor, myColor }: { c: RankedCar; otd: number | null; away: number | null; sameColor: boolean; myColor: string | null }) {
  // Some dealers' photo hosts refuse to be shown on another site: then the plain "no photo" panel.
  const [broken, setBroken] = useState(false);
  return (
    <li className="card flex flex-col overflow-hidden p-0">
      {c.photo && !broken ? (
        // A dealer's own photo, shown as-is (no referrer sent).
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`https://${c.photo.replace(/^https?:\/\//i, "")}`} alt={carTitle(c)} referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} className="aspect-[4/3] w-full bg-surface-muted object-cover" />
      ) : (
        <div className="flex aspect-[4/3] w-full items-center justify-center bg-surface-muted text-sm text-muted">{c.photo ? "Photo on the listing" : "No photo in the listing"}</div>
      )}
      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="font-semibold [overflow-wrap:anywhere]">{carTitle(c)}</p>
        <p className="nums">
          <strong className="text-lg">{otd != null ? usd(otd) : usd(c.cost)}</strong>
          <span className="text-sm text-muted"> out the door{c.fee?.amount == null ? " + fee" : ""}</span>
        </p>
        <p className="nums text-sm text-muted">
          {usd(c.price)} price{c.fee?.amount ? ` + ${usd(c.fee.amount)} fee${c.fee && !feeIsExact(c.fee) ? " (max)" : ""}` : c.fee?.source === "private" ? ", private seller" : c.fee?.source === "included" ? ", fees included" : ""} · {mi(c.miles)}{c.miles != null && c.year != null ? ` (${milesPerYear(c.miles, c.year).toLocaleString("en-US")}/yr)` : ""}
        </p>
        <p className="text-sm text-muted">
          {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}{away != null ? ` (${aboutMiles(away)})` : ""}
          {c.daysListed != null ? ` · listed ${c.daysListed} days` : ""}
          {sameColor ? ` · same colour (${myColor})` : c.color ? ` · ${c.color}` : ""}
          {c.cleanTitle ? " · listed as clean title" : ""}
        </p>
        <div className="mt-auto">
          <Options c={c}>{c.carfaxUrl && <ExternalLink href={c.carfaxUrl} className="link">Its Carfax</ExternalLink>}</Options>
        </div>
      </div>
    </li>
  );
}
