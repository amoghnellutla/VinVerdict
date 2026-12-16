// Shared test fixture (offline tests and the live AI check).
import { DEFAULT_RULES, fitCheck, fitFacts } from "@/lib/rules/rules";
import type { PriceAnswer } from "@/lib/value/answer";
import { buildEvidence, type EvidenceInput } from "./evidence";

// The 2015 Camry Hybrid XLE Amogh checked (Raleigh Imports, $7,995 + $699, 175,865 miles, 320 miles away). What the
// page knew: Auto.dev reports 1 accident while the ad says none; the price was cut; it was for sale twice before; the
// battery warranty is over; the price is fair for its miles.
export const answer: PriceAnswer = {
  basis: "price-check", sourceName: "VIN price check", basisText: "the VIN price check (similar cars: medium confidence, 2 sources agree within 12%)", confidence: "medium",
  low: 7_200, likely: 8_400, high: 9_800, pctUnder: 0.048, label: "fair", labelText: "Fair price", open: 7_700, walkAway: 7_995, openWhy: null, leverage: 4_600,
  disagree: { name: "Similar cars for sale", likely: 10_900, pct: 0.298, why: "the middle asking price of 58 similar cars for sale in the US. These are asking prices not adjusted to this car's miles; the price check reads this VIN at its miles against cars that sold, so it's the one used" },
};
export const fitCarInput: Parameters<typeof fitFacts>[0] = {
  year: 2015, make: "TOYOTA", model: "Camry Hybrid", hybrid: true, price: 7_995, color: "silver", adTitle: "unknown", adAccident: "none",
  report: { damage: "unknown", title: "unknown" }, sellerSaysAccident: null, feed: { name: "Auto.dev", accidentCount: 1 },
};
export const fitCar = fitFacts(fitCarInput);
export const input: EvidenceInput = {
  findings: [
    { id: "live-accident", title: "History shows 1 accident", reason: "Auto.dev's listing data reports 1 accident for this VIN.", severity: "verify", evidence: "feed" },
    { id: "history-price-cut", title: "Price already cut from $8,995 to $7,995", reason: "The seller has dropped the price once.", severity: "note", evidence: "feed" },
  ],
  asking: 7_995, fee: 699, miles: 175_865, milesPerYear: 14_700, answer, fit: fitCheck(DEFAULT_RULES, fitCar),
  battery: { text: "Hybrid battery warranty: over (Toyota: 8 years/100,000 miles from first use). A replacement would be yours to pay: have the battery's health checked", over: true, href: "https://www.toyota.com/warranty" },
  history: { sellers: ["Raleigh Imports", "CarMax Raleigh"], salePeriods: 3, daysListed: 51, firstSeen: "2025-03-02T00:00:00Z" },
  feed: { name: "Auto.dev", accidentCount: 1, trim: "LE" }, ad: { accident: "none", trim: "XLE" },
  distance: 320, recalls: 2, outside: [{
    key: "dealer-complaint-1", confirmed: false, weight: "info", href: "https://reviews.example.test/raleigh-imports", source: "Found online: reviews.example.test",
    text: 'A buyer says the dealer would not show the history report before the sale ("They refused to give me the Carfax until I signed")',
  }],
};
export const camryFacts = buildEvidence(input);
