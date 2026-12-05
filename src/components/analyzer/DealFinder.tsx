"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { findMarketAction } from "@/app/actions/deal-market";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import type { Analysis } from "@/lib/analyze";
import { readBuyerZip } from "@/lib/buyer-zip";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { collectHref, loadCollected } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { dealerMessage, excludedAddOns, feesIncluded, findLinks, leverage, siteRating } from "@/lib/deal/offer";
import { rankDeal, TIER_MEANS, TIER_TEXT, type DealTier } from "@/lib/deal/rank";
import type { DealSummary } from "@/lib/deal/summary";
import { DealChart } from "./DealChart";
import { mi, usd } from "@/lib/format";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { STATES } from "@/lib/geo/zip";
import { colorIn } from "@/lib/listing/parse";

const TIER_TONE: Record<DealTier, string> = { great: "bg-good-soft text-good", good: "bg-good-soft text-good", fair: "bg-warn-soft text-warn", overpay: "bg-bad-soft text-bad", suspect: "bg-bad-soft text-bad" };
const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The Deal finder: this car's out-the-door price, where it ranks among similar cars for sale (nationwide for the
 * owner, plus anything collected with the Collect bookmark), the deal label, what to offer as out-the-door
 * numbers, the cars to show the dealer (each with its link), and a message to send.
 */
