/**
 * VinVerdict's full check of one car, as a list of pure steps shared by the result page (components/analyzer/Result.tsx,
 * which adds what the buyer tells it, proof, seller replies…) and the server (the Auto search's deep check, which has
 * only the listing, the price check and the research). One copy of the logic, so the same facts give the same verdict
 * on both. Browser- and server-safe: no fetching, no storage.
 *
 * The steps, in order: what's known about the car (`knownFrom`), the scam rules and the price (`verdictAndValue`), the
 * one price answer (`answerFor`), the decision (`decisionFrom`), and every fact with its trust (`evidenceFrom`).
 */

import type { Analysis } from "@/lib/analyze";
import { powertrainOf } from "@/lib/cars/draft";
import { carIdentity } from "@/lib/identity";
import { batteryFor, batteryText } from "@/lib/deal/battery";
import { atMiles, breaksFact } from "@/lib/breaks/breaks";
import { milesPerYear } from "@/lib/deal/insights";
import { TOO_CHEAP_MIN_CARS } from "@/lib/deal/rank";
import type { DealSummary } from "@/lib/deal/summary";
import { decide, type Decision } from "@/lib/decision";
import { adSays, dealerFee, disputeLine } from "@/lib/format";
import { accidentHistoryConfirmed, EMPTY_REPORT, type ReportAnswers } from "@/lib/history-report";
import type { HistoryRecord } from "@/lib/history/parse";
import { recentMiles, sameSeller, summarizeHistory, type HistorySummary } from "@/lib/history/summary";
import type { AccidentStatus, TitleStatus, Usage } from "@/lib/listing/parse";
import { mergeLive } from "@/lib/live/merge";
import type { LiveListing } from "@/lib/live/parse";
import { makerCertified } from "@/lib/protection";
import { fitCheck, fitFacts, type BuyerRules } from "@/lib/rules/rules";
import type { RuleHit, SellerChecklist } from "@/lib/scam/rules";
import { REF } from "@/lib/sources";
import { priceAnswer, type Cohort, type PriceAnswer } from "@/lib/value/answer";
import type { PriceCheck } from "@/lib/value/client";
import { revalue, valueCar, type PriceGuide, type PriceSources, type Valuation, type ValueInput } from "@/lib/value/estimate";
import { buildVerdict } from "@/lib/verdict";
import { buildEvidence, type Fact } from "./evidence";
import { dealerFacts, type DealerResearch } from "./outside";

/** A finished price check (app/actions/price.ts: the live listing, the VIN's listing history, similar cars). */
export type PriceDone = {
  live: LiveListing | null;
  history: HistoryRecord[] | null;
  sources: PriceCheck | null;
  car: { year: number; make: string; model: string; trim: string | null; miles: number | null } | null;
};

/** The VIN web research's answer (components/research/AutoResearch, lib/ai/vin-research). */
export type WebFind = { verdict: string; headline: string; sites: number; href: string | null };

/** A price guide value the buyer quoted (KBB, Edmunds…). */
export type QuotedGuide = PriceGuide;

/** What's known about miles and trim: the listing, then the live listing, then its listing history. */
export function knownFrom(a: Analysis, done: PriceDone | null) {
  const live = done?.live ?? null;
  const rawHistory = done?.history ?? null;
  const merged = mergeLive(a.listing, live);
  const seen = rawHistory ? recentMiles(rawHistory) : null;
  const carMiles = done?.car?.miles ?? null;
  const milesFound = merged.miles ?? seen?.miles ?? carMiles;
  const milesFrom = a.listing.miles !== null ? null
    : live?.miles != null ? `from its listing on ${live.source}`
      : seen ? `from its last listing (${seen.date})` : null;
  return { merged, miles: milesFound, milesFrom, trim: a.decoded?.trim ?? live?.trim ?? done?.car?.trim ?? null };
}

export type VerdictInput = {
  /** The car with what the buyer told applied. */
  a: Analysis;
  /** `a` with the miles used (`knownFrom` merged, then the buyer's corrections). */
  m: Analysis;
  done: PriceDone | null;
  history: HistorySummary | null;
  checklist: SellerChecklist;
  phoneMatches: { title: string }[];
  answers: ReportAnswers;
  /** Findings from proof, seller replies, an auction record, odometer readings and the VINs on the car. */
  proofHits: RuleHit[];
  milesUsed: number | null;
  trimUsed: string | null;
  vinOnly: boolean;
  deal: DealSummary | null;
  guide: QuotedGuide | null;
  /** The buyer's ZIP (for a price guide with no price check). */
  zip: string | null;
};

