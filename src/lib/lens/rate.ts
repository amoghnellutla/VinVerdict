/**
 * Lens (plan step 3, the Chrome extension): what each listing card on a site gets, as short badges and whether it
 * breaks his rules. Pure. Every badge comes from the same rules as the rest of VinVerdict, and says only what's known:
 *
 * - the ad's own words (a branded title, an accident), never cleared by them (a card's "clean title" is the seller's
 *   word, not a record);
 * - My rules (`fitCheck`): a car that breaks one is marked, so the extension can dim or hide it;
 * - for a hybrid the market table prices, its generation's asking prices at similar miles (`generationPrice`, clean-title listings in the market table): under,
 *   typical or above; far under is a title question first (`pricedLikeBranded`), under half is bait (`baitFloor`'s
 *   line); with too few listings nothing is said about the price;
 * - what he's already done with it in Auto search (tracked, passed).
 */

import { carName as fullName, type MarketCar } from "@/lib/deal/market";
import { pricedLikeBranded, shareUnder } from "@/lib/deal/title-risk";
import { marketFamily } from "@/lib/market/rows";
import { genCompare, generationPrice, type GenBasis, type GenPrice, type GenRow } from "@/lib/searches/generation-price";
import { plugIn, TRACK_TEXT, type TrackStatus } from "@/lib/searches/match";
import { fitCheck, fitFacts, type BuyerRules, type FitItem } from "@/lib/rules/rules";

