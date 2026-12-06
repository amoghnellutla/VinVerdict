"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { findMarketAction, type MarketState } from "@/app/actions/deal-market";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import type { Analysis } from "@/lib/analyze";
import { readBuyerZip } from "@/lib/buyer-zip";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { collectHref, loadCollected } from "@/lib/deal/collect";
import { FEE_SOURCE_TEXT, feeFor, feeIsExact, type Fee } from "@/lib/deal/fees";
import { betterForTheMoney, soldSummary, underPressure } from "@/lib/deal/insights";
import { nationalRank, priceAt, shareBelow } from "@/lib/deal/national";
import type { MarketCar } from "@/lib/deal/market";
import { dealerMessage, excludedAddOns, feesIncluded, findLinks, leverage, siteRating } from "@/lib/deal/offer";
import { rankDeal, TIER_MEANS, TIER_TEXT, type DealTier, type RankedCar } from "@/lib/deal/rank";
import type { DealSummary } from "@/lib/deal/summary";
import { DealChart } from "./DealChart";
import { mi, usd } from "@/lib/format";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { STATES, zipToState } from "@/lib/geo/zip";
import { colorIn } from "@/lib/listing/parse";

const TIER_TONE: Record<DealTier, string> = { great: "bg-good-soft text-good", good: "bg-good-soft text-good", fair: "bg-warn-soft text-warn", overpay: "bg-bad-soft text-bad", suspect: "bg-bad-soft text-bad" };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const carTitle = (c: MarketCar) => [c.year, c.make, c.model, c.hybrid ? "Hybrid" : null, c.trim].filter(Boolean).join(" ");
const feeKey = (vin: string | null, rest: string) => `vv-dealer-fee:${vin ?? rest}`;

