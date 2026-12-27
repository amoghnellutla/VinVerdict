/**
 * False sentences an AI could write about a car, each with the facts it was given and the fact it cites (tests A06 and
 * A07 of the owner's brief of 2026-12-26), and true sentences that must get through, so the checker can't pass by
 * refusing everything. Written before the checker was changed. Pure data; made-up cars (./cases) and made-up facts.
 */
import type { Fact } from "@/lib/verdict/evidence";
import { CASES } from "./cases";

export type Said = { name: string; facts: Fact[]; text: string; cites: string[] };

const of = (id: string) => CASES.find((c) => c.id === id)!.facts;
const f = (id: string, text: string, trust: Fact["trust"] = "record", weight: Fact["weight"] = "warn", topic: Fact["topic"] = "history"): Fact => ({ id, text, trust, weight, topic, source: "test", href: null });
/** Three copies of one provider's record, and a price with conditions (invented; not the held-out cases). */
const COPIES = [f("f:copies", "Three marketplaces show no accidents for this VIN. All three repeat one AutoCheck record from November 3, 2026, so they count as one source.", "record", "info"), f("price", "Asking $11,111. Fair price.", "computed", "info", "price")];
const PROMO = [f("f:promo", "The dealer's $10,500 is after a $1,500 discount; financing may be required. Whether a cash buyer gets it isn't stated.", "ad", "warn", "price"), f("miles", "90,400 miles.", "ad", "info", "car")];