/** The scam rules and the price: the verdict, the valuation, and (a VIN only) what it would sell for. */
export function verdictAndValue(i: VerdictInput) {
  const { a, m, history, checklist, answers, milesUsed, trimUsed, vinOnly, deal, guide } = i;
  const live = i.done?.live ?? null;
  const sources = i.done?.sources ?? null;
  const verdictInput = { ...a, live, phoneMatches: i.phoneMatches, history, report: answers, proofHits: i.proofHits };
  const first = buildVerdict(verdictInput, checklist);
  // The Deal finder's middle price of similar cars for sale (free: collected listings or the owner's search), when
  // there's no price check: enough for the "far below market" scam rules.
  const dealPct = deal?.belowMiddle != null && deal.n >= TOO_CHEAP_MIN_CARS ? deal.belowMiddle : null;
  if (!sources && !guide) return { result: dealPct != null ? buildVerdict({ ...verdictInput, valuePct: dealPct }, checklist) : first, valuation: null, sellV: null };
  const l = m.listing;
  const year = a.decoded?.year ?? l.year ?? i.done?.car?.year ?? null;
  const read: PriceSources = sources ? revalue(sources, { year, miles: milesUsed, trim: trimUsed }) : { predicted: null, sold: null, active: null, zip: i.zip || l.zip || "" };
  const srcs = guide ? { ...read, guide } : read;
  // Accidents: the history report first, then the listing; a seller admitting one counts too.
  const accident: AccidentStatus = checklist.anyAccidents === true ? "reported" : l.accident;
  const titleStatus: TitleStatus = answers.title === "branded" ? "branded" : answers.title === "clean" && l.titleStatus === "unknown" ? "clean" : l.titleStatus;
  const usage: Usage = answers.commercial ? "fleet" : l.usage;
  const base: ValueInput = {
    price: l.price, miles: milesUsed, sellerType: l.sellerType, accident, titleStatus, usage, damage: answers.damage,
    daysOnMarket: live?.daysOnMarket ?? history?.daysListed ?? null, highMiles: first.hits.some((h) => h.id === "high-miles"),
    priceCut: history?.priceCut ?? null, certified: makerCertified(m.text, l.sellerType),
  };
  const valuation = valueCar(srcs, base);
  // Selling your own car: what a private buyer pays, and a dealer's retail for comparison.
  const sellV = vinOnly
    ? {
        privateV: valueCar(srcs, { ...base, price: null, sellerType: "private", daysOnMarket: null, priceCut: null }),
        dealerV: valueCar(srcs, { ...base, price: null, sellerType: "dealer", daysOnMarket: null, priceCut: null }),
        active: srcs.active,
      }
    : null;
  // A real market value lets the "far below market" scam rules run: the price check's, or else the Deal finder's.
  const valuePct = valuation?.pctUnder ?? dealPct;
  // With no price check, the value is the guide number the buyer quoted: named as theirs, never "the market".
  const valueBasis = !sources && guide && valuation?.pctUnder != null ? `the ${guide.name} value you quoted` : null;
  const result = valuePct != null ? buildVerdict({ ...verdictInput, valuePct, valueBasis }, checklist) : first;
  return { result, valuation, sellV };
}

/** One price answer: the price check, else the similar cars, else a quoted guide. */
/**
 * Findings that leave the car's real miles in doubt: the seller's miles don't match the ad, a report or the listing
 * history shows a rollback or lower miles later. Every price for the car rests on its miles, so while one of these is
 * open there's no fair price, label, opening offer or walk-away (Dec 16 review, P0.2); the asking price stays.
 */
const MILES_DISPUTE = new Set(["msg-story-miles", "history-rollback", "history-miles-lower", "live-miles-lower", "proof-odometer", "proof-miles-lower", "ad-miles-lower"]);
export const milesDispute = (hits: readonly RuleHit[]): RuleHit | null => hits.find((h) => MILES_DISPUTE.has(h.id)) ?? null;
/** The line every price surface shows instead of a price while the miles are disputed. */
export const milesHoldText = (h: RuleHit) => `${h.title.replace(/\.$/, "")}: no fair price or offer until the real miles are proven (an odometer photo, a dated report or service record)`;