/**
 * The Deal finder: one answer first (what to offer out the door, where to walk away), then the proof: where this car
 * ranks out the door (price + dealer fee, adjusted for miles) among similar cars for sale, the cheaper ones to show
 * the dealer with their photos and links, a better car for the same money, what similar cars sold for, and a message
 * to send. Nationwide for the owner (MarketCheck and Auto.dev, each dealer's fee read from its own website), plus
 * anything collected with the Collect bookmark.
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
  const storeKey = feeKey(l.vin, `${year}-${model}-${price}-${miles}`);

  const [buyer, setBuyer] = useState<{ zip: string; state: keyof typeof STATES } | null>(null);
  const [collected, setCollected] = useState<MarketCar[]>([]);
  const [youFee, setYouFee] = useState<number | null>(null);
  const [feeDraft, setFeeDraft] = useState("");
  useEffect(() => {
    const read = () => setCollected(loadCollected());
    // This device's saved ZIP, collected listings and the fee typed for this car: outside sources, read once and on change.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBuyer(readBuyerZip());
    try {
      const saved = Number(localStorage.getItem(storeKey));
      if (localStorage.getItem(storeKey) != null && Number.isFinite(saved)) setYouFee(saved);
    } catch {}
    read();
    window.addEventListener("vv-collected", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("vv-collected", read);
      window.removeEventListener("storage", read);
    };
  }, [storeKey]);
  const saveFee = (v: number | null) => {
    setYouFee(v);
    try {
      if (v == null) localStorage.removeItem(storeKey);
      else localStorage.setItem(storeKey, String(v));
    } catch {}
  };

  const [market, setMarket] = useState<Extract<MarketState, { status: "done" }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const collectRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    collectRef.current?.setAttribute("href", collectHref(window.location.origin));
  }, []);

  // This car's dealer fee: typed by the buyer, none for a private seller, in the price, in the ad, read from the
  // dealer's own website, or its state's legal maximum; else not known (and the buyer is asked for it).
  const dealerState = l.zip ? zipToState(l.zip) : null;
  const fee: Fee = feeFor({
    seller: l.sellerType === "private" ? "private" : l.sellerType === "dealer" ? "dealer" : null,
    price,
    feesIncluded: included || market?.targetDealerFee?.included ? true : null,
    state: dealerState,
    adFee: l.docFee,
    dealerFee: market?.targetDealerFee?.fee,
    youFee,
  });
  const feeAmt = fee.amount ?? 0;

  const ready = year != null && make && model && price != null && miles != null;
  const target = ready ? { price: price!, miles: miles!, year: year!, hybrid, model: model!, fee: fee.amount } : null;
  // Buyer's filters: only cars stated clean title, only this car's colour (smaller groups; no new lookup).
  const [cleanOnly, setCleanOnly] = useState(false);
  const [colorOnly, setColorOnly] = useState(false);
  const collectedWithFees = useMemo(() => collected.map((c) => ({ ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded, state: c.state }) })), [collected]);
  const pool = useMemo(() => [...(market?.cars ?? []), ...collectedWithFees].filter((c) => (!cleanOnly || c.cleanTitle === true) && (!colorOnly || (!!l.exteriorColor && !!c.color && colorIn(c.color) === l.exteriorColor))), [market, collectedWithFees, cleanOnly, colorOnly, l.exteriorColor]);
  const rank = useMemo(() => (target ? rankDeal(target, pool) : null), [target?.price, target?.miles, target?.year, target?.hybrid, target?.model, target?.fee, pool]); // eslint-disable-line react-hooks/exhaustive-deps
  const sold = useMemo(() => (target && market ? soldSummary(market.sold, target) : null), [market, target?.price, target?.miles, target?.year, target?.hybrid, target?.model]); // eslint-disable-line react-hooks/exhaustive-deps
  // The national answer (owner's search): this car among EVERY similar car for sale in the US.
  const nat = market?.national && price != null ? nationalRank({ price, fee: fee.amount }, market.national.stats, market.cheapest) : null;
  const better = rank && target ? betterForTheMoney(rank, pool, target, 3, nat?.lines.p10) : [];
  // What the answer rests on: the national picture when there is one, else the cars collected on this device.
  const head = nat
    ? { tier: nat.tier, tierNote: nat.tierNote, share: nat.share, n: nat.n, offers: nat.offers, national: true, exact: nat.exact, middle: nat.lines.p50 }
    : rank
      ? { tier: rank.tier, tierNote: rank.tierNote, share: rank.cheaperShare, n: rank.n, offers: rank.offers, national: false, exact: true, middle: rank.lines.p50 }
      : null;

  const otdIn = (p: number, docFee: number, seller: "dealer" | "private") => {
    if (!buyer || !year) return null;
    const r = outTheDoor({ state: buyer.state, price: p, docFee, seller, modelYear: year, inspection: 0, nj: { weightClass: "light", financed: false } });
    return { total: Math.round(r.total), lines: r.lines.filter((x) => x.amount > 0) };
  };
  const mySeller = l.sellerType === "private" ? "private" : "dealer";
  // Out the door for this car at a price + fee ("cost"), in the buyer's state.
  const otdAtCost = (cost: number) => otdIn(Math.max(0, cost - feeAmt), feeAmt, mySeller);
  // Out the door for another car, with its own fee, in the buyer's state.
  const otdOf = (c: MarketCar) => otdIn(c.price, c.fee?.amount ?? 0, c.seller === "private" ? "private" : "dealer");
  const mine = price != null ? otdIn(price, feeAmt, mySeller) : null;
  const nj = buyer?.state === "NJ";
  const feeKnown = fee.amount != null;

  const carName = [year, make, model, hybrid ? "Hybrid" : null, d?.trim].filter(Boolean).join(" ");
  // Evidence is only ever a car that's cheaper than this one out the door, after adjusting for miles.
  const ev = rank ? rank.cars.filter((c) => c.url && c.adjusted < rank.cost).slice(0, 5) : [];
  const home = buyer?.zip ? zipPoint(buyer.zip) : null;
  const away = (c: MarketCar) => (home && c.lat != null && c.lng != null ? milesBetween(home, { lat: c.lat, lng: c.lng }) : null);
  const myColor = l.exteriorColor;
  const sameColor = (c: MarketCar) => !!myColor && !!c.color && colorIn(c.color) === myColor;
  const nearFirst = [...ev.filter((c) => (away(c) ?? Infinity) <= 200), ...ev.filter((c) => !((away(c) ?? Infinity) <= 200))];
  const proof = nearFirst.slice(0, 3);
  const nearCheaper = ev.filter((c) => (away(c) ?? Infinity) <= 200).length;
  const offerOtd = head ? otdAtCost(head.offers.target) : null;
  const walkOtd = head ? otdAtCost(head.offers.walkAway) : null;
  const daysListed = lev.days;
  const pressured = underPressure(daysListed, sold?.midDays ?? null);

  // Kept with the car when it's saved (My cars / My list), so saved cars can be compared on it.
  const summaryKey = head ? `${head.tier}|${head.n}|${head.share}|${offerOtd?.total}|${buyer?.state}|${fee.amount}` : "";
  useEffect(() => {
    if (!onSummary) return;
    if (!head || price == null) return onSummary(null);
    onSummary({
      tier: head.tier, cheaperThan: Math.round((1 - head.share) * 100), n: head.n, belowMiddle: head.middle > 0 ? Math.round((1 - (price + feeAmt) / head.middle) * 1000) / 1000 : 0,
      otd: mine?.total ?? null, openOtd: otdAtCost(head.offers.opening)?.total ?? null,
      aimOtd: offerOtd?.total ?? null, walkOtd: walkOtd?.total ?? null,
      state: buyer?.state ?? null, at: new Date().toISOString(),
    });
  }, [summaryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const message = head && offerOtd
    ? dealerMessage({ car: carName, vinTail: l.vin ? l.vin.slice(-6) : null, offerOtd: offerOtd.total, offerPrice: Math.max(0, head.offers.target - feeAmt), evidence: nearFirst, addOns, days: lev.days, dropped: lev.dropped })
    : null;

  const search = () =>
    startSearch(async () => {
      setError(null);
      const r = await findMarketAction({ vin: l.vin, make: make!, model: model!, year: year!, miles: miles!, hybrid, listingUrl: l.url, zip: buyer?.zip ?? null });
      if (r.status === "error") setError(r.message);
      else setMarket(r);
    });

  if (price == null) return null;
  const tierNow = head?.tier;
  const ns = market?.national ?? null;
  const sn = market?.soldNational ?? null;
  return (
    <section className="border-t border-border pt-8" id="deal-finder">
      <h2 className="section-title">Deal finder</h2>
      <p className="max-w-2xl text-muted">What to offer, out the door, and the cars that prove it.</p>

      {/* The answer first */}
      <div className={`card mt-5 border-2 ${tierNow === "suspect" || tierNow === "overpay" ? "border-bad" : tierNow === "great" || tierNow === "good" ? "border-good" : tierNow === "fair" ? "border-warn" : "border-border"}`}>
        {head && offerOtd && walkOtd ? (
          <>
            <span className={`tag ${TIER_TONE[head.tier]}`}>{TIER_TEXT[head.tier]}{head.national ? " · nationwide" : ""}</span>
            {head.tier === "suspect" ? (
              <p className="mt-3 text-2xl font-semibold text-bad">Make sure this car is real before you offer anything.</p>
            ) : head.offers.alreadyCheapest ? (
              <p className="nums mt-3 text-2xl font-semibold">Pay no more than {usd(mine?.total)} out the door{feeKnown ? "" : " plus the dealer's fee"}, with no add-ons.</p>
            ) : (
              <p className="nums mt-3 text-2xl font-semibold leading-snug">
                Offer {usd(offerOtd.total)} out the door. Walk away above {usd(walkOtd.total)}.
              </p>
            )}
            {mine && !head.offers.alreadyCheapest && head.tier !== "suspect" && (
              <p className="nums mt-1">
                That&apos;s {usd(mine.total - offerOtd.total)} under its {usd(mine.total)} out the door at the asking price{feeKnown ? "" : " (before its dealer fee, not known yet)"}.
              </p>
            )}
            <p className="mt-2 text-muted">
              {head.share <= 0 ? "Cheaper than all" : `Cheaper than ${pct(1 - head.share)}`} of the {head.n.toLocaleString("en-US")} similar cars for sale {head.national ? "in the US" : "you collected"}
              {head.national
                ? head.exact
                  ? ", counted car by car with each dealer's fee"
                  : ", from the national asking prices"
                : ", compared out the door and adjusted for miles"}
              {nearCheaper ? `; ${nearCheaper} cheaper one${nearCheaper === 1 ? " is" : "s are"} within 200 miles of you` : ""}. {TIER_TEXT[head.tier].replace(": avoid", "")} means {TIER_MEANS[head.tier]}.
            </p>
            {head.tierNote && <p className={head.tier === "suspect" ? "mt-2 font-semibold text-bad" : "mt-1 text-sm text-muted"}>{head.tierNote}</p>}
          </>
        ) : (
          <p className="nums text-2xl font-semibold">
            {mine && buyer ? <>Out the door in {STATES[buyer.state]}: {usd(mine.total)}{feeKnown ? "" : " plus the dealer's fee"}</> : <>Asking {usd(price)}</>}
          </p>
        )}

        {/* The dealer fee: exact, an upper bound, or ask for it */}
        <div className="mt-3 text-sm">
          {fee.source === "unknown" ? (
            <p className="font-semibold text-warn">The dealer&apos;s doc fee isn&apos;t known, so the out-the-door is short by that much. Ask: &quot;What is your doc fee?&quot; and add it here.</p>
          ) : (
            <p className="text-muted">
              Dealer fee: {fee.amount ? usd(fee.amount) : "none"} ({FEE_SOURCE_TEXT[fee.source]}
              {fee.source === "dealer" && market?.targetDealerFee ? `, ${market.targetDealerFee.site}` : ""}){fee.source === "cap" ? ": the most it can be; ask for the real one" : ""}.
            </p>
          )}
          {l.sellerType !== "private" && (
            <form
              className="mt-2 flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const v = Number(feeDraft.replace(/[$,\s]/g, ""));
                if (feeDraft.trim() && Number.isFinite(v) && v >= 0 && v <= 5_000) saveFee(Math.round(v));
              }}
            >
              <label htmlFor="dealer-fee" className="text-muted">{fee.source === "you" ? "Change the dealer's fee" : "Dealer's doc fee"}</label>
              <input id="dealer-fee" inputMode="decimal" className="field w-28 py-1" placeholder="$799" value={feeDraft} onChange={(e) => setFeeDraft(e.target.value)} />
              <button type="submit" className="btn btn-secondary py-1">Use it</button>
              {fee.source === "you" && <button type="button" className="link" onClick={() => { saveFee(null); setFeeDraft(""); }}>Clear</button>}
            </form>
          )}
        </div>
      </div>

      {/* Out the door, line by line */}
      {mine && buyer && (
        <details className="mt-3">
          <summary className="cursor-pointer text-muted hover:text-foreground">Out the door in {STATES[buyer.state]}, line by line</summary>
          <ul className="nums mt-2 text-sm text-muted">
            {mine.lines.map((x) => (
              <li key={x.label}>{x.label}: {usd(x.amount)}</li>
            ))}
            <li className="font-semibold text-foreground">Total: {usd(mine.total)}{feeKnown ? "" : " + the dealer's fee"}</li>
          </ul>
          <p className="mt-1 text-sm text-muted">
            {!nj ? `Plus ${STATES[buyer.state]}'s title and registration. ` : ""}Tax and fees are for {buyer.zip ? `ZIP ${buyer.zip}` : STATES[buyer.state]} (change your ZIP in the price check above).
          </p>
        </details>
      )}
      {ns && price != null && (
        <div className="card mt-4">
          <h3 className="font-semibold">The whole US market for this car</h3>
          <p className="nums mt-1">
            <strong>{ns.stats.n.toLocaleString("en-US")}</strong> similar cars for sale nationwide ({ns.years[0] === ns.years[1] ? ns.years[0] : `${ns.years[0]}–${ns.years[1]}`} {model}{hybrid ? " hybrids" : ""}, {mi(ns.miles[0])} to {mi(ns.miles[1])}):
            cheapest {usd(ns.stats.min)}, a quarter under {usd(priceAt(ns.stats, 25))}, middle {usd(ns.stats.median)}. This one asks {usd(price)}, cheaper than {pct(1 - shareBelow(ns.stats, price))} of them by price alone.
          </p>
          {sn && (
            <p className="nums mt-2">
              <strong>{sn.stats.n.toLocaleString("en-US")}</strong> similar cars sold nationwide in the last 90 days ({sn.years[0]}–{sn.years[1]}, {mi(sn.miles[0])} to {mi(sn.miles[1])}): middle last asking price {usd(sn.stats.median)}, half between {usd(priceAt(sn.stats, 25))} and {usd(priceAt(sn.stats, 75))}.
              {" "}This one&apos;s price is above {pct(shareBelow(sn.stats, price))} of what they went for.
            </p>
          )}
          {market && market.privateFound > 0 && <p className="mt-2 text-sm">Plus {market.privateFound} private seller{market.privateFound === 1 ? "" : "s"} nationwide, compared below (no dealer fee).</p>}
          <p className="mt-2 text-sm text-muted">Every dealer listing MarketCheck tracks in the US. Sold means the listing ended; the price is its last asking price, not the price paid.</p>
        </div>
      )}
      {site && (
        <p className="mt-2 text-sm text-muted">
          The listing site&apos;s own rating{site.label ? <>: <strong>{site.label}</strong></> : ""}
          {site.diff != null ? `, ${usd(Math.abs(site.diff))} ${site.diff < 0 ? "below" : "above"} its market estimate${site.marketValue ? ` of about ${usd(site.marketValue)}` : ""}` : ""}. That&apos;s the site&apos;s figure; the answer above is worked out from the cars for sale.
        </p>
      )}
      {addOns.length > 0 && (
        <p className="mt-2 font-semibold text-warn">
          The ad leaves {addOns.join(", ")} out of its price: an extra the dealer will try to add at signing. Refuse it; the numbers above have none.
        </p>
      )}

      {/* Search */}
      <div className="mt-6">
        {!ready ? (
          <p className="text-muted">Add the car&apos;s year, model and miles (Fix in &quot;What we read from the ad&quot;) to compare it with similar cars.</p>
        ) : owner ? (
          !market && (
            <div>
              <button type="button" className="btn btn-primary" disabled={searching} onClick={search}>
                {searching ? "Searching the whole US and reading dealers' fees…" : `Find similar ${year} ${model}${hybrid ? " Hybrids" : "s"} nationwide`}
              </button>
              <p className="mt-1 text-sm text-muted">Cars for sale and recently sold, each dealer&apos;s fee from its own website. Takes about 15 seconds; cached a day.</p>
            </div>
          )
        ) : (
          <p className="text-muted">The nationwide search is for the owner&apos;s account. Collect listings yourself below and they&apos;re compared here.</p>
        )}
        {error && <p role="alert" className="mt-2 text-bad">{error}</p>}
        {market?.notes.map((n) => <p key={n} className="mt-2 text-sm text-muted">{n}</p>)}
      </div>

      {rank ? (
        <div className="mt-6 space-y-8">
          {/* Proof */}
          {proof.length > 0 ? (
            <div>
              <h3 className="font-semibold">Cheaper similar cars to show the dealer</h3>
              <ul className="mt-3 grid gap-4 sm:grid-cols-3">
                {proof.map((c) => (
                  <ProofCard key={c.id} c={c} otd={otdOf(c)?.total ?? null} away={away(c)} sameColor={sameColor(c)} myColor={myColor} />
                ))}
              </ul>
              <p className="mt-2 text-sm text-muted">Open each before you quote it: check it&apos;s still for sale, the miles, and its history for accidents.</p>
            </div>
          ) : (
            <p>No similar car is cheaper than this one out the door once miles are taken into account. Negotiate the add-ons and fees, not the price.</p>
          )}

          {/* Better car for the money */}
          {better.length > 0 && rank.tier !== "suspect" && (
            <div>
              <h3 className="font-semibold">A better car for about the same money</h3>
              <ul className="mt-2 space-y-1.5">
                {better.map((c) => {
                  const diff = (otdOf(c)?.total ?? c.cost) - (mine?.total ?? rank.cost);
                  return (
                    <li key={c.id}>
                      <span className="nums font-semibold">{Math.abs(diff) < 50 ? "Same money" : diff > 0 ? `${usd(diff)} more` : `${usd(-diff)} less`}</span>{" "}
                      out the door{c.fee?.amount == null ? " before its dealer fee" : ""}: a {carTitle(c)} with {mi(c.miles)}
                      {c.year! > year! ? ` (${c.year! - year!} year${c.year! - year! === 1 ? "" : "s"} newer)` : ""}
                      {c.miles! < miles! ? ` (${mi(miles! - c.miles!)} fewer)` : ""}, {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}
                      {away(c) != null ? ` (${aboutMiles(away(c)!)})` : ""}{" "}
                      {c.url && <ExternalLink href={c.url} className="link">Open</ExternalLink>}
                      {c.year! > year! && c.cost < rank.cost ? <span className="text-sm text-muted"> (newer and cheaper: check its title and history first)</span> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Chart */}
          {miles != null && (
            <div>
              <h3 className="font-semibold">Where it sits</h3>
              <DealChart cars={rank.cars} price={rank.cost} miles={miles} median={head?.middle ?? rank.lines.p50} per10k={rank.per10kMiles} offer={!head || head.offers.alreadyCheapest || head.tier === "suspect" ? null : head.offers.target} walk={!head || head.offers.alreadyCheapest || head.tier === "suspect" ? null : head.offers.walkAway} />
            </div>
          )}

          {/* What similar cars sold for, and dealer pressure */}
          {sold && (
            <div className="card">
              <h3 className="font-semibold">What similar cars sold for</h3>
              <p className="nums mt-1">
                Of the similar cars sold nationwide, the {sold.n} closest to this one went at a middle last asking price of <strong>{usd(sold.midCost)}</strong>
                {sold.midDays != null ? <>, after about <strong>{sold.midDays} days</strong> listed</> : ""}.
                {head ? <>{" "}Your offer is {usd(Math.max(0, head.offers.target - feeAmt))} before tax{head.offers.target - feeAmt <= sold.midCost ? ", at or below what they went for." : "."}</> : null}
              </p>
              {pressured && (
                <p className="mt-2 font-semibold text-good">
                  This one has been listed {daysListed} days, longer than similar cars took to sell: the dealer has reason to move on price.
                </p>
              )}
              {!daysListed && sold.midDays != null && <p className="mt-2 text-sm">Ask how long it has been listed: past about {Math.round(sold.midDays * 1.5)} days, the dealer is under pressure to sell.</p>}
              <ul className="nums mt-2 text-sm text-muted">
                {sold.closest.map((c) => (
                  <li key={c.id}>
                    {carTitle(c)}, {mi(c.miles)}: last asked {usd(c.price)}{c.daysListed != null ? `, listed ${c.daysListed} days` : ""}{c.state ? `, ${c.state}` : ""}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-muted">MarketCheck counts a car as sold when its listing ends; the price is its last asking price, not the price paid.</p>
            </div>
          )}

          {/* The rule, in plain words */}
          <p className="text-sm text-muted">
            Cars shown below and in the chart: {rank.rule.years[0] === rank.rule.years[1] ? rank.rule.years[0] : `${rank.rule.years[0]}–${rank.rule.years[1]}`} {model}
            {hybrid ? " hybrids" : ""}, {mi(rank.rule.miles[0])} to {mi(rank.rule.miles[1])}, {owner && market ? "the cheapest nationwide, private sellers and newer or lower-mileage ones" : "from your collected listings"}
            {rank.rule.widened.length ? ` (widened to ${rank.rule.widened.join(", then ")} to reach enough cars)` : ""}. Reported accidents left out.
            {rank.leftOut ? ` ${rank.leftOut === 1 ? "One listing" : `${rank.leftOut} listings`} priced 30% or more below the rest left out too (possible scam bait, or damage the ad doesn't mention).` : ""}
            {rank.per10kMiles != null ? ` Prices moved to this car's miles: about ${pct(Math.abs(rank.per10kMiles))} per 10,000 miles, measured on these cars.` : ""}
            {` Dealer fees: ${rank.n - rank.unknownFees} of ${rank.n} known (the ad, the dealer's own website, a private seller, or the state's legal maximum)`}
            {rank.unknownFees ? `; ${rank.unknownFees} compared on price alone, so they cost a little more than shown.` : "."}
          </p>

          {(market || collected.length > 0) && (
            <fieldset className="flex flex-wrap gap-x-6 gap-y-1 text-[0.95rem]">
              <legend className="sr-only">Compare only</legend>
              <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={cleanOnly} onChange={(e) => setCleanOnly(e.target.checked)} />Only cars stated clean title</label>
              {l.exteriorColor && <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={colorOnly} onChange={(e) => setColorOnly(e.target.checked)} />Only {l.exteriorColor} cars</label>}
              <span className="text-sm text-muted">Most listings don&apos;t state their title, so this leaves far fewer cars.</span>
            </fieldset>
          )}

          {message && (
            <div>
              <h3 className="font-semibold">Message to send the dealer</h3>
              <pre className="card mt-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{message}</pre>
              <CopyButton text={message} label="Copy the message" className="btn btn-secondary mt-2" />
              <p className="mt-2 text-sm">
                When the dealer sends the buyer&apos;s order, check it in <Link href="/deal" className="link font-semibold">Deal check</Link>: every line is marked right, wrong or remove, so nothing gets added
                above {offerOtd ? usd(offerOtd.total) : "your number"} out the door.
              </p>
            </div>
          )}

          <details>
            <summary className="cursor-pointer text-muted hover:text-foreground">All {rank.n} similar cars, cheapest out the door first</summary>
            <div className="overflow-x-auto">
              <table className="nums mt-2 w-full text-left text-sm">
                <thead>
                  <tr className="text-muted"><th className="py-1">Car</th><th>Miles</th><th>Price</th><th>Dealer fee</th><th>Out the door</th><th>At this car&apos;s miles</th><th>Where</th><th></th></tr>
                </thead>
                <tbody>
                  {rank.cars.map((c) => (
                    <tr key={c.id} className="border-t border-border">
                      <td className="py-1 pr-2">{[c.year, c.trim].filter(Boolean).join(" ")}{c.cleanTitle ? " · clean title" : ""}</td>
                      <td className="pr-2">{c.miles != null ? c.miles.toLocaleString("en-US") : "?"}</td>
                      <td className="pr-2">{usd(c.price)}</td>
                      <td className="pr-2" title={c.fee ? FEE_SOURCE_TEXT[c.fee.source] : FEE_SOURCE_TEXT.unknown}>{c.fee?.amount != null ? `${usd(c.fee.amount)}${c.fee && !feeIsExact(c.fee) ? " max" : ""}` : "?"}</td>
                      <td className="pr-2">{usd(otdOf(c)?.total ?? c.cost)}{c.fee?.amount == null ? "+" : ""}</td>
                      <td className="pr-2">{usd(c.adjusted)}</td>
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
        (market || collected.length > 0) && ready && <p className="mt-3 text-muted">No similar cars found yet (same model{hybrid ? " and hybrid" : ""}, within two years and 50,000 miles){cleanOnly || colorOnly ? ": untick the filters above to compare with more" : ". Collect some below"}.</p>
      )}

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
              <li>Open a search above and scroll to the bottom so the cars load. AutoTempest is the quickest: one page shows Carvana, Cars.com, Autotrader and more. Facebook Marketplace and Craigslist work too; on a single listing&apos;s page it collects that car with its miles.</li>
              <li>Click the bookmark. Every car on the page, with its link, joins this comparison (kept on this device).</li>
            </ol>
            <p className="mt-2 text-sm text-muted">
              It reads only the page you have open, in your own browser. {collected.length ? `${collected.length} collected so far.` : ""}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function ProofCard({ c, otd, away, sameColor, myColor }: { c: RankedCar; otd: number | null; away: number | null; sameColor: boolean; myColor: string | null }) {
  // Some dealers' photo hosts refuse to be shown on another site: then the plain "no photo" panel.
  const [broken, setBroken] = useState(false);
  return (
    <li className="card flex flex-col overflow-hidden p-0">
      {c.photo && !broken ? (
        // A dealer's own photo, shown as-is (no referrer sent).
        // eslint-disable-next-line @next/next/no-img-element
        <img src={c.photo} alt={carTitle(c)} referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} className="aspect-[4/3] w-full bg-surface-muted object-cover" />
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
          {usd(c.price)} price{c.fee?.amount ? ` + ${usd(c.fee.amount)} fee${c.fee && !feeIsExact(c.fee) ? " (max)" : ""}` : c.fee?.source === "private" ? ", private seller" : c.fee?.source === "included" ? ", fees included" : ""} · {mi(c.miles)}
        </p>
        <p className="text-sm text-muted">
          {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}{away != null ? ` (${aboutMiles(away)})` : ""}
          {c.daysListed != null ? ` · listed ${c.daysListed} days` : ""}
          {sameColor ? ` · same colour (${myColor})` : c.color ? ` · ${c.color}` : ""}
          {c.cleanTitle ? " · clean title" : ""}
        </p>
        <p className="mt-auto pt-1 text-sm">
          {c.url && <ExternalLink href={c.url} className="link font-semibold">Open the listing</ExternalLink>}
          {c.carfaxUrl && <> · <ExternalLink href={c.carfaxUrl} className="link">Its Carfax</ExternalLink></>}
        </p>
      </div>
    </li>
  );
}