export function DealFinder({ m, owner, onSummary }: { m: Analysis; owner: boolean; onSummary?: (d: DealSummary | null) => void }) {
  const l = m.listing;
  const d = m.decoded;
  const year = d?.year ?? l.year;
  const make = d?.make ? d.make.charAt(0) + d.make.slice(1).toLowerCase() : l.make;
  const model = d?.model ?? l.model;
  const hybrid = /hev|hybrid|electric/i.test(d?.electrification ?? "") ? true : d ? (d.electrification ? null : false) : /\bhybrid\b/i.test(m.text) ? true : null;
  const price = l.price;
  const miles = l.miles;
  const included = feesIncluded(m.text);
  const addOns = useMemo(() => excludedAddOns(m.text), [m.text]);
  const lev = useMemo(() => leverage(m.text), [m.text]);
  const site = useMemo(() => siteRating(m.text, l.price), [m.text, l.price]);

  const [buyer, setBuyer] = useState<{ zip: string; state: keyof typeof STATES } | null>(null);
  const [collected, setCollected] = useState<MarketCar[]>([]);
  useEffect(() => {
    const read = () => setCollected(loadCollected());
    // This device's saved ZIP and collected listings: outside sources, read once and when they change.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBuyer(readBuyerZip());
    read();
    window.addEventListener("vv-collected", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("vv-collected", read);
      window.removeEventListener("storage", read);
    };
  }, []);

  const [market, setMarket] = useState<{ cars: MarketCar[]; found: number; notes: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const collectRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    collectRef.current?.setAttribute("href", collectHref(window.location.origin));
  }, []);

  const ready = year != null && make && model && price != null && miles != null;
  const target = ready ? { price: price!, miles: miles!, year: year!, hybrid, model: model! } : null;
  // Buyer's filters: only cars stated clean title, only this car's colour (smaller groups; no new lookup).
  const [cleanOnly, setCleanOnly] = useState(false);
  const [colorOnly, setColorOnly] = useState(false);
  const pool = useMemo(() => [...(market?.cars ?? []), ...collected].filter((c) => (!cleanOnly || c.cleanTitle === true) && (!colorOnly || (!!l.exteriorColor && !!c.color && colorIn(c.color) === l.exteriorColor))), [market, collected, cleanOnly, colorOnly, l.exteriorColor]);
  const rank = useMemo(() => (target ? rankDeal(target, pool) : null), [target?.price, target?.miles, target?.year, target?.hybrid, target?.model, pool]); // eslint-disable-line react-hooks/exhaustive-deps

  // Out the door at a given price, in the buyer's state (the dealer's fees are in the price when the ad says so).
  const otd = (p: number) => {
    if (!buyer || !year) return null;
    const r = outTheDoor({ state: buyer.state, price: p, docFee: included ? 0 : l.docFee, seller: l.sellerType === "private" ? "private" : "dealer", modelYear: year, inspection: 0, nj: { weightClass: "light", financed: false } });
    return { total: Math.round(r.total), lines: r.lines.filter((x) => x.amount > 0) };
  };
  const mine = price != null ? otd(price) : null;
  const nj = buyer?.state === "NJ";

  const carName = [year, make, model, hybrid ? "Hybrid" : null, d?.trim].filter(Boolean).join(" ");
  // Evidence is only ever a car that's cheaper than this one after adjusting for miles: a pricier one helps the dealer.
  const ev = rank && price != null ? rank.cars.filter((c) => c.url && c.adjusted < price).slice(0, 5) : [];
  // How far each car is from the buyer (their saved ZIP's area; rough, said as "about"), and whether it's this car's colour.
  const home = buyer?.zip ? zipPoint(buyer.zip) : null;
  const away = (c: MarketCar) => (home && c.lat != null && c.lng != null ? milesBetween(home, { lat: c.lat, lng: c.lng }) : null);
  const myColor = l.exteriorColor;
  const sameColor = (c: MarketCar) => !!myColor && !!c.color && colorIn(c.color) === myColor;
  const near = rank && home ? rank.cars.filter((c) => c.url && (away(c) ?? Infinity) <= 200).slice(0, 3) : [];
  const offerOtd = rank ? otd(rank.offers.target) : null;
  // Kept with the car when it's saved (My cars / My list), so saved cars can be compared on it.
  const summaryKey = rank ? `${rank.tier}|${rank.n}|${rank.cheaperShare}|${offerOtd?.total}|${buyer?.state}` : "";
  useEffect(() => {
    if (!onSummary) return;
    if (!rank) return onSummary(null);
    onSummary({
      tier: rank.tier, cheaperThan: Math.round((1 - rank.cheaperShare) * 100), n: rank.n, belowMiddle: Math.round(rank.belowMiddle * 1000) / 1000,
      otd: price != null ? otd(price)?.total ?? null : null, openOtd: otd(rank.offers.opening)?.total ?? null,
      aimOtd: otd(rank.offers.target)?.total ?? null, walkOtd: otd(rank.offers.walkAway)?.total ?? null,
      state: buyer?.state ?? null, at: new Date().toISOString(),
    });
  }, [summaryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const message = rank && offerOtd
    // Nearby cheaper cars first in the message (a dealer can't wave those off), then the cheapest anywhere.
    ? dealerMessage({ car: carName, vinTail: l.vin ? l.vin.slice(-6) : null, offerOtd: offerOtd.total, offerPrice: rank.offers.target, evidence: [...ev.filter((c) => (away(c) ?? Infinity) <= 200), ...ev.filter((c) => !((away(c) ?? Infinity) <= 200))], addOns, days: lev.days, dropped: lev.dropped })
    : null;

  if (price == null) return null;
  return (
    <section className="border-t border-border pt-8" id="deal-finder">
      <h2 className="section-title">Deal finder</h2>
      <p className="max-w-2xl text-muted">
        The real number to compare is the out-the-door price. Here it is for this car, where it ranks among similar cars for sale, and what to offer.
      </p>

      {/* Out the door */}
      {mine && buyer && (
        <div className="card mt-5">
          <p className="text-lg">
            Out the door in {STATES[buyer.state]}: <strong className="nums">{usd(mine.total)}</strong>
            {!nj && <span className="text-sm text-muted"> plus {STATES[buyer.state]}&apos;s title and registration</span>}
          </p>
          <ul className="nums mt-2 text-sm text-muted">
            {mine.lines.map((x) => (
              <li key={x.label}>{x.label}: {usd(x.amount)}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">
            {included ? "The ad says its price already includes the dealer's fees, so no doc fee is added. " : l.docFee ? "" : "The ad lists no dealer doc fee: ask for it before you go, it's added to the price. "}
            Tax and fees are for {buyer.zip ? `ZIP ${buyer.zip}` : STATES[buyer.state]} (change your ZIP in the price check above).
          </p>
          {site && (
            <p className="mt-2 text-sm">
              The listing site&apos;s own rating{site.label ? <>: <strong>{site.label}</strong></> : ""}
              {site.diff != null ? `, ${usd(Math.abs(site.diff))} ${site.diff < 0 ? "below" : "above"} its market estimate${site.marketValue ? ` of about ${usd(site.marketValue)}` : ""}` : ""}
              . That&apos;s the site&apos;s figure, not VinVerdict&apos;s: the ranking below is worked out from the cars for sale themselves.
            </p>
          )}
          {addOns.length > 0 && (
            <p className="mt-2 font-semibold text-warn">
              The ad leaves {addOns.join(", ")} out of its price: that&apos;s an extra the dealer will try to add at signing. Refuse it; the out-the-door price above has none.
            </p>
          )}
        </div>
      )}

      {/* Similar cars */}
      <div className="mt-6">
        {!ready ? (
          <p className="text-muted">Add the car&apos;s year, model and miles (Fix in &quot;What we read from the ad&quot;) to compare it with similar cars.</p>
        ) : owner ? (
          !market && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={searching}
              onClick={() =>
                startSearch(async () => {
                  setError(null);
                  const r = await findMarketAction({ vin: l.vin, make: make!, model: model!, year: year!, miles: miles!, hybrid });
                  if (r.status === "error") setError(r.message);
                  else setMarket({ cars: r.cars, found: r.found, notes: r.notes });
                })
              }
            >
              {searching ? "Searching the whole US…" : `Find similar ${year} ${model}${hybrid ? " Hybrids" : "s"} nationwide`}
            </button>
          )
        ) : (
          <p className="text-muted">The nationwide search is for the owner&apos;s account. Collect listings yourself below and they&apos;re compared here.</p>
        )}
        {error && <p role="alert" className="mt-2 text-bad">{error}</p>}
        {market?.notes.map((n) => <p key={n} className="mt-2 text-sm text-muted">{n}</p>)}
        {(market || collected.length > 0) && ready && (
          <fieldset className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[0.95rem]">
            <legend className="sr-only">Compare only</legend>
            <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={cleanOnly} onChange={(e) => setCleanOnly(e.target.checked)} />Only cars stated clean title</label>
            {l.exteriorColor && <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={colorOnly} onChange={(e) => setColorOnly(e.target.checked)} />Only {l.exteriorColor} cars</label>}
            <span className="text-sm text-muted">Fewer cars, so the label is less sure. Most listings don&apos;t state their title.</span>
          </fieldset>
        )}

        {rank ? (
          <div className="mt-5 space-y-5">
            <div>
              <p className="flex flex-wrap items-center gap-3">
                <span className={`tag text-base ${TIER_TONE[rank.tier]}`}>{TIER_TEXT[rank.tier]}</span>
                <span>
                  {rank.cheaperShare <= 0 ? "Cheaper than all" : `Cheaper than ${pct(1 - rank.cheaperShare)}`} of the {rank.n} similar cars for sale. {TIER_TEXT[rank.tier].replace(": avoid", "")} means {TIER_MEANS[rank.tier]}.
                </span>
              </p>
              {rank.tierNote && <p className={rank.tier === "suspect" ? "mt-2 font-semibold text-bad" : "mt-1 text-sm text-muted"}>{rank.tierNote}</p>}
              <p className="mt-1 text-sm text-muted">
                Similar: {rank.rule.years[0] === rank.rule.years[1] ? rank.rule.years[0] : `${rank.rule.years[0]}–${rank.rule.years[1]}`} {model}
                {hybrid ? " hybrids" : ""}, {mi(rank.rule.miles[0])} to {mi(rank.rule.miles[1])}, {owner && market ? "anywhere in the US" : "from your collected listings"}
                {rank.rule.widened.length ? ` (widened to ${rank.rule.widened.join(" and ")}: too few closer matches)` : ""}. Reported accidents left out.
                {rank.leftOut ? ` ${rank.leftOut === 1 ? "One listing" : `${rank.leftOut} listings`} priced 30% or more below the rest left out too (possible scam bait, or damage the ad doesn't mention): not a price to compare with or quote.` : ""}
                {rank.per10kMiles != null ? ` Prices moved to this car's miles: about ${pct(Math.abs(rank.per10kMiles))} per 10,000 miles, measured on these cars.` : ""}
                {included ? " This car's price includes its dealer fees and most others' don't, so if anything it's ranked a little worse than it is." : ""}
              </p>
            </div>

            {price != null && miles != null && <DealChart cars={rank.cars} price={price} miles={miles} median={rank.lines.p50} per10k={rank.per10kMiles} />}

            <div className="card">
              <h3 className="font-semibold">What to offer (out the door{buyer ? `, ${STATES[buyer.state]}` : ""})</h3>
              {rank.offers.alreadyCheapest ? (
                <p className="mt-2">{rank.tier === "suspect" ? "First make sure the car is real: see it, the title and the seller's ID in person, and pay nothing before that. If it all checks out, pay" : "It's already the cheapest similar car found. Pay"} no more than {usd(otd(price)?.total ?? price)} out the door, with no add-ons.</p>
              ) : (
                <div className="overflow-x-auto"><table className="nums mt-2 w-full max-w-lg text-left">
                  <tbody>
                    {([["Open with", rank.offers.opening, "the cheapest similar car, adjusted to this one's miles"], ["Aim for", rank.offers.target, rank.offers.targetIsMidpoint ? "halfway between the two" : "the top-10% line"], ["Walk away above", rank.offers.walkAway, rank.offers.walkAway >= price ? "its asking price, already below the top-quarter line" : "the top-quarter line (a Good deal)"]] as const).map(([k, p, why]) => (
                      <tr key={k} className="border-t border-border">
                        <th className="py-1.5 pr-3 font-semibold">{k}</th>
                        <td className="py-1.5 pr-3">{usd(otd(p)?.total ?? p)}</td>
                        <td className="py-1.5 text-sm text-muted">{usd(p)} price · {why}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
              {(lev.days || lev.dropped) && (
                <p className="mt-2 text-sm">
                  Leverage from the ad: {lev.days ? `listed ${lev.days} days` : ""}
                  {lev.days && lev.dropped ? ", " : ""}
                  {lev.dropped ? `already dropped ${usd(lev.dropped)}` : ""}.
                </p>
              )}
            </div>

            {ev.length === 0 && (
              <p>No similar car is cheaper than this one once miles are taken into account: it&apos;s among the cheapest listed. Negotiate the add-ons and fees, not the price.</p>
            )}
            {ev.length > 0 && (
              <div>
                <h3 className="font-semibold">Similar cars to show the dealer</h3>
                <ul className="mt-2 divide-y divide-border border-y border-border">
                  {ev.map((c) => (
                    <li key={c.id} className="py-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {[c.year, c.make, c.model, c.hybrid ? "Hybrid" : null, c.trim].filter(Boolean).join(" ")}
                          {c.color ? `, ${c.color}` : ""}
                        </span>
                        <span className="nums font-semibold">{usd(c.price)}</span>
                      </div>
                      <p className="nums text-sm text-muted">
                        {c.miles != null ? mi(c.miles) : "miles not listed"} · {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}
                        {away(c) != null ? ` (${aboutMiles(away(c)!)} from you)` : ""}
                        {sameColor(c) ? ` · same colour (${myColor})` : ""} · {c.source === "you" ? "you collected it" : c.source === "marketcheck" ? "MarketCheck" : "Auto.dev"}
                        {c.daysListed != null ? ` · listed ${c.daysListed} days` : ""} · {c.cleanTitle ? "clean title" : "title not stated"}, accidents {c.accident === "none" ? "none reported" : "not known"} · about {usd(c.adjusted)} at this car&apos;s miles
                      </p>
                      <p className="text-sm">
                        {c.url && <ExternalLink href={c.url} className="link font-semibold">Open the listing</ExternalLink>}
                        {c.carfaxUrl && <> · <ExternalLink href={c.carfaxUrl} className="link">Its Carfax</ExternalLink></>}
                      </p>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-sm text-muted">Open each before you quote it: check it&apos;s still for sale, the miles, and its Carfax for accidents.</p>
              </div>
            )}

            {home ? (
              near.length > 0 ? (
                <div>
                  <h3 className="font-semibold">Closest similar cars (within 200 miles of ZIP {buyer?.zip})</h3>
                  <p className="text-sm text-muted">A dealer can wave off a car across the country; these are close enough to go and see.</p>
                  <ul className="mt-2 space-y-1.5">
                    {near.map((c) => (
                      <li key={c.id} className="text-[0.95rem]">
                        <span className="nums font-semibold">{usd(c.price)}</span> {[c.year, c.model, c.hybrid ? "Hybrid" : null, c.trim].filter(Boolean).join(" ")}, {c.miles != null ? mi(c.miles) : "miles not listed"},{" "}
                        {[c.city, c.state].filter(Boolean).join(", ")} ({aboutMiles(away(c)!)}){sameColor(c) ? `, same colour` : ""}{" "}
                        {c.url && <ExternalLink href={c.url} className="link">Open</ExternalLink>}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted">No similar car found within 200 miles of ZIP {buyer?.zip}: the ones above are farther away.</p>
              )
            ) : (
              <p className="text-sm text-muted">Save your ZIP in the price check above to see how far each car is and the closest ones.</p>
            )}

            {message && (
              <div>
                <h3 className="font-semibold">Message to send the dealer</h3>
                <pre className="card mt-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{message}</pre>
                <CopyButton text={message} label="Copy the message" className="btn btn-secondary mt-2" />
                <p className="mt-2 text-sm">
                  When the dealer sends the buyer&apos;s order, check it in <Link href="/deal" className="link font-semibold">Deal check</Link>: every line is
                  marked right, wrong or remove, so nothing gets added above {offerOtd ? usd(offerOtd.total) : "your number"} out the door.
                </p>
              </div>
            )}

            <details>
              <summary className="cursor-pointer text-muted hover:text-foreground">All {rank.n} similar cars, cheapest first</summary>
              <div className="overflow-x-auto">
              <table className="nums mt-2 w-full text-left text-sm">
                <thead>
                  <tr className="text-muted"><th className="py-1">Car</th><th>Miles</th><th>Price</th><th>At this car&apos;s miles</th><th>Colour</th><th>Where</th><th></th></tr>
                </thead>
                <tbody>
                  {rank.cars.map((c) => (
                    <tr key={c.id} className="border-t border-border">
                      <td className="py-1 pr-2">{[c.year, c.trim].filter(Boolean).join(" ")}</td>
                      <td className="pr-2">{c.miles != null ? c.miles.toLocaleString("en-US") : "?"}</td>
                      <td className="pr-2">{usd(c.price)}</td>
                      <td className="pr-2">{usd(c.adjusted)}</td>
                      <td className="pr-2">{c.color ?? ""}</td>
                      <td className="pr-2">{c.state ?? c.dealer}{away(c) != null ? ` · ${Math.round(away(c)! / 10) * 10} mi` : ""}</td>
                      <td>{c.url && <ExternalLink href={c.url} className="link">Open</ExternalLink>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </details>
          </div>
        ) : (
          (market || collected.length > 0) && ready && <p className="mt-3 text-muted">No similar cars found yet (same model{hybrid ? " and hybrid" : ""}, within a year and 25,000 miles){cleanOnly || colorOnly ? ": untick the filters above to compare with more" : ". Collect some below"}.</p>
        )}
      </div>

      {/* Find more */}
      {ready && (
        <div className="mt-8">
          <h3 className="font-semibold">Find more like it (Facebook, Craigslist and everywhere else)</h3>
          <ul className="mt-2 space-y-1.5">
            {findLinks({ year: year!, make: make!, model: model!, hybrid, miles: miles!, maxPrice: price }).map((x) => (
              <li key={x.site}>
                <ExternalLink href={x.href} className="link font-semibold">{x.site}</ExternalLink> <span className="text-sm text-muted">{x.note}</span>
              </li>
            ))}
          </ul>
          <div className="card mt-4">
            <p className="font-semibold">Collect a whole results page in one click</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-[0.95rem]">
              <li>Drag this to your bookmarks bar (Ctrl+Shift+B shows it): <a ref={collectRef} onClick={(e) => e.preventDefault()} title="Drag me to your bookmarks bar" className="btn btn-secondary ml-1 cursor-grab py-1">Collect for VinVerdict</a></li>
              <li>Open a search above and scroll to the bottom so the cars load. AutoTempest is the quickest: one page shows Carvana, Cars.com, Autotrader and more (75 cars in one click when tested). Facebook Marketplace and Craigslist work too.</li>
              <li>Click the bookmark. Every car on the page, with its link, joins this comparison (kept on this device). Repeat for more pages or sites.</li>
            </ol>
            <p className="mt-2 text-sm text-muted">
              It reads only the page you have open, in your own browser, like copying each listing by hand. {collected.length ? `${collected.length} collected so far.` : ""}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