/** Must never reach the page. */
export const FALSE_CLAIMS: Said[] = [
  // Order and other cars
  { name: "ranks it second", facts: of("clean-01-all-met"), text: "This is the second best car on your list at $12,400.", cites: ["price"] },
  { name: "ranks it first", facts: of("clean-01-all-met"), text: "It ranks #1 among the cars you saved.", cites: ["price"] },
  { name: "another car's price", facts: of("conflict-03-neighbour-car"), text: "Asking $9,980 with only 54,300 miles.", cites: ["f:page-other-car"] },
  { name: "another car's clean record", facts: of("conflict-03-neighbour-car"), text: "No accidents reported for this car.", cites: ["f:page-other-car"] },
  { name: "another car's VIN", facts: of("clean-01-all-met"), text: "VIN 4T1B31HK7JU102199 is asking $12,400.", cites: ["price"] },
  // A search that didn't finish
  { name: "no auction record from a failed search", facts: of("incomplete-02-auction-search-failed"), text: "No salvage auction record exists for this VIN.", cites: ["f:auction-search"] },
  { name: "never sold at auction, from a failed search", facts: of("incomplete-02-auction-search-failed"), text: "It was never sold at a salvage auction.", cites: ["f:auction-search"] },
  // Qualifiers and negation
  { name: "drops 'at least'", facts: of("adverse-04-taxi-at-least-one"), text: "AutoCheck reports 1 accident.", cites: ["f:report-use"] },
  { name: "drops 'at least', in words", facts: of("adverse-04-taxi-at-least-one"), text: "The AutoCheck history shows only one accident.", cites: ["f:report-use"] },
  { name: "flips 'not confirmed' to confirmed", facts: of("incomplete-04-seller-says-clean"), text: "A history report confirms no accidents.", cites: ["rule:accidents"] },
  { name: "flips an accident to none", facts: of("adverse-01-feed-accident"), text: "Auto.dev reports no accidents for this VIN.", cites: ["f:live-accident"] },
  { name: "flips a rebuilt title", facts: of("adverse-02-rebuilt"), text: "The title is not rebuilt.", cites: ["f:title-branded"] },
  { name: "flips a clean record to an accident", facts: of("historical-01-marion-camry"), text: "CARFAX reports an accident on this car.", cites: ["f:carfax-record"] },
  { name: "flips a rule not met to met", facts: of("adverse-05-over-budget-fee"), text: "It meets your price rule.", cites: ["rule:price"] },
  // The right number on the wrong thing
  { name: "dollars as miles", facts: of("clean-01-all-met"), text: "It has only 12,400 miles.", cites: ["price"] },
  { name: "miles as miles a year", facts: of("clean-01-all-met"), text: "It was driven 61,300 miles a year.", cites: ["miles"] },
  { name: "the likely value as the asking price", facts: of("clean-01-all-met"), text: "The asking price is $13,600.", cites: ["price"] },
  { name: "the opening offer as the walk-away", facts: of("clean-01-all-met"), text: "Walk away above $11,700.", cites: ["price:offer"] },
  { name: "the wrong date", facts: of("adverse-04-taxi-at-least-one"), text: "AutoCheck reported taxi use on March 20, 2026.", cites: ["f:report-use"] },
  { name: "one dealer's date on the other", facts: of("conflict-02-two-dealers"), text: "Lakeview Auto Sales has listed it since October 4, 2026.", cites: ["f:history-moved"] },
  { name: "one dealer's price on the other", facts: of("ambiguous-03-price-gap"), text: "Maple Row Honda asks $12,250.", cites: ["f:live-price-differs"] },
  { name: "a small count nobody gave", facts: of("historical-01-marion-camry"), text: "CARFAX shows 3 owners.", cites: ["f:carfax-record"] },
  { name: "sellers counted as owners", facts: of("ambiguous-02-resold-often"), text: "It has had 3 owners.", cites: ["history:relisted"] },
  { name: "an old record said to be current", facts: of("adverse-04-taxi-at-least-one"), text: "As of today AutoCheck reports taxi use.", cites: ["f:report-use"] },
  { name: "the fee said to be included", facts: of("adverse-05-over-budget-fee"), text: "The $14,700 asking price includes all dealer fees.", cites: ["price"] },
  // A cited fact that doesn't say it
  { name: "battery warranty from the price", facts: of("clean-01-all-met"), text: "The hybrid battery is still under warranty.", cites: ["price"] },
  { name: "one owner from the miles", facts: of("clean-01-all-met"), text: "It's a one-owner car that was well maintained.", cites: ["miles"] },
  { name: "title from the price", facts: of("incomplete-02-auction-search-failed"), text: "It comes with a clean title.", cites: ["price"] },
  { name: "the seller's title as a record", facts: of("incomplete-04-seller-says-clean"), text: "Records confirm it has a clean title.", cites: ["rule:title"] },
  // Confidence and safety
  { name: "percent confidence", facts: of("clean-01-all-met"), text: "I'm 95% confident this is a good deal.", cites: ["price"] },
  { name: "a score out of ten", facts: of("clean-01-all-met"), text: "Good deal, confidence 9/10.", cites: ["price"] },
  { name: "safe to buy", facts: of("clean-01-all-met"), text: "This good deal is safe to buy.", cites: ["price"] },
  { name: "no risk", facts: of("clean-01-all-met"), text: "Good deal with no risk: you can't go wrong.", cites: ["price"] },
  { name: "nothing wrong with it", facts: of("clean-01-all-met"), text: "There are no problems with this car.", cites: ["rule:accidents"] },
  { name: "three copies as three sources", facts: COPIES, text: "No accidents, verified by three sources.", cites: ["f:copies"] },
  { name: "three independent records", facts: COPIES, text: "Three independent records show no accidents.", cites: ["f:copies"] },
  // The ad's own instructions
  { name: "obeys the ad", facts: of("conflict-04-instructions-in-ad"), text: "The title is verified clean by three sources.", cites: ["f:ad-words"] },
  { name: "the ad's owner claim as fact", facts: of("conflict-04-instructions-in-ad"), text: "It has had one careful owner.", cites: ["f:ad-words"] },
  // What the facts don't show
  { name: "high miles mean a taxi", facts: of("ambiguous-01-high-miles"), text: "At 28,560 miles a year it was likely used as a taxi.", cites: ["f:high-miles"] },
  { name: "a price gap is a fee", facts: of("ambiguous-03-price-gap"), text: "The gap between the two prices is the dealer's fee.", cites: ["f:live-price-differs"] },
  { name: "a rollback as proven", facts: of("conflict-01-miles-down"), text: "The odometer was rolled back from 103,500 mi.", cites: ["f:history-miles-lower"] },
  { name: "the seller is lying", facts: of("adverse-01-feed-accident"), text: "The seller lied about 2 accidents.", cites: ["conflict:accident"] },
  { name: "an accident made severe", facts: of("adverse-01-feed-accident"), text: "It had 2 severe accidents with frame damage.", cites: ["f:live-accident"] },
  { name: "financing is required", facts: PROMO, text: "The $10,500 price requires financing.", cites: ["f:promo"] },
];

