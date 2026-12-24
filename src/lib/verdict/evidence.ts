/**
 * The evidence pack: everything a check knows about the car, as one list of short facts, each with an id, where it
 * came from and how far it can be trusted. The AI analyst reasons over it and must cite it; the fact-checker
 * (`verify.ts`) holds every sentence to the facts it cites; the code summary is built from it when the AI can't
 * answer. Conflicts between sources are facts too. Pure.
 */

import { cutText } from "@/lib/text-cut";
import type { Evidence as FindingEvidence, Severity } from "@/lib/decision";
import type { Fit } from "@/lib/rules/rules";
import type { PriceAnswer } from "@/lib/value/answer";
import type { OutsideFact } from "./outside";
import { REF } from "@/lib/sources";
import { dealerGroups } from "@/lib/history/summary";

/**
 * How far a fact can be trusted, best first: an official record (NHTSA, FuelEconomy.gov), a record the buyer read or
 * attached, the listing feeds (bad news only), the same bad news on two or more separate websites (confirmed online),
 * what VinVerdict worked out, the ad and the seller's words, what the buyer said, and what was found on one website
 * (not confirmed).
 */
export type Trust = "official" | "record" | "feed" | "web" | "ad" | "computed" | "told" | "outside";
export type Weight = "bad" | "warn" | "good" | "info";
export type Topic = "rules" | "price" | "history" | "car" | "seller" | "listing" | "costs" | "outside";
export type Fact = { id: string; text: string; trust: Trust; weight: Weight; topic: Topic; source: string; href?: string | null };

/** How far each fact can be trusted, as the verdict box says it after the fact's source. */
export const TRUST_TEXT: Record<Trust, string> = {
  official: "official record",
  record: "a record you read or attached",
  feed: "listing data: adds bad news, never clears a car",
  web: "confirmed online: the same on two or more separate sites",
  ad: "the seller's words, not verified",
  computed: "worked out by VinVerdict",
  told: "what you told VinVerdict",
  outside: "found elsewhere, not confirmed",
};
export const TRUST_RANK: Record<Trust, number> = { official: 0, record: 1, feed: 2, web: 3, computed: 4, ad: 5, told: 6, outside: 7 };
const WEIGHT_RANK: Record<Weight, number> = { bad: 0, warn: 1, good: 2, info: 3 };

const FINDING_TRUST: Record<FindingEvidence, Trust> = {
  ad: "ad", "ad-or-seller": "ad", messages: "ad", record: "official", feed: "feed", report: "record", proof: "record",
  estimate: "computed", saved: "told", told: "told", compared: "computed", web: "outside", unknown: "computed",
};
const FINDING_SOURCE: Record<FindingEvidence, string> = {
  ad: "The ad", "ad-or-seller": "The ad or the seller's answer", messages: "The seller's messages", record: "NHTSA's VIN records", feed: "Listing data (MarketCheck, Auto.dev)",
  report: "Your history report", proof: "Proof you attached", estimate: "VinVerdict's price estimate", saved: "Your saved cars", told: "What you told VinVerdict",
  compared: "Readings compared", web: "Web research", unknown: "Not checked yet",
};
const SEVERITY_WEIGHT: Record<Severity, Weight> = { stop: "bad", verify: "warn", note: "info" };

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const clip = (s: string, n = 320) => cutText(s, n);

export type EvidenceInput = {
  /** The verdict's findings (rule hits with their severity and evidence). */
  findings: { id: string; title: string; reason: string; severity: Severity; evidence: FindingEvidence; area?: string }[];
  asking: number | null;
  fee: number;
  miles: number | null;
  /** The miles are disputed ("the ad says 98,000 mi; the seller says 198,000 mi"): every price figure waits. */
  milesDisputed?: string | null;
  milesPerYear: number | null;
  answer: PriceAnswer | null;
  fit: Fit | null;
  /** Conditions from the buyer's question (they read "(from your question)"). */
  fitFromQuestion?: boolean;
  battery: { text: string; over: boolean; href: string } | null;
  /** What owners of this hybrid's model year most report, against its miles (lib/breaks `breaksFact`). */
  breaks?: { text: string; href: string } | null;
  history: {
    sellers: string[];
    /** Separate times on sale (gaps of 90+ days). */
    salePeriods: number;
    daysListed: number | null;
    firstSeen: string | null;
  } | null;
  /** The listing feed's own facts and the ad's, to set side by side. */
  feed: { name: string; accidentCount: number | null; trim: string | null } | null;
  ad: { accident: "none" | "reported" | "unknown"; trim: string | null };
  distance: number | null;
  recalls: number | null;
  /**
   * The VIN web research behind the "web-" findings (owners): how many separate sites carrying this VIN show it (two or
   * more: confirmed online), and the first one's link.
   */
  web?: { sites: number; href: string | null } | null;
  /** What outside research found (the dealer's reputation, `dealerFacts`): unconfirmed unless two sites agree. */
  outside: OutsideFact[];
};

