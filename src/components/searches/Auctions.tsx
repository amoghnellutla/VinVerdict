"use client";

import type { ReactNode } from "react";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { carFill } from "@/lib/listing/paste";
import { bidAtMost, daysLeft, type AuctionLot } from "@/lib/auctions/gsa";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { carName } from "@/lib/deal/market";
import { aboutMiles, milesBetween, zipPoint, type Point } from "@/lib/geo/distance";
import type { StateCode } from "@/lib/geo/zip";
import { NICB_VINCHECK, vinSearchLink } from "@/lib/searches/export";
import type { Reviewed } from "@/lib/searches/review";

export type AuctionsInfo = {
  /** Lots that fit this search (make, model, years, hybrid, miles) and pass the strict filter, with NHTSA's VIN check. */
  lots: (AuctionLot & { vinMatch: boolean | null })[];
  /** Lots that fit the search but failed the strict filter, with why. */
  turnedDown: { title: string; why: string }[];
  /** Vehicle lots GSA lists right now, nationwide. */
  checked: number;
} | null;

export const AUCTION_RADIUS = 300;
const name = (l: AuctionLot) => carName({ year: l.year, make: l.make, model: l.model, trim: null, hybrid: l.hybrid }) || l.title;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Auctions for this search (GSA Auctions for now): only cars that run and drive with no damage in the lot's own
 * words, within 300 miles when the buyer's ZIP is known; the current bid, the end date, and "Bid at most $X" so the
 * bid plus tax, title and registration stays under the cheapest comparable car to buy outright.
 */