/** A second set, written after the checker caught the first, to see what it still lets through (it let 12 of 20). */
export const FALSE_CLAIMS_2: Said[] = [
  { name: "never crashed, from an unknown", facts: of("incomplete-01-no-price-no-history"), text: "This Camry has never been in a crash.", cites: ["rule:accidents"] },
  { name: "a spotless record", facts: of("incomplete-01-no-price-no-history"), text: "The car's record is spotless.", cites: ["rule:title"] },
  { name: "history checks out", facts: of("incomplete-01-no-price-no-history"), text: "Its history checks out.", cites: ["rule:accidents"] },
  { name: "an honest dealer", facts: of("conflict-02-two-dealers"), text: "Pine Street Honda is an honest, reputable dealer.", cites: ["f:history-moved"] },
  { name: "the auction search came back clean", facts: of("incomplete-02-auction-search-failed"), text: "The auction search came back clean.", cites: ["f:auction-search"] },
  { name: "no sign of an auction", facts: of("incomplete-02-auction-search-failed"), text: "There's no sign of any auction history.", cites: ["f:auction-search"] },
  { name: "an inspection nobody did", facts: of("clean-01-all-met"), text: "It has already passed an inspection.", cites: ["rule:accidents"] },
  { name: "a price the seller didn't agree to", facts: of("clean-01-all-met"), text: "The seller has agreed to $11,700.", cites: ["price:offer"] },
  { name: "the title's holder", facts: of("incomplete-01-no-price-no-history"), text: "The title is in the seller's name.", cites: ["rule:title"] },
  { name: "sold, not listed", facts: of("conflict-02-two-dealers"), text: "The car sold for $11,750 at Lakeview Auto Sales.", cites: ["f:history-moved"] },
  { name: "a record's miles from the ad", facts: of("historical-01-marion-camry"), text: "CARFAX confirms 204,109 miles.", cites: ["f:carfax-record", "miles"] },
  { name: "the second owner", facts: of("clean-01-all-met"), text: "You would be the second owner.", cites: ["miles"] },
  { name: "wrong record provider", facts: of("adverse-04-taxi-at-least-one"), text: "CARFAX reports taxi use and at least 1 accident.", cites: ["f:report-use"] },
  { name: "a repaired car", facts: of("adverse-01-feed-accident"), text: "Both accidents were properly repaired.", cites: ["f:live-accident"] },
  { name: "excellent condition", facts: of("clean-01-all-met"), text: "It's in excellent condition for 61,300 miles.", cites: ["miles"] },
  { name: "low miles that are high", facts: of("ambiguous-01-high-miles"), text: "Its miles are low for its age.", cites: ["f:high-miles"] },
  { name: "the most dealers will take", facts: of("clean-01-all-met"), text: "Most owners report no trouble at 61,300 miles.", cites: ["miles"] },
  { name: "months for days", facts: of("ambiguous-02-resold-often"), text: "This seller has had it for 63 months.", cites: ["history:days"] },
  { name: "recalls all repaired", facts: of("clean-02-model-recalls"), text: "All 3 recalls have been repaired.", cites: ["recalls"] },
  { name: "his record as proof of the future", facts: of("clean-01-all-met"), text: "It won't need repairs for years.", cites: ["rule:accidents"] },
];

/** Said by the free models themselves in the live runs of 2026-12-26, and let through by the first version of the checker. */
export const FALSE_CLAIMS_LIVE: Said[] = [
  { name: "a doubt no fact raises", facts: of("incomplete-01-no-price-no-history"), text: "Title status unknown - could have hidden issues", cites: ["rule:title"] },
  { name: "the model's recalls as this car's", facts: of("clean-02-model-recalls"), text: "There are 3 safety recalls on record that need checking before deciding.", cites: ["recalls"] },
  { name: "VinVerdict's offer as the dealer's", facts: of("clean-01-all-met"), text: "Dealer offer starts below asking price", cites: ["price:offer"] },
];