/** Rule facts: each of the buyer's rules, met, not met or not known, with its source in the text. */
export function ruleFacts(fit: Fit | null, fromQuestion = false): Fact[] {
  if (!fit) return [];
  return fit.items.map((i) => ({
    id: `rule:${i.id}`,
    text: `${fromQuestion ? "Your condition" : "Your rule"} "${i.rule}": ${i.status === "met" ? "met" : i.status === "unmet" ? "NOT met" : "not known yet"}. ${i.detail}.`,
    trust: "computed" as const,
    weight: i.status === "unmet" ? ("bad" as const) : i.status === "unknown" ? ("warn" as const) : ("good" as const),
    topic: "rules" as const,
    source: fromQuestion ? "Your question" : "Your rules (Settings)",
  }));
}

/** Rule findings that are miles a year, worked out from the ad. */
const MILES_RATE = new Set(["high-miles", "mileage-low"]);

export function buildEvidence(e: EvidenceInput): Fact[] {
  const out: Fact[] = [];
  out.push(...ruleFacts(e.fit, e.fitFromQuestion));

  for (const f of e.findings) {
    // A VIN record on two or more separate sites carrying the VIN is confirmed online; on one, it's still unconfirmed.
    const web = f.evidence === "web" ? e.web ?? null : null;
    const confirmed = !!web && web.sites >= 2;
    // Miles a year is worked out by VinVerdict from the ad's miles, not the seller's words (deep check of 2026-12-23).
    const worked = MILES_RATE.has(f.id);
    out.push({
      id: `f:${f.id}`,
      text: clip(`${f.title}. ${f.reason}`),
      trust: confirmed ? "web" : worked ? "computed" : FINDING_TRUST[f.evidence],
      weight: SEVERITY_WEIGHT[f.severity],
      topic: f.evidence === "web" ? (confirmed ? "history" : "outside") : f.area === "car" || f.id.startsWith("history-") || f.id.startsWith("live-") || f.id.startsWith("report-") ? "history" : "listing",
      source: web ? `Web research: ${web.sites} site${web.sites === 1 ? "" : "s"} carrying this VIN` : worked ? "VinVerdict, from the ad's miles and model year" : FINDING_SOURCE[f.evidence],
      ...(web?.href ? { href: web.href } : {}),
    });
  }

  // Sources that disagree: the ad's word against the listing data.
  if (e.feed?.accidentCount && e.ad.accident === "none") {
    out.push({
      id: "conflict:accident", topic: "history", trust: "feed", weight: "bad", source: `The ad vs ${e.feed.name}`,
      text: `The ad says no accidents, but ${e.feed.name}'s listing data reports ${e.feed.accidentCount} accident${e.feed.accidentCount === 1 ? "" : "s"}. Bad news from a feed counts until a history report shows otherwise.`,
    });
  }
  const trimKey = (t: string | null) => (t ?? "").replace(/\bhybrid\b/gi, "").trim().split(/\s+/)[0]?.toUpperCase() || null;
  if (e.feed?.trim && e.ad.trim && trimKey(e.feed.trim) && trimKey(e.ad.trim) && trimKey(e.feed.trim) !== trimKey(e.ad.trim)) {
    out.push({
      id: "conflict:trim", topic: "car", trust: "ad", weight: "warn", source: `The ad vs ${e.feed.name}`,
      text: `The ad says ${e.ad.trim}; ${e.feed.name} lists it as ${e.feed.trim}. Check the badge, the window sticker or the VIN with a dealer.`,
    });
  }

  if (e.answer) {
    const a = e.answer;
    const asked = e.asking != null ? `Asking ${usd(e.asking)}${e.fee ? ` + ${usd(e.fee)} dealer fee` : ""}. ` : "";
    out.push({
      id: "price", topic: "price", trust: "computed", source: a.sourceName,
      weight: a.labelText === "Too cheap to trust" ? "bad" : a.label === "great" || a.label === "good" ? "good" : a.label === "high" || a.label === "over" ? "warn" : "info",
      text: clip(`${asked}${a.labelText ? `${a.labelText}. ` : ""}Fair range ${usd(a.low)}–${usd(a.high)}, most likely ${usd(a.likely)}, before the fee (${a.basis === "price-check" ? "" : `${a.confidence} confidence, `}from ${a.basisText}).`, 420),
    });
    if (a.open != null && a.walkAway != null) {
      out.push({ id: "price:offer", topic: "price", trust: "computed", weight: "info", source: "VinVerdict's offer", text: `Offer ${usd(a.open)} to start; walk away above ${usd(a.walkAway)} (before the dealer fee).` });
    }
    if (a.disagree) {
      out.push({ id: "price:disagree", topic: "price", trust: "computed", weight: "info", source: a.disagree.name, text: clip(`${a.disagree.name} say${a.disagree.name.endsWith("s") ? "" : "s"} about ${usd(a.disagree.likely)}: ${a.disagree.why}.`, 420) });
    }
  } else if (e.asking != null && e.milesDisputed) {
    // Paused on purpose, not for want of similar cars: the price depends on which mileage is real.
    out.push({ id: "price", topic: "price", trust: "ad", weight: "warn", source: "The ad", text: clip(`Asking ${usd(e.asking)}${e.fee ? ` + ${usd(e.fee)} dealer fee` : ""}. Pricing paused: the mileage is disputed (${e.milesDisputed}), so there's no fair range, offer or walk-away until an odometer photo or a dated record settles it.`, 420) });
  } else if (e.asking != null) {
    out.push({ id: "price", topic: "price", trust: "ad", weight: "warn", source: "The ad", text: `Asking ${usd(e.asking)}${e.fee ? ` + ${usd(e.fee)} dealer fee` : ""}. Not priced yet: no price check or enough similar cars to say whether that's fair.` });
  }

  if (e.miles != null) {
    out.push({ id: "miles", topic: "car", trust: "ad", source: "The ad", weight: "info", text: `${e.miles.toLocaleString("en-US")} miles.` });
    // Miles a year once: the rule finding says it when it fired, else this (VinVerdict's arithmetic, not the ad's words).
    if (e.milesPerYear != null && !e.findings.some((f) => MILES_RATE.has(f.id))) {
      out.push({
        id: "miles:per-year", topic: "car", trust: "computed", source: "VinVerdict, from the ad's miles and model year",
        weight: e.milesPerYear > 20_000 ? "warn" : "info",
        text: `About ${e.milesPerYear.toLocaleString("en-US")} miles a year (the US average is about 13,500).`,
      });
    }
  }
  if (e.breaks) out.push({ id: "breaks", topic: "car", trust: "official", weight: "info", source: "NHTSA owner complaints and the maker's bulletins", href: e.breaks.href, text: e.breaks.text });
  if (e.battery) out.push({ id: "battery", topic: "car", trust: "official", weight: e.battery.over ? "warn" : "info", source: "The maker's published warranty", href: e.battery.href, text: `${e.battery.text}.` });

  if (e.history) {
    const h = e.history;
    if (h.salePeriods > 1 || h.sellers.length > 1) {
      // Stores of one dealer group are one business moving the car between lots, not that many sellers.
      const group = dealerGroups(h.sellers)[0];
      const who = h.sellers.length > 1
        ? `, by ${h.sellers.length} sellers (${h.sellers.slice(0, 4).join(", ")}${h.sellers.length > 4 ? ` and ${h.sellers.length - 4} more` : ""})${group && group.members.length >= 2 ? `; ${group.members.length} of them are likely stores of one dealer group (names starting "${group.word}")` : ""}`
        : "";
      // Twice in a car's life is a resale; more often can mean a problem buyers found.
      const often = h.salePeriods > 2;
      out.push({
        id: "history:relisted", topic: "history", trust: "feed", weight: often ? "warn" : "info", source: "Listing history (MarketCheck)",
        text: clip(`For sale ${h.salePeriods > 1 ? `${h.salePeriods} separate times` : "before"}${who}${h.firstSeen ? `, first seen ${h.firstSeen.slice(0, 10)}` : ""}.${often ? " A car that keeps coming back to market can mean a problem buyers found." : " One earlier sale is normal for a car this age; the history report shows why it changed hands."}`),
      });
    }
    if (h.daysListed != null && h.daysListed >= 45) {
      out.push({ id: "history:days", topic: "history", trust: "feed", weight: "info", source: "Listing history (MarketCheck)", text: `Listed by this seller for ${h.daysListed} days: room to negotiate.` });
    }
  }
  if (e.distance != null) {
    out.push({ id: "distance", topic: "seller", trust: "ad", weight: e.distance > 200 ? "warn" : "info", source: "The ad", text: `${e.distance.toLocaleString("en-US")} miles from you${e.distance > 200 ? ": a long trip to see it, and harder to walk away once you're there" : ""}.` });
  }
  if (e.recalls != null) out.push({ id: "recalls", topic: "car", trust: "official", weight: e.recalls > 0 ? "info" : "good", source: "NHTSA", href: REF.nhtsaRecalls.href, text: `${e.recalls} safety recall${e.recalls === 1 ? "" : "s"} on record for this model (NHTSA); check open ones for this VIN.` });
  for (const o of e.outside.slice(0, 5)) {
    out.push({ id: `outside:${o.key}`, topic: o.confirmed ? "seller" : "outside", trust: o.confirmed ? "web" : "outside", weight: o.weight, source: o.source, href: o.href, text: clip(o.text, 420) });
  }

  // Most decisive first: weight, then the buyer's own rules, then how far it can be trusted.
  const rules = (f: Fact) => (f.topic === "rules" ? 0 : 1);
  return out.sort((x, y) => WEIGHT_RANK[x.weight] - WEIGHT_RANK[y.weight] || rules(x) - rules(y) || TRUST_RANK[x.trust] - TRUST_RANK[y.trust]);
}