export function answerFor(i: { selling: boolean; m: Analysis; valuation: Valuation | null; cohort: Cohort | null; priced: boolean; guide: QuotedGuide | null; hits?: readonly RuleHit[] }): PriceAnswer | null {
  if (i.selling) return null;
  if (i.hits && milesDispute(i.hits)) return null;
  const byVin = !!(i.m.vinCheck?.ok && i.m.listing.vin);
  const check = i.priced
    ? { checkBasis: "similar cars", checkName: byVin ? "the VIN price check" : "the price check by year, model and miles" }
    : { checkName: `the ${i.guide?.name ?? "price guide"} value you quoted` };
  const ans = priceAnswer({ price: i.m.listing.price, privateSeller: i.m.listing.sellerType === "private", valuation: i.valuation, cohort: i.cohort, ...check });
  // Money asked for before the car is seen: the market range stays as information, but no offer or walk-away
  // (negotiating isn't the next step while that warning stands).
  if (ans && i.hits?.some((h) => h.id === "live-price-differs")) {
    // The same VIN listed at another price (R11): the range stays as information; no label, offer or walk-away rests
    // on a price that isn't settled.
    return { ...ans, label: null, labelText: "Price not settled (same VIN at another price)", pctUnder: null, open: null, walkAway: null, openWhy: null };
  }
  return ans && i.hits && paymentWarning(i.hits) ? { ...ans, open: null, walkAway: null, openWhy: null } : ans;
}
/** A serious warning about paying (money before viewing, an inspection only after paying): no negotiation advice. */
const PAYMENT_WARNING = /^(?:msg-)?(?:pay-gift-card|pay-wire|pay-app-upfront|deposit-first|inspection-after-payment|pay-third-party)$/;
export const paymentWarning = (hits: readonly { id: string }[]) => hits.some((h) => PAYMENT_WARNING.test(h.id));

/** What the web research found for this VIN, as findings in the verdict itself. */
export function webHits(web: WebFind | null): RuleHit[] {
  return web?.verdict === "problem"
    ? [{ id: "web-record", action: "hide", title: "An online record shows this VIN was sold at a salvage or insurance auction, or branded", reason: web.headline }]
    : web?.verdict === "damage"
      ? [{ id: "web-damage", action: "flag", title: "An online record shows damage on this VIN", reason: web.headline }]
      : [];
}

/** The decision: every finding with its severity, area and evidence, and the page's headline. */
export function decisionFrom(i: {
  a: Analysis;
  m: Analysis;
  hits: RuleHit[];
  web: WebFind | null;
  answers: ReportAnswers;
  checklist: SellerChecklist;
  priced: boolean;
  valuation: Valuation | null;
  dealChecked: { summary: string; wrong: number; remove: number } | null;
}): Decision {
  const { a, m, valuation } = i;
  return decide({
    hits: [...i.hits, ...webHits(i.web)],
    kind: a.listing.kind,
    hasVin: !!(a.vinCheck?.ok ? a.listing.vin : null),
    hasPrice: m.listing.price != null,
    priceNotSure: adSaysPrice(m),
    decoded: !!a.decoded,
    recalls: a.recalls?.length ?? null,
    report: i.answers,
    checklist: i.checklist,
    dealer: m.listing.sellerType === "dealer",
    adTitle: m.listing.titleStatus,
    listingStatesHistory: accidentHistoryConfirmed(m.listing, EMPTY_REPORT),
    priced: i.priced,
    price: valuation ? { label: valuation.label, low: valuation.low, high: valuation.high, confidence: valuation.confidence, unpriced: valuation.unpriced } : null,
    milesHold: (() => {
      const h = milesDispute(i.hits);
      return h ? milesHoldText(h) : null;
    })(),
    dealSheet: i.dealChecked,
  });
}

const adSaysPrice = (m: Analysis) => adSays(m.listing, "price");

/** What the ad leaves open that could still be added to its price, in words, or null (shared with the buyer's price rule). */
export function openCharges(l: Analysis["listing"]): string | null {
  const unclear = [...(l.addonsUnclear ?? []), ...(l.priceTerms?.addons.filter((x) => x.status === "unclear") ?? [])];
  const parts = [
    l.feeUnstated ? "its dealer fees (the ad adds them without an amount)" : null,
    unclear.length ? `${unclear.map((x) => `the $${x.amount.toLocaleString("en-US")} ${x.label}`).join(" and ")}, if required` : null,
  ].filter(Boolean);
  return parts.length ? parts.join("; ") : null;
}

/**
 * Everything the check knows, as facts with their trust: what the final verdict (VerdictSummary) and the AI analyst
 * reason over (lib/verdict/). Also the car's facts for the buyer's rules and the hybrid battery warranty left.
 */