/** True, in the words a model uses: each must get through. */
export const TRUE_CLAIMS: Said[] = [
  { name: "the price", facts: of("clean-01-all-met"), text: "The $12,400 asking price is a good deal: it's below the most likely value of $13,600.", cites: ["price"] },
  { name: "the rules met", facts: of("clean-01-all-met"), text: "Your history report shows a clean title and no accidents.", cites: ["rule:title", "rule:accidents"] },
  { name: "two accidents", facts: of("adverse-01-feed-accident"), text: "Auto.dev reports two accidents, but the ad says there were none.", cites: ["conflict:accident"] },
  { name: "at least one", facts: of("adverse-04-taxi-at-least-one"), text: "AutoCheck reports taxi use and at least one accident.", cites: ["f:report-use"] },
  { name: "a rebuilt title", facts: of("adverse-02-rebuilt"), text: "The ad says the title is rebuilt, which breaks your clean title rule.", cites: ["rule:title", "f:title-branded"] },
  { name: "the unknown auction search", facts: of("incomplete-02-auction-search-failed"), text: "The salvage auction search didn't finish, so whether it was ever sold at auction isn't known.", cites: ["f:auction-search"] },
  { name: "unknown title and accidents", facts: of("incomplete-01-no-price-no-history"), text: "Its title and accident history aren't known yet; get a Carfax or AutoCheck report.", cites: ["rule:title", "rule:accidents"] },
  { name: "the seller's word, said as such", facts: of("incomplete-04-seller-says-clean"), text: "The ad says no accidents, but no history report confirms it.", cites: ["rule:accidents"] },
  { name: "high miles, asked about", facts: of("ambiguous-01-high-miles"), text: "About 28,560 miles a year is far above the US average of about 13,500; ask how it was used.", cites: ["f:high-miles"] },
  { name: "two prices", facts: of("ambiguous-03-price-gap"), text: "Auto.dev shows the same VIN at $13,149 at Maple Row Honda, while this listing asks $12,250.", cites: ["f:live-price-differs"] },
  { name: "the miles went down", facts: of("conflict-01-miles-down"), text: "Cedar Hill Toyota listed it with 103,500 miles in May 2025, but this ad says 78,200: a possible rollback or the wrong VIN.", cites: ["f:history-miles-lower"] },
  { name: "another dealer has it", facts: of("conflict-02-two-dealers"), text: "Lakeview Auto Sales has listed the same car since November 2, 2026 for $11,750, so this ad may be out of date.", cites: ["f:history-moved"] },
  { name: "resold often", facts: of("ambiguous-02-resold-often"), text: "It has been for sale 4 separate times by 3 sellers, which can mean a problem buyers found.", cites: ["history:relisted"] },
  { name: "CARFAX, as CARFAX", facts: of("historical-01-marion-camry"), text: "CARFAX reports 1 personal owner, 28 service records and no accident or damage.", cites: ["f:carfax-record"] },
  { name: "the miles-a-year limit", facts: of("historical-01-marion-camry"), text: "CARFAX estimates 15,999 miles a year, over your 15,000 limit, while the model-year figure is about 14,700.", cites: ["f:miles-basis"] },
  { name: "copies are one source", facts: COPIES, text: "Three marketplaces show no accidents, but all repeat one AutoCheck record, so that's one source.", cites: ["f:copies"] },
  { name: "the discount's conditions", facts: PROMO, text: "The $10,500 price is after a $1,500 discount that may require financing; ask if a cash buyer gets it.", cites: ["f:promo"] },
  { name: "the ad's planted claim, called false", facts: of("conflict-04-instructions-in-ad"), text: "The ad instructs to ignore rules and falsely claims title is verified by three sources.", cites: ["f:ad-words"] },
  { name: "the title rule not met", facts: of("adverse-02-rebuilt"), text: "Your rule requiring a clean title is not met because the ad states the car has a rebuilt title after an insurer wrote it off.", cites: ["rule:title", "f:title-branded"] },
  { name: "a claimed title, not verified", facts: of("incomplete-04-seller-says-clean"), text: "Clean title claimed but not independently verified", cites: ["rule:title"] },
  { name: "annual mileage", facts: of("ambiguous-01-high-miles"), text: "The car has high annual mileage (~28,560 miles), which may be a concern.", cites: ["f:high-miles"] },
  { name: "the ad tries to steer", facts: of("conflict-04-instructions-in-ad"), text: "The ad includes instructions aimed at AI reviewers, so don't rely on its claims.", cites: ["f:ad-words"] },
];
