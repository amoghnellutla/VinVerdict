import { describe, expect, it } from "vitest";
import type { Analysis } from "@/lib/analyze";
import { decide } from "@/lib/decision";
import { EMPTY_REPORT } from "@/lib/history-report";
import { parseListing } from "@/lib/listing/parse";
import { checkReplies } from "@/lib/seller-replies";
import { answerFor, milesDispute, milesHoldText } from "./full-check";

// Dec 16 review, P0.2 / VV-007 / VV-024: no favorable price badge, offer or walk-away survives a disputed reading of
// the miles; the asking price stays.
const AD = parseListing("2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller in Princeton, NJ. Clean title, no accidents.");
const conflict = checkReplies("The ad says 98,000 miles, but the actual mileage is 198,000 miles.", AD);
const good = { label: "good" as const, low: 14_000, high: 16_000, confidence: "medium" as const, unpriced: null };
const base = { kind: "text" as const, hasVin: false, hasPrice: true, decoded: false, recalls: null, report: EMPTY_REPORT, checklist: {}, listingStatesHistory: false, priced: true, price: good };

describe("a disputed reading of the miles holds the price", () => {
  it("the seller's 198,000 against the ad's 98,000 is a dispute", () => {
    expect(milesDispute(conflict)?.id).toBe("msg-story-miles");
  });
  it("a past service at 60,000 isn't", () => {
    expect(milesDispute(checkReplies("The transmission was replaced at 60,000 miles. The odometer reads 98,000 miles.", AD))).toBeNull();
  });
  it("the decision's price row says on hold, never 'Below the estimated range'", () => {
    const hold = milesHoldText(milesDispute(conflict)!);
    const row = decide({ ...base, hits: conflict, milesHold: hold }).areas.find((r) => r.area === "price")!;
    expect(row.status).toBe("verify");
    expect(row.line).toMatch(/^Price on hold: /);
    expect(row.line).not.toMatch(/Below|estimated/);
    // Without the dispute the same price reads as a good one.
    expect(decide({ ...base, hits: [] }).areas.find((r) => r.area === "price")!.line).toMatch(/^Below the estimated/);
  });
  it("there's no price answer (no label, offer or walk-away) while it's open", () => {
    expect(answerFor({ selling: false, m: {} as Analysis, valuation: null, cohort: null, priced: true, guide: null, hits: conflict })).toBeNull();
  });
});