export type LensTone = "good" | "warn" | "bad" | "info";
export type LensBadge = { tone: LensTone; text: string; why: string };
export type LensRating = {
  /** The card's listing address, as sent. */
  u: string;
  /** "2016 Toyota Camry Hybrid XLE", or null when the card didn't say enough to name the car. */
  name: string | null;
  price: number;
  miles: number | null;
  /** Each of his rules for this car: met, broken or not known yet, with the detail (the side panel lists them). */
  fit: Pick<FitItem, "rule" | "status" | "detail">[];
  badges: LensBadge[];
  /** Why it's dimmed (a broken rule, or he passed on it); null: shown as usual. */
  dim: string | null;
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const k = (n: number) => `$${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
const genName = (p: GenPrice) => `${p.years ? `${p.years[0]}–${p.years[1]}` : `${p.gen.from}–${p.gen.to ?? "now"}`} ${p.gen.model} Hybrid`;
const basis = (p: GenPrice, b: GenBasis) =>
  `the middle half of ${b.n} ${genName(p)} listings that say clean title${b.withFee ? " with a known fee, price plus fee" : ""}${p.miles ? `, ${p.miles[0].toLocaleString("en-US")}–${p.miles[1].toLocaleString("en-US")} miles` : ""}, from the last 90 days${b.assumption ? " (under 20 listings: a rough guide)" : ""}`;

/** The model rule's own words (fitCheck's detail) as a short badge: the wrong car, too old, or not a hybrid. */
const modelText = (detail: string) => (/older than/.test(detail) ? "Too old for your list" : /isn't a hybrid/.test(detail) ? "Not a hybrid" : "Not on your list");

const carName = (c: MarketCar): string | null => (c.year && c.make && c.model ? fullName(c) : null);

/** One card's badges, most important first (the extension shows the first two and the rest on hover). */
export function rateCard(c: MarketCar, u: string, rows: GenRow[], rules: BuyerRules, known?: { status: TrackStatus | null } | null): LensRating {
  const badges: LensBadge[] = [];
  let dim: string | null = null;

  if (known?.status === "passed") dim = "You passed on this car";
  else if (known?.status) badges.push({ tone: "info", text: TRACK_TEXT[known.status], why: "In your Auto search tracker" });

  const plug = plugIn({ model: c.model, trim: c.trim, url: c.url, adText: c.adText });
  if (plug) {
    badges.push({ tone: "info", text: "Plug-in hybrid", why: "A plug-in hybrid is its own car with its own prices, not the hybrid on your list." });
  }
  if (c.titleBranded) badges.push({ tone: "bad", text: "Branded title", why: "The ad itself says the title is branded (salvage, rebuilt, flood or similar)." });
  if (c.accident === "reported") badges.push({ tone: "bad", text: "Accident mentioned", why: "The ad mentions an accident or damage." });

  const fit = fitCheck(
    rules,
    fitFacts({
      year: c.year, make: c.make, model: c.model, hybrid: c.hybrid, price: c.price, color: c.color,
      adTitle: c.titleBranded ? "branded" : c.cleanTitle ? "clean" : "unknown",
      adAccident: c.accident === "reported" ? "reported" : c.accident === "none" ? "none" : "unknown",
      report: { damage: "unknown", title: "unknown" }, sellerSaysAccident: null, feed: null,
    }),
  );
  const broken = fit.items.filter((i) => i.status === "unmet");
  if (broken.length) {
    dim ??= `Breaks your rules: ${[...broken].sort((a, b) => Number(b.id === "model") - Number(a.id === "model")).map((b) => b.detail).join("; ")}`;
    // The title and accident rules already have their own badge above.
    // The wrong car altogether is said before its price.
    const own = broken.find((b) => b.id === "model") ?? broken.find((b) => b.id === "price");
    if (own) badges.push({ tone: "bad", text: own.id === "price" ? "Over your limit" : modelText(own.detail), why: broken.map((b) => `${b.rule}: ${b.detail}`).join(". ") });
  }

  // Only a car the market table prices (a Camry or Accord the card says is a hybrid): a gas Camry, or one whose card
  // doesn't say, would look cheap against hybrid prices.
  const gp = c.price > 0 && !plug && marketFamily(c) ? generationPrice(rows, { make: c.make, model: c.model, year: c.year, miles: c.miles, url: c.url ?? u, vin: c.vin }) : null;
  if (gp) {
    // Like for like (`genCompare`): its price plus its known fee against listings' price plus theirs, else asking
    // against asking.
    const b = genCompare(gp, c);
    const mine = `${usd(b.value)}${b.withFee ? " with its dealer fee" : ""}`;
    const under = shareUnder(b.value, b.mid);
    const range = `${k(b.low)}–${k(b.high)}`;
    if (b.value < 0.5 * b.mid) {
      badges.push({ tone: "bad", text: "Too cheap to trust", why: `${mine} is under half of what these cars ${b.withFee ? "cost with their fees" : "ask"} (${range}, ${basis(gp, b)}): bait, a branded title, or a car with a story.` });
    } else if (pricedLikeBranded(b.value, b.mid, false)) {
      badges.push({ tone: "warn", text: `${Math.round(under * 100)}% under: check title first`, why: `${mine} is ${Math.round(under * 100)}% under the typical ${usd(b.mid)} (${basis(gp, b)}). Cars this far under are often rebuilt or salvage; the ad's word isn't a record. Run the VIN through NICB VINCheck before anything else.` });
    } else if (b.value < b.low) {
      badges.push({ tone: "good", text: `${k(b.low - b.value)} under typical`, why: `${mine} is under ${range}, ${basis(gp, b)}.` });
    } else if (b.value > b.high) {
      badges.push({ tone: "warn", text: `${k(b.value - b.high)} over typical`, why: `${mine} is over ${range}, ${basis(gp, b)}.` });
    } else {
      badges.push({ tone: "info", text: "Typical price", why: `${mine} is inside ${range}, ${basis(gp, b)}.` });
    }
  }

  const order: Record<LensTone, number> = { bad: 0, warn: 1, good: 2, info: 3 };
  badges.sort((a, b) => order[a.tone] - order[b.tone]);
  return { u, name: carName(c), price: c.price, miles: c.miles, fit: fit.items.map(({ id, rule, status, detail }) =>
    // The ad's "clean title" is the seller's word, not a record: not known yet, never met.
    id === "title" && status === "met" ? { rule, status: "unknown" as const, detail: "The ad says clean title; no record confirms it yet (NICB VINCheck or a history report)" } : { rule, status, detail },
  ), badges: badges.slice(0, 4), dim };
}