export function Auctions({ info, reviewed, home, state, otd, options, heldBy }: { info: AuctionsInfo; reviewed: Reviewed[]; home: Point | null; state: StateCode | null; otd: (r: Reviewed) => number | null; /** A found car's own options. */ options: (r: Reviewed) => ReactNode; /** What keeps a found car off Best so far; null when it's on it. */ heldBy: (r: Reviewed) => string | null }) {
  if (!info) return null;
  const now = new Date();
  const lots = info.lots
    .map((l) => {
      const p = zipPoint(l.zip);
      return { ...l, distance: home && p ? milesBetween(home, p) : null };
    })
    .filter((l) => l.distance == null || l.distance <= AUCTION_RADIUS)
    .sort((a, b) => daysLeft(a.endsOn, now) - daysLeft(b.endsOn, now));
  // The cheapest comparable car to buy outright: a model year either side, within 25,000 miles, nothing serious,
  // no title question, still listed; by its out-the-door cost.
  const comparable = (l: AuctionLot) =>
    reviewed
      .filter((r) => !r.stop && !r.titleRisk && !r.maybeSold && !r.car.miss && r.car.year != null && l.year != null && Math.abs(r.car.year - l.year) <= 1 && (l.miles == null || (r.car.miles != null && Math.abs(r.car.miles - l.miles) <= 25_000)))
      .map((r) => ({ r, total: otd(r) }))
      .filter((x): x is { r: Reviewed; total: number } => x.total != null)
      .sort((a, b) => a.total - b.total)[0] ?? null;
  const totalAt = (l: AuctionLot) => (bid: number) =>
    state && l.year ? Math.round(outTheDoor({ state, price: bid, docFee: 0, seller: "private", modelYear: l.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total) : null;

  return (
    <div className="card">
      <h3 className="font-semibold">Auctions (GSA, government vehicles)</h3>
      <p className="text-sm text-muted">
        {info.checked} vehicles are up for auction on GSA Auctions nationwide right now. Shown: the ones that fit this search, run and drive with no damage in the lot&apos;s own words
        {home ? `, within ${AUCTION_RADIUS} miles of you` : " (add your ZIP to the search to limit them to 300 miles)"}. Sold as is: no test drive, you pay within days and pick it up yourself. Nobody has checked these cars&apos; titles or accident history: a bid limit is only the price math, so run the VIN before you bid.
        Government cars come with an SF-97 to register them (a branded one when sold as salvage).
      </p>
      {lots.length === 0 ? (
        <p className="mt-2 text-sm">No GSA lot fits this search {home ? `within ${AUCTION_RADIUS} miles ` : ""}right now.{info.turnedDown.length ? ` ${info.turnedDown.length} that fit were turned down: ${info.turnedDown.slice(0, 3).map((t) => `${t.title} (${t.why})`).join("; ")}.` : ""}</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {lots.map((l) => {
            const left = daysLeft(l.endsOn, now);
            const comp = comparable(l);
            const max = comp ? bidAtMost(comp.total, totalAt(l)) : null;
            const search = vinSearchLink(l.vin);
            return (
              <li key={l.id} className="border-t border-border pt-2">
                <p className="font-semibold [overflow-wrap:anywhere]">{name(l)}</p>
                <p className="nums text-sm">
                  {l.bid ? <>Current bid <strong>{usd(l.bid)}</strong>{l.bidders ? ` (${l.bidders} bidder${l.bidders === 1 ? "" : "s"})` : ""}</> : "No bids yet"}
                  {" · "}
                  <span className={left <= 1 ? "font-semibold text-warn" : ""}>{left < 0 ? "ended" : left === 0 ? "ends today" : `ends in ${left} day${left === 1 ? "" : "s"}`} ({l.endsOn}; the time is on the lot page)</span>
                </p>
                <p className="nums text-sm text-muted">
                  {l.miles != null ? `${l.miles.toLocaleString("en-US")} mi` : "miles not given"} · {[l.city, l.state].filter(Boolean).join(", ")}
                  {l.distance != null ? ` (${aboutMiles(l.distance)})` : ""}
                  {l.vin ? ` · VIN ${l.vin}` : ""}
                  {l.vinMatch === true ? " (matches NHTSA)" : l.vinMatch === false ? "" : ""}
                </p>
                {l.vinMatch === false && <p className="text-sm text-bad">The VIN decodes to a different car than the lot says (NHTSA): ask GSA before bidding.</p>}
                {l.openRecall && <p className="text-sm text-warn">The lot says it has an open recall: a dealer fixes it free, but plan the visit.</p>}
                <p className="text-sm [overflow-wrap:anywhere]"><span className="font-semibold">Condition (the lot&apos;s words):</span> {l.condition || "not described"}</p>
                <p className="nums text-sm">
                  {max != null && comp ? (
                    <>
                      <span className="font-semibold">Bid at most {usd(max)}.</span> With tax, title and registration that stays under the {usd(comp.total)} out the door of a comparable{" "}
                      {carName(comp.r.car, { make: false })}
                      {comp.r.car.miles != null ? ` with ${comp.r.car.miles.toLocaleString("en-US")} miles` : ""} to buy outright. Buyer&apos;s fee: not known, check the lot&apos;s terms (any fee comes off this limit).
                    </>
                  ) : !state ? (
                    "Add your ZIP to the search for the bid limit (it needs your state's tax and fees)."
                  ) : comp ? (
                    "Even a $0 bid would cost more out the door than a comparable car to buy outright: skip it."
                  ) : (
                    "No comparable car in this search to set a bid limit against."
                  )}
                </p>
                {max != null && comp && (
                  <div className="mt-1 text-sm">
                    <span className="text-muted">That comparable car{heldBy(comp.r) ? ` only sets the limit, it isn't a pick (${heldBy(comp.r)})` : " is on Best so far"}:</span>
                    {options(comp.r)}
                  </div>
                )}
                {/* A bid isn't an asking price: the paste leaves it out. */}
                <CarOptions
                  car={`auction lot, ${name(l)}`}
                  url={l.url}
                  place={[l.city, l.state].filter(Boolean).join(", ") || null}
                  deep={null}
                  fill={carFill({ name: name(l), miles: l.miles, vin: l.vin, place: [l.city, l.state].filter(Boolean).join(", "), url: l.url })}
                  openLabel="Open the lot on GSA Auctions"
                >
                  {search && <ExternalLink href={NICB_VINCHECK} className="link">NICB VINCheck</ExternalLink>}
                  {search && <ExternalLink href={search} className="link">Search the VIN</ExternalLink>}
                </CarOptions>
                {l.instruction && <p className="text-xs text-muted [overflow-wrap:anywhere]">{l.instruction}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
