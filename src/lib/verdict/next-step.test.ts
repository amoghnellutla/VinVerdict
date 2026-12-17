import { describe, expect, it } from "vitest";
import { changeNote, nextStep, type Snapshot } from "./next-step";

const snap: Snapshot = { level: "investigate", title: "Worth investigating", dispute: null, revised: null, total: null };

describe("what changed since the last message", () => {
  it("a mileage dispute pauses pricing, in the seller's and the ad's words", () => {
    expect(changeNote(snap, { ...snap, level: "verify", title: "Verify before visiting", dispute: "the ad says 98,000 mi; the seller says 198,000 mi" })).toEqual({
      title: "Pricing paused",
      text: "The seller reports 198,000 mi. The ad says 98,000 mi. The fair price and offer are hidden until the real reading is confirmed.",
    });
  });
  it("a removed charge is a separate seller-reported figure; undoing it goes back to the ad's", () => {
    const civic = { ...snap, level: "verify" as const, title: "Verify before visiting", total: 22_284 };
    expect(changeNote(civic, { ...civic, revised: 20_789 })?.text).toBe("$20,789 before tax and registration if the seller confirms the removal in writing. The ad's $22,284 stays until then.");
    expect(changeNote({ ...civic, revised: 20_789 }, civic)?.title).toBe("Back to the ad's price");
  });
  it("a simple correction gets no note; a new level does", () => {
    expect(changeNote(snap, { ...snap })).toBeNull();
    expect(changeNote(snap, { ...snap, level: "stop", title: "Stop before proceeding" })).toEqual({ title: "Stop before proceeding", text: "Was: Worth investigating." });
  });
});

const base = { level: "verify" as const, hitIds: [] as string[], priceUnclear: false, priceMissing: false, dealer: false, sellerStop: false, historyRead: false };

describe("the first screen's one primary action", () => {
  it("a payment demand comes before negotiation, a VIN mismatch, miles and costs", () => {
    expect(nextStep({ ...base, level: "stop", hitIds: ["msg-story-miles", "msg-pay-app-upfront", "vin-mismatch"], priceUnclear: true }).label).toBe("Don't pay: see a safe reply");
    expect(nextStep({ ...base, hitIds: ["msg-inspection-after-payment"] }).label).toBe("Don't pay: see a safe reply");
  });
  it("then a VIN mismatch, then disputed miles, then an itemized quote", () => {
    expect(nextStep({ ...base, hitIds: ["proof-vin-mismatch", "msg-story-miles"] }).to).toBe("row-vehicle");
    expect(nextStep({ ...base, hitIds: ["msg-story-miles"], priceUnclear: true }).label).toBe("Request an odometer photo");
    expect(nextStep({ ...base, priceUnclear: true, dealer: true })).toMatchObject({ label: "Request an itemized quote", to: "ask-seller" });
  });
  it("with nothing in the way: the history report, then the inspection", () => {
    expect(nextStep({ ...base, level: "investigate" }).label).toBe("Get the history report");
    expect(nextStep({ ...base, level: "investigate", historyRead: true }).label).toBe("Plan the inspection");
    expect(nextStep({ ...base, level: "thin", dealer: true }).label).toBe("Ask the dealer for the VIN and price");
    expect(nextStep({ ...base, level: "stop", sellerStop: true }).label).toBe("What to tell the seller");
  });
});
