"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { findLowMileageAction, findMarketAction, type LowMileageState, type MarketState } from "@/app/actions/deal-market";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import type { Analysis } from "@/lib/analyze";
import { readBuyerZip } from "@/lib/buyer-zip";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { collectHref, loadCollected, trimFrom } from "@/lib/deal/collect";
import { FEE_SOURCE_TEXT, feeFor, feeIsExact, type Fee } from "@/lib/deal/fees";
import { betterForTheMoney, byValue, HEAVY_USE_PER_YEAR, milesPerYear, soldSummary, underPressure } from "@/lib/deal/insights";
import { nationalRank, priceAt, shareBelow } from "@/lib/deal/national";
import type { MarketCar } from "@/lib/deal/market";
import { carName } from "@/lib/deal/market";
import { dealerMessage, excludedAddOns, feesIncluded, findLinks, leverage, siteRating } from "@/lib/deal/offer";
import { rankDeal, slopesFrom, TIER_TEXT, type DealTier, type RankedCar } from "@/lib/deal/rank";
import { pricedLikeBranded, salvageSellerOf, shareUnder } from "@/lib/deal/title-risk";
import type { DealSummary } from "@/lib/deal/summary";
import { DealChart } from "./DealChart";
import { ModelPrice } from "./ModelPrice";
import { KnownCar } from "./KnownCar";
import { SimilarFound } from "./SimilarFound";
import { mi, usd } from "@/lib/format";
import { PRIVATE, type DealLabel } from "@/lib/value/estimate";
import type { Cohort, PriceAnswer } from "@/lib/value/answer";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { STATES, zipToState } from "@/lib/geo/zip";
import { colorIn } from "@/lib/listing/parse";

const TIER_TONE: Record<DealTier, string> = { great: "bg-good-soft text-good", good: "bg-good-soft text-good", fair: "bg-warn-soft text-warn", overpay: "bg-bad-soft text-bad", suspect: "bg-bad-soft text-bad" };
const LABEL_TONE: Record<DealLabel, string> = { great: "bg-good-soft text-good", good: "bg-good-soft text-good", fair: "bg-warn-soft text-warn", high: "bg-bad-soft text-bad", over: "bg-bad-soft text-bad" };
const LABEL_BORDER: Record<DealLabel, string> = { great: "border-good", good: "border-good", fair: "border-warn", high: "border-bad", over: "border-bad" };
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** "2014–2016, 160,865 to 190,865 miles". */
const ruleText = (years: [number, number], miles: [number, number]) =>
  `${years[0] === years[1] ? years[0] : `${years[0]}–${years[1]}`}, ${miles[0].toLocaleString("en-US")} to ${miles[1].toLocaleString("en-US")} miles`;
const carTitle = (c: MarketCar) => carName(c);
const feeKey = (vin: string | null, rest: string) => `vv-dealer-fee:${vin ?? rest}`;

/**
 * The Deal finder: one answer first (what to offer out the door, where to walk away), then the proof: where this car
 * ranks out the door (price + dealer fee, adjusted for miles) among similar cars for sale, the cheaper ones to show
 * the dealer with their photos and links, a better car for the same money, what similar cars sold for, and a message
 * to send. Nationwide for the owner (MarketCheck and Auto.dev, each dealer's fee read from its own website), plus
 * anything collected with the Collect bookmark.
 */