export function evidenceFrom(i: {
  a: Analysis;
  /** The ad as read, before anything the buyer told. */
  original: Analysis;
  m: Analysis;
  decision: Decision;
  answers: ReportAnswers;
  checklist: SellerChecklist;
  live: LiveListing | null;
  history: HistorySummary | null;
  answer: PriceAnswer | null;
  rules: BuyerRules | null;
  web: WebFind | null;
  dealerWeb: DealerResearch | null;
}): { facts: Fact[]; fitCar: ReturnType<typeof fitFacts>; fit: ReturnType<typeof fitCheck> | null; battery: ReturnType<typeof batteryFor>; historySellers: string[] } {
  const { a, original, m, live, history, web } = i;
  // This car's facts for the rules: the history report read here first, then the seller, the feed (bad news only), the ad.
  const pt = powertrainOf(a).value;
  const car = carIdentity({ listing: m.listing, decoded: a.decoded, vinCheck: a.vinCheck });
  const fitCar = fitFacts({
    ...car,
    hybrid: pt === "hybrid" || pt === "plug-in hybrid" ? true : pt ? false : original.listing.adHybrid ? true : null,
    price: m.listing.price, fee: m.listing.docFee, color: m.listing.exteriorColor, terms: m.listing.priceTerms ?? null, open: openCharges(m.listing),
    adTitle: original.listing.titleStatus, adAccident: original.listing.accident, adAccidentOrDamage: !!original.listing.accidentOrDamage,
    report: i.answers, sellerSaysAccident: i.checklist.anyAccidents ?? null,
    feed: live ? { name: live.source, accidentCount: live.accidentCount } : null,
  });
  const fit = i.rules ? fitCheck(i.rules, fitCar) : null;
  // The maker's hybrid battery warranty left (published terms only; lib/deal/battery).
  const battery = pt === "hybrid" ? batteryFor({ ...car, hybrid: true, miles: m.listing.miles }) : null;
  const carYear = car.year;
  // One name per business: the feed spells the same dealer differently ("GMC" / "Gmc").
  const historySellers = history ? history.stints.map((x) => x.seller).filter((n, k, all) => all.findIndex((o) => o.toLowerCase() === n.toLowerCase() || sameSeller(o, n)) === k) : [];
  const facts = buildEvidence({
    findings: i.decision.findings.map((f) => ({ id: f.id, title: f.title, reason: f.reason, severity: f.severity, evidence: f.evidence, area: f.area })),
    asking: m.listing.price, fee: dealerFee(m.listing), miles: m.listing.miles,
    milesDisputed: i.decision.findings.some((f) => f.id === "msg-story-miles") ? disputeLine(m.listing, "miles") ?? "the seller's messages give different miles from the ad" : i.decision.findings.some((f) => MILES_DISPUTE.has(f.id)) ? "the records give different miles" : null,
    milesPerYear: m.listing.miles != null && carYear != null ? milesPerYear(m.listing.miles, carYear) : null,
    answer: i.answer, fit,
    battery: battery ? { text: batteryText(battery), over: battery.over, href: REF[battery.term.source].href } : null,
    breaks: (() => {
      const text = breaksFact(atMiles(m.breaks ?? a.breaks, m.listing.miles));
      return text ? { text, href: REF.nhtsaData.href } : null;
    })(),
    history: history ? { sellers: historySellers, salePeriods: history.salePeriods.length, daysListed: history.daysListed, firstSeen: history.stints[0]?.firstSeen ?? null } : null,
    feed: live ? { name: live.source, accidentCount: live.accidentCount, trim: live.trim } : null,
    ad: { accident: original.listing.accident, trim: original.listing.trim ?? null },
    distance: m.listing.distanceMiles, recalls: a.recalls?.length ?? null,
    web: web ? { sites: web.sites, href: web.href } : null,
    outside: i.dealerWeb ? dealerFacts(i.dealerWeb) : [],
  });
  return { facts, fitCar, fit, battery, historySellers };
}

/**
 * The whole check from the server side (the Auto search's deep check): the listing as analyzed, the price check, the
 * web research and the buyer's rules, with nothing told, no proof and no checklist. The same steps the page runs.
 */
export function fullCheck(i: { a: Analysis; done: PriceDone | null; web: WebFind | null; dealerWeb: DealerResearch | null; rules: BuyerRules | null; zip: string | null }) {
  const { a, done } = i;
  const known = knownFrom(a, done);
  const m: Analysis = { ...a, listing: { ...known.merged, miles: known.miles } };
  const history = done?.history ? summarizeHistory(done.history) : null;
  const vinOnly = a.listing.kind === "vin";
  const { result, valuation } = verdictAndValue({
    a, m, done, history, checklist: {}, phoneMatches: [], answers: EMPTY_REPORT, proofHits: [], milesUsed: known.miles, trimUsed: known.trim, vinOnly, deal: null, guide: null, zip: i.zip,
  });
  // The same holds as on the page: disputed miles, a payment warning or a same-VIN price conflict pause the label and offer.
  const answer = answerFor({ selling: false, m, valuation, cohort: null, priced: !!done?.sources, guide: null, hits: result.hits });
  const decision = decisionFrom({ a, m, hits: result.hits, web: i.web, answers: EMPTY_REPORT, checklist: {}, priced: !!done?.sources, valuation, dealChecked: null });
  const ev = evidenceFrom({ a, original: a, m, decision, answers: EMPTY_REPORT, checklist: {}, live: done?.live ?? null, history, answer, rules: i.rules, web: i.web, dealerWeb: i.dealerWeb });
  return { m, known, history, result, valuation, answer, decision, ...ev };
}