export function DealFinder({ m, owner, onSummary, answer = null, onCohort, hold = null }: {
  m: Analysis; owner: boolean; onSummary?: (d: DealSummary | null) => void;
  /** The page's one price answer (lib/value/answer.ts): the offer, walk-away and label shown here. */
  answer?: PriceAnswer | null;
  /** The similar cars, handed up so the page's answer can use them. */
  onCohort?: (c: Cohort | null) => void;
  /** The car's miles are disputed: no offer, no "cheaper than" comparison, only this. */
  hold?: string | null;
}) {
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
  const [lowMiles, setLowMiles] = useState<Extract<LowMileageState, { status: "done" }> | null>(null);
  const [lowError, setLowError] = useState<string | null>(null);
  const [lowSearching, startLow] = useTransition();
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
  const target = ready ? { price: price!, miles: miles!, year: year!, hybrid, model: model!, fee: fee.amount, privateSeller: l.sellerType === "private" } : null;
  // Buyer's filters (no new lookup; the national count above them is for all similar cars).
  const [cleanOnly, setCleanOnly] = useState(false);
  const [colorOnly, setColorOnly] = useState(false);
  const [perYearCap, setPerYearCap] = useState<number | null>(null);
  const [sellerOnly, setSellerOnly] = useState<"all" | "dealer" | "private">("all");
  const [maxAway, setMaxAway] = useState<number | null>(null);
  const [sameTrim, setSameTrim] = useState(false);
  const [oneOwner, setOneOwner] = useState(false);
  // The ad's own trim first (NHTSA's "Hybrid" for a Camry Hybrid isn't a trim).
  const myTrimName = l.trim ?? (d?.trim && !/^hybrid$/i.test(d.trim) ? d.trim : null) ?? trimFrom(m.text);
  const myTrim = myTrimName?.toLowerCase().split(/[\s/]+/)[0] ?? null;
  const collectedWithFees = useMemo(() => collected.map((c) => ({ ...c, fee: feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded, state: c.state }) })), [collected]);
  const homeZip = buyer?.zip ?? null;
  const pool = useMemo(() => {
    const home = homeZip ? zipPoint(homeZip) : null;
    return [...(market?.cars ?? []), ...collectedWithFees].filter((c) =>
      (!cleanOnly || c.cleanTitle === true) &&
      (!colorOnly || (!!l.exteriorColor && !!c.color && colorIn(c.color) === l.exteriorColor)) &&
      (perYearCap == null || (c.year != null && c.miles != null && milesPerYear(c.miles, c.year) <= perYearCap)) &&
      (sellerOnly === "all" || c.seller === sellerOnly) &&
      (maxAway == null || (home != null && c.lat != null && c.lng != null && milesBetween(home, { lat: c.lat, lng: c.lng }) <= maxAway)) &&
      (!sameTrim || (!!myTrim && !!c.trim && c.trim.toLowerCase().split(/[\s/]+/)[0] === myTrim)) &&
      (!oneOwner || c.oneOwner === true),
    );
  }, [market, collectedWithFees, cleanOnly, colorOnly, l.exteriorColor, perYearCap, sellerOnly, maxAway, homeZip, sameTrim, myTrim, oneOwner]);
  const rank = useMemo(() => (target ? rankDeal(target, pool) : null), [target?.price, target?.miles, target?.year, target?.hybrid, target?.model, target?.fee, pool]); // eslint-disable-line react-hooks/exhaustive-deps
  const sold = useMemo(() => (target && market ? soldSummary(market.sold, target) : null), [market, target?.price, target?.miles, target?.year, target?.hybrid, target?.model]); // eslint-disable-line react-hooks/exhaustive-deps
  // The national answer (owner's search): this car among EVERY similar car for sale in the US.
  const nat = market?.national && price != null ? nationalRank({ price, fee: fee.amount, privateSeller: l.sellerType === "private" }, market.national.stats, market.cheapest) : null;
  const better = rank && target ? betterForTheMoney(rank, pool, target, 10, nat?.lines.p10) : [];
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
  const myPerYear = year != null && miles != null ? milesPerYear(miles, year) : null;
  const heavy = myPerYear != null && myPerYear > HEAVY_USE_PER_YEAR;

  const carName = carTitle({ year, make, model, trim: d?.trim ?? null, hybrid } as MarketCar);
  // Evidence is only ever a car that's cheaper than this one out the door, after adjusting for miles.
  const ev = rank ? rank.cars.filter((c) => c.url && c.adjusted < rank.cost).slice(0, 5) : [];
  const home = buyer?.zip ? zipPoint(buyer.zip) : null;
  const away = (c: MarketCar) => (home && c.lat != null && c.lng != null ? milesBetween(home, { lat: c.lat, lng: c.lng }) : null);
  const myColor = l.exteriorColor;
  const sameColor = (c: MarketCar) => !!myColor && !!c.color && colorIn(c.color) === myColor;
  const nearFirst = [...ev.filter((c) => (away(c) ?? Infinity) <= 200), ...ev.filter((c) => !((away(c) ?? Infinity) <= 200))];
  const proof = nearFirst.slice(0, 3);
  const nearCheaper = ev.filter((c) => (away(c) ?? Infinity) <= 200).length;
  // Asking (with its fee) is already at or under the quarter line: the offer and walk-away both land on it, so the
  // offer becomes the cheapest similar car's price.
  // The offer and walk-away are the page's one price answer (price before the fee), plus this car's fee.
  const offerCost = answer?.open != null ? answer.open + feeAmt : null;
  const walkCost = answer?.walkAway != null ? answer.walkAway + feeAmt : null;
  const atCeiling = offerCost != null && walkCost != null && offerCost >= walkCost;
  const offerOtd = offerCost != null ? otdAtCost(offerCost) : null;
  const walkOtd = walkCost != null ? otdAtCost(walkCost) : null;
  // The similar cars on this car's price basis (each one's price and fee, less this car's fee), for the answer.
  const cohort: Cohort | null =
    price == null ? null
      : nat && market?.national
        ? { n: nat.n, national: true, milesAdjusted: false, rule: ruleText(market.national.years, market.national.miles), cheapest: nat.lines.cheapest - feeAmt, p25: nat.lines.p25, middle: nat.lines.p50, p75: nat.lines.p75 }
        : rank
          ? { n: rank.n, national: false, milesAdjusted: true, rule: ruleText(rank.rule.years, rank.rule.miles), cheapest: rank.lines.cheapest - feeAmt, p25: rank.lines.p25 - feeAmt, middle: rank.lines.p50 - feeAmt, p75: rank.lines.p75 - feeAmt }
          : null;
  const cohortKey = cohort ? JSON.stringify(cohort) : "";
  useEffect(() => {
    onCohort?.(cohort);
  }, [cohortKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const daysListed = lev.days;
  const pressured = underPressure(daysListed, sold?.midDays ?? null);

  // Kept with the car when it's saved (My cars / My list), so saved cars can be compared on it.
  const summaryKey = head ? `${head.tier}|${head.n}|${head.share}|${offerOtd?.total}|${buyer?.state}|${fee.amount}` : "";
  useEffect(() => {
    if (!onSummary) return;
    if (!head || price == null) return onSummary(null);
    onSummary({
      tier: head.tier, cheaperThan: Math.round((1 - head.share) * 100), n: head.n,
      belowMiddle: head.middle > 0 ? Math.round((1 - (price + feeAmt) / (head.middle * (l.sellerType === "private" ? 1 + PRIVATE : 1))) * 1000) / 1000 : 0,
      otd: mine?.total ?? null, openOtd: offerOtd?.total ?? null,
      aimOtd: offerOtd?.total ?? null, walkOtd: walkOtd?.total ?? null,
      state: buyer?.state ?? null, at: new Date().toISOString(),
    });
  }, [summaryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const message = answer?.open != null && offerOtd && head?.tier !== "suspect"
    ? dealerMessage({ car: carName, vinTail: l.vin ? l.vin.slice(-6) : null, offerOtd: offerOtd.total, offerPrice: answer.open, evidence: nearFirst, addOns, days: lev.days, dropped: lev.dropped, privateSeller: l.sellerType === "private" })
    : null;

  const search = () =>
    startSearch(async () => {
      setError(null);
      const r = await findMarketAction({ vin: l.vin, make: make!, model: model!, year: year!, miles: miles!, hybrid, listingUrl: l.url, zip: buyer?.zip ?? null });
      if (r.status === "error") setError(r.message);
      else setMarket(r);
    });

  const searchLow = (perYear: number) =>
    startLow(async () => {
      setLowError(null);
      const r = await findLowMileageAction({ make: make!, model: model!, year: year!, hybrid, perYear });
      if (r.status === "error") setLowError(r.message);
      else setLowMiles(r);
    });
  // How price moves with miles and year, measured on every car found (whatever the filters), and the typical price
  // for any year and miles from it: the yardstick for "a deal for its miles".
  const slopes = target ? slopesFrom([...(market?.cars ?? []), ...(market?.sold ?? []), ...(lowMiles?.cars ?? []), ...collectedWithFees], target) : { per10kMiles: null, perYear: null };
  const base = year != null && miles != null ? { middle: head?.middle ?? rank?.lines.p50 ?? 0, miles, year } : null;
  // At most two cars from one dealer, so one lot doesn't fill the list; nothing far under its own typical price
  // (that's a reason, not a deal: a branded title, damage, or bait).
  const perDealer = <T extends MarketCar>(list: T[], max = 2) => {
    const n = new Map<string, number>();
    return list.filter((c) => {
      const k = c.dealer ?? c.url ?? c.id;
      n.set(k, (n.get(k) ?? 0) + 1);
      return n.get(k)! <= max;
    });
  };
  const notBait = <T extends { cost: number; typical: number | null }>(c: T) => c.typical == null || c.cost >= 0.75 * c.typical;
  // Never suggest a car priced like a rebuilt or salvage one with no clean title on record, or one sold by a seller whose
  // website name says it sells salvage or wrecked cars (lib/deal/title-risk).
  const titleOk = <T extends { cost: number; typical: number | null; cleanTitle: boolean | null; url: string | null }>(c: T) =>
    !pricedLikeBranded(c.cost, c.typical, c.cleanTitle === true) && !salvageSellerOf(c.url);
  const lowValued = lowMiles && base ? byValue(lowMiles.cars, base, slopes).filter((c) => c.url) : [];
  const lowDeals = perDealer(lowValued.filter(notBait).filter(titleOk)).slice(0, 8);
  const lowLeftOut = lowValued.filter((c) => !notBait(c) || !titleOk(c)).length;
  const betterShown = base ? perDealer(byValue(better, base, slopes).filter(notBait).filter(titleOk), 1).sort((a, b) => b.year! - a.year! || a.miles! - b.miles!).slice(0, 3) : [];
  // This car: a Great or Good price this far under the middle, with no clean title in the ad, is a title question first.
  const thisCost = rank?.cost ?? (price != null ? price + (fee.amount ?? 0) : null);
  const titleQuestion = !!head && thisCost != null && (head.tier === "great" || head.tier === "good") && pricedLikeBranded(thisCost, head.middle, l.titleStatus === "clean");

  if (price == null) return null;
  const tierNow = head?.tier;
  const ns = market?.national ?? null;
  const sn = market?.soldNational ?? null;
  return (
    <section className="border-t border-border pt-8" id="deal-finder">
      <h2 className="section-title">Deal finder</h2>
      <p className="max-w-2xl text-muted">What to offer, out the door, and the cars that prove it.</p>
      {owner && <KnownCar vin={l.vin} url={l.url} price={price} privateSeller={l.sellerType === "private"} />}
      {owner && ready && (
        <ModelPrice make={make!} model={model!} hybrid={hybrid} year={year!} miles={miles!} trim={myTrimName ?? null} state={dealerState} seller={l.sellerType === "private" ? "private" : l.sellerType === "dealer" ? "dealer" : null} price={price!} fee={feeAmt} feeKnown={feeKnown} answer={answer} />
      )}
      {owner && ready && (
        <SimilarFound make={make!} model={model!} hybrid={hybrid} year={year!} miles={miles!} cost={price! + feeAmt} feeKnown={feeKnown} url={l.url} vin={l.vin} />
      )}

      {/* The answer first: the page's one price answer */}
      <div className={`card mt-5 border-2 ${tierNow === "suspect" ? "border-bad" : answer?.label ? LABEL_BORDER[answer.label] : "border-border"}`}>
        {answer && offerOtd && walkOtd ? (
          <>
            {tierNow === "suspect" ? (
              <span className={`tag ${TIER_TONE.suspect}`}>{TIER_TEXT.suspect}</span>
            ) : answer.labelText ? (
              <span className={`tag ${answer.labelText === "Too cheap to trust" ? "bg-bad-soft text-bad" : answer.label ? LABEL_TONE[answer.label] : ""}`}>{answer.labelText}</span>
            ) : null}
            {titleQuestion && <span className="tag ml-2 bg-warn-soft text-warn">Check the title first</span>}
            {tierNow === "suspect" ? (
              <p className="mt-3 text-2xl font-semibold text-bad">Make sure this car is real before you offer anything.</p>
            ) : atCeiling ? (
              <p className="nums mt-3 text-2xl font-semibold">Pay no more than {usd(walkOtd.total)} out the door{feeKnown ? "" : " plus the dealer's fee"}, with no add-ons.</p>
            ) : (
              <p className="nums mt-3 text-2xl font-semibold leading-snug">
                Offer {usd(offerOtd.total)} out the door. Walk away above {usd(walkOtd.total)}.
              </p>
            )}
            {mine && !atCeiling && tierNow !== "suspect" && (
              <p className="nums mt-1">
                That&apos;s {usd(mine.total - offerOtd.total)} under its {usd(mine.total)} out the door at the asking price{feeKnown ? "" : " (before its dealer fee, not known yet)"}.
              </p>
            )}
            <p className="nums mt-2 text-muted">
              Fair price for this car: {usd(answer.low)}–{usd(answer.high)}, most likely {usd(answer.likely)}, before the dealer fee. From {answer.basisText}.
            </p>
            {answer.openWhy && <p className="nums mt-1 text-sm text-muted">{answer.openWhy}.</p>}
            {answer.leverage != null && tierNow !== "suspect" && (
              <p className="nums mt-1 text-sm text-muted">
                The cheapest similar car costs {usd(answer.leverage + feeAmt)} with its fee: mention it when you negotiate, but it isn&apos;t this car&apos;s price (it may have fewer options, more wear, or a history this one doesn&apos;t).
              </p>
            )}
            {answer.disagree && (
              <p className="nums mt-2 text-sm font-semibold text-warn">
                {answer.disagree.name} say{answer.disagree.name.endsWith("s") ? "" : "s"} about {usd(answer.disagree.likely)} ({Math.round(Math.abs(answer.disagree.pct) * 100)}% {answer.disagree.pct > 0 ? "more" : "less"}): {answer.disagree.why}.
              </p>
            )}
          </>
        ) : (
          <>
            <p className="nums text-2xl font-semibold">
              {mine && buyer ? <>Out the door in {STATES[buyer.state]}: {usd(mine.total)}{feeKnown ? "" : " plus the dealer's fee"}</> : <>Asking {usd(price)}</>}
            </p>
            {hold && <p className="mt-2 rounded-md bg-warn-soft px-3 py-2">Price on hold: {hold}.</p>}
            {head && !hold && tierNow !== "suspect" && (
              <p className="mt-2 text-muted">
                Not priced yet: {head.n < 8 ? `${head.n} similar car${head.n === 1 ? "" : "s"} isn't enough to price it (8 needed)` : "the price check hasn't answered"}. {owner ? "The price check above, or a nationwide search below, prices it." : "The price check above prices it."}
              </p>
            )}
          </>
        )}
        {head && !hold && (
          <>
            <p className="mt-2 text-muted">
              {head.share <= 0 ? "Cheaper than all" : `Cheaper than ${pct(1 - head.share)}`} of the {head.n.toLocaleString("en-US")} similar cars for sale {head.national ? "in the US" : "you collected"}
              {head.national
                ? head.exact
                  ? ", counted car by car with each dealer's fee"
                  : ", from the national asking prices"
                : ", compared out the door and adjusted for miles"}
              {nearCheaper ? `; ${nearCheaper} cheaper one${nearCheaper === 1 ? " is" : "s are"} within 200 miles of you` : ""}.
              {head.national ? " Their miles are only matched within a band, so a car with more miles than most of them ranks cheaper than it is." : ""}
            </p>
            {head.tierNote && <p className={head.tier === "suspect" ? "mt-2 font-semibold text-bad" : "mt-1 text-sm text-muted"}>{head.tierNote}</p>}
            {titleQuestion && thisCost != null && (
              <p className="mt-2 font-semibold text-warn">
                Priced like a rebuilt or salvage car: about {Math.round(shareUnder(thisCost, head.middle) * 100)}% under the middle price of similar cars, and the ad doesn&apos;t say clean title.
                Rebuilt and total-loss cars sell at about this discount and their ads rarely say so. Before you offer: NICB VINCheck (free), a web search of the VIN for salvage-auction records, and the dealer&apos;s free Carfax or AutoCheck.
              </p>
            )}
          </>
        )}

        {myPerYear != null && (
          <p className={`nums mt-3 ${heavy ? "font-semibold text-warn" : "text-sm text-muted"}`}>
            {heavy
              ? `Heavy use: about ${myPerYear.toLocaleString("en-US")} miles a year (the US average is about 13,500). Rideshare and long commutes look like this: expect more wear, and compare with cars that weren't driven this hard (the 15,000-a-year filter below).`
              : `About ${myPerYear.toLocaleString("en-US")} miles a year (the US average is about 13,500).`}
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
          {site.diff != null ? `, ${usd(Math.abs(site.diff))} ${site.diff < 0 ? "below" : "above"} its market estimate${site.marketValue ? ` of about ${usd(site.marketValue)}` : ""}` : ""}. That&apos;s the site&apos;s figure; the answer above is VinVerdict&apos;s own, worked out from the sources it names.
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

      {(market || collected.length > 0) && ready && (
        <fieldset className="card mt-6 grid gap-3 text-[0.95rem] sm:grid-cols-2 lg:grid-cols-3">
          <legend className="sr-only">Narrow the comparison</legend>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted">Miles a year</span>
            <select className="field py-1" value={perYearCap ?? ""} onChange={(e) => setPerYearCap(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Any</option>
              {[20_000, 15_000, 12_000, 10_000].map((n) => <option key={n} value={n}>{`${n.toLocaleString("en-US")} or less`}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted">Seller</span>
            <select className="field py-1" value={sellerOnly} onChange={(e) => setSellerOnly(e.target.value as "all" | "dealer" | "private")}>
              <option value="all">Dealers and private sellers</option>
              <option value="dealer">Dealers only</option>
              <option value="private">Private sellers only</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted">Distance from you{buyer?.zip ? ` (ZIP ${buyer.zip})` : " (save your ZIP in the price check)"}</span>
            <select className="field py-1" value={maxAway ?? ""} disabled={!buyer?.zip} onChange={(e) => setMaxAway(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Nationwide</option>
              {[500, 250, 100].map((n) => <option key={n} value={n}>{`Within ${n} miles`}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-x-5 gap-y-1 sm:col-span-2 lg:col-span-3">
            {myTrim && <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={sameTrim} onChange={(e) => setSameTrim(e.target.checked)} />Same trim ({myTrimName})</label>}
            <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={oneOwner} onChange={(e) => setOneOwner(e.target.checked)} />One owner (Carfax)</label>
            <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={cleanOnly} onChange={(e) => setCleanOnly(e.target.checked)} />Clean title stated</label>
            {l.exteriorColor && <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={colorOnly} onChange={(e) => setColorOnly(e.target.checked)} />Only {l.exteriorColor} cars</label>}
          </div>
          {perYearCap != null && myPerYear != null && myPerYear > perYearCap && (
            <p className="font-semibold text-warn sm:col-span-2 lg:col-span-3">
              This car itself averages about {myPerYear.toLocaleString("en-US")} miles a year, over your {perYearCap.toLocaleString("en-US")} limit, so few cars like it are left below. The cars that meet it are in &quot;Nationwide deals&quot; just below.
            </p>
          )}
          <p className="text-sm text-muted sm:col-span-2 lg:col-span-3">
            These narrow the cars shown below, the chart and the cars to show the dealer. The nationwide count above is for all similar cars. Most listings don&apos;t state title or owners, so those two leave far fewer cars.
          </p>
        </fieldset>
      )}

      {/* Nationwide deals among cars that weren't driven hard */}
      {ready && (heavy || perYearCap != null) && (
        <div className="card mt-6">
          <h3 className="font-semibold">Nationwide deals at {(perYearCap ?? HEAVY_USE_PER_YEAR).toLocaleString("en-US")} miles a year or less</h3>
          <p className="mt-1 text-sm text-muted">
            {year! - 1}–{year! + 1} {model}{hybrid ? " hybrids" : ""} anywhere in the US, each held to its own year&apos;s limit, ranked by how far under a typical price for its year and miles it is, out the door with its dealer&apos;s fee.
          </p>
          {owner ? (
            !lowMiles || lowMiles.perYear !== (perYearCap ?? HEAVY_USE_PER_YEAR) ? (
              <button type="button" className="btn btn-primary mt-3" disabled={lowSearching} onClick={() => searchLow(perYearCap ?? HEAVY_USE_PER_YEAR)}>
                {lowSearching ? "Searching the whole US…" : `Find them nationwide`}
              </button>
            ) : lowDeals.length ? (
              <ol className="mt-3 space-y-2">
                {lowDeals.map((c, i) => (
                  <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-border pt-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="text-muted">{i + 1}.</span> {carTitle(c)}, {mi(c.miles)} <span className="text-sm text-muted">(about {milesPerYear(c.miles!, c.year!).toLocaleString("en-US")} a year)</span>
                      <span className="block text-sm text-muted">
                        {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}{away(c) != null ? ` (${aboutMiles(away(c)!)})` : ""}
                        {c.daysListed != null ? ` · listed ${c.daysListed} days${c.daysListed > 150 ? " (ask why it hasn't sold, and that it's still there)" : ""}` : ""}{c.oneOwner ? " · one owner" : ""}{c.cleanTitle ? " · clean title" : ""}
                        {c.below != null ? ` · ${c.below >= 0 ? `about ${usd(c.below)} under` : `about ${usd(-c.below)} over`} typical for its year and miles` : ""}
                      </span>
                    </span>
                    <span className="nums text-right">
                      <strong>{usd(otdOf(c)?.total ?? c.cost)}</strong> <span className="text-sm text-muted">out the door{c.fee?.amount == null ? " + fee" : ""}</span>
                      <span className="block text-sm">{c.url && <ExternalLink href={c.url} className="link">Open</ExternalLink>}</span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3">None found nationwide at {lowMiles.perYear.toLocaleString("en-US")} miles a year or less within a model year of this one.</p>
            )
          ) : (
            <p className="mt-3 text-muted">Searching the whole US is for the owner&apos;s account. Set the miles-a-year filter above to narrow the listings you collected.</p>
          )}
          {lowError && <p role="alert" className="mt-2 text-bad">{lowError}</p>}
          {lowMiles && lowMiles.perYear === (perYearCap ?? HEAVY_USE_PER_YEAR) && (
            <p className="mt-2 text-sm text-muted">
              The best of the cheapest {lowMiles.cars.length} that qualify, of {lowMiles.found.toLocaleString("en-US")} similar listings in the US with that many miles or fewer; at most two from one dealer.
              {lowLeftOut ? ` ${lowLeftOut} priced far under typical for their year and miles were left out (priced like a rebuilt or salvage car with no clean title on record, damage, or bait).` : ""}
              {slopes.per10kMiles != null ? ` "Typical" is the national middle price moved about ${pct(Math.abs(slopes.per10kMiles))} per 10,000 miles${slopes.perYear ? ` and ${pct(slopes.perYear)} per model year` : ""}, measured on the cars found: a guide, not an appraisal.` : ""}
            </p>
          )}
        </div>
      )}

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
          {betterShown.length > 0 && rank.tier !== "suspect" && (
            <div>
              <h3 className="font-semibold">A better car for about the same money</h3>
              <ul className="mt-2 space-y-1.5">
                {betterShown.map((c) => {
                  const diff = (otdOf(c)?.total ?? c.cost) - (mine?.total ?? rank.cost);
                  return (
                    <li key={c.id}>
                      <span className="nums font-semibold">{Math.abs(diff) < 50 ? "Same money" : diff > 0 ? `${usd(diff)} more` : `${usd(-diff)} less`}</span>{" "}
                      out the door{c.fee?.amount == null ? " before its dealer fee" : ""}: a {carTitle(c)} with {mi(c.miles)}{c.miles != null && c.year != null ? ` (about ${milesPerYear(c.miles, c.year).toLocaleString("en-US")} a year${milesPerYear(c.miles, c.year) > HEAVY_USE_PER_YEAR ? ": heavy use too" : ""})` : ""}
                      {c.year! > year! ? ` (${c.year! - year!} year${c.year! - year! === 1 ? "" : "s"} newer)` : ""}
                      {c.miles! < miles! ? ` (${mi(miles! - c.miles!)} fewer)` : ""}, {[c.city, c.state].filter(Boolean).join(", ") || c.dealer}
                      {away(c) != null ? ` (${aboutMiles(away(c)!)})` : ""}{" "}
                      {c.url && <ExternalLink href={c.url} className="link">Open</ExternalLink>}
                      {c.below != null && c.below > 0 ? <span className="text-sm text-muted"> · about {usd(c.below)} under typical for its year and miles</span> : null}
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
              <DealChart cars={rank.cars} price={rank.cost} miles={miles} median={head?.middle ?? rank.lines.p50} per10k={rank.per10kMiles} offer={offerCost == null || atCeiling || tierNow === "suspect" ? null : offerCost} walk={walkCost == null || atCeiling || tierNow === "suspect" ? null : walkCost} />
            </div>
          )}

          {/* What similar cars sold for, and dealer pressure */}
          {sold && (
            <div className="card">
              <h3 className="font-semibold">What similar cars sold for</h3>
              <p className="nums mt-1">
                Of the similar cars sold nationwide, the {sold.n} closest to this one went at a middle last asking price of <strong>{usd(sold.midCost)}</strong>
                {sold.midDays != null ? <>, after about <strong>{sold.midDays} days</strong> listed</> : ""}.
                {answer?.open != null ? <>{" "}Your offer is {usd(answer.open)} before the dealer fee and tax{answer.open <= sold.midCost ? ", at or below what they went for." : "."}</> : null}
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



          {message && (
            <div>
              <h3 className="font-semibold">Message to send the {l.sellerType === "private" ? "seller" : "dealer"}</h3>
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
                  <tr className="text-muted"><th className="py-1">Car</th><th>Miles</th><th>A year</th><th>Price</th><th>Dealer fee</th><th>Out the door</th><th>At this car&apos;s miles</th><th>Where</th><th></th></tr>
                </thead>
                <tbody>
                  {rank.cars.map((c) => (
                    <tr key={c.id} className="border-t border-border">
                      <td className="py-1 pr-2">{[c.year, c.trim].filter(Boolean).join(" ")}{c.cleanTitle ? " · clean title" : ""}</td>
                      <td className="pr-2">{c.miles != null ? c.miles.toLocaleString("en-US") : "?"}</td>
                      <td className={`pr-2 ${c.miles != null && c.year != null && milesPerYear(c.miles, c.year) > HEAVY_USE_PER_YEAR ? "text-warn" : ""}`}>{c.miles != null && c.year != null ? milesPerYear(c.miles, c.year).toLocaleString("en-US") : "?"}</td>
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
          {usd(c.price)} price{c.fee?.amount ? ` + ${usd(c.fee.amount)} fee${c.fee && !feeIsExact(c.fee) ? " (max)" : ""}` : c.fee?.source === "private" ? ", private seller" : c.fee?.source === "included" ? ", fees included" : ""} · {mi(c.miles)}{c.miles != null && c.year != null ? ` (${milesPerYear(c.miles, c.year).toLocaleString("en-US")}/yr)` : ""}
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
