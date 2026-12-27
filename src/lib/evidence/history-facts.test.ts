/** What a pasted Carfax states, in the wording and layout of the real ones (a made-up car, VIN and places). */
import { describe, expect, it } from "vitest";
import { carfaxText } from "./fixtures/carfax-owner-rate";
import { cleanHistoryFacts, readHistoryFacts } from "./history-facts";

describe("a full Carfax report", () => {
  it("gives its own date, title, use, owner's miles a year, first title and last reading", () => {
    expect(readHistoryFacts(carfaxText())).toEqual({
      accidents: 0, structuralNone: true, owners: 1, title: "clean", use: ["personal"], provider: "Carfax", asOf: "2026-12-26",
      milesPerYear: 15_999, firstTitled: { date: "2014-02-12", miles: 6_472 }, lastReading: { date: "2026-12-17", miles: 204_118 },
    });
  });

  it("the list of brands it checks for is never a brand; its answer is", () => {
    expect(readHistoryFacts(carfaxText({ damageBrands: "Problem Reported" })).title).toBe("branded");
    // One owner clear, another not.
    expect(readHistoryFacts(carfaxText({ damageBrands: "Guaranteed\nNo Problem\nProblem Reported" })).title).toBe("branded");
    // The list with no answer says nothing.
    expect(readHistoryFacts("CARFAX\nDamage Brands\nSalvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon").title).toBeUndefined();
  });

  it("an odometer brand and a total loss are bad news of their own, and their denials are not", () => {
    expect(readHistoryFacts(carfaxText())).not.toHaveProperty("odometerProblem");
    expect(readHistoryFacts(carfaxText({ odometerBrands: "Problem Reported" }))).toMatchObject({ odometerProblem: true, title: "clean" });
    expect(readHistoryFacts(carfaxText({ totalLoss: "Total loss reported to CARFAX." })).totalLoss).toBe(true);
    expect(readHistoryFacts("Odometer Check. No indication of an odometer rollback reported. CARFAX")).not.toHaveProperty("odometerProblem");
  });

  it("several owners' rates: the highest; a high one is miles, never a use label", () => {
    const f = readHistoryFacts("CARFAX Vehicle History Report\nEstimated miles driven per year 9,100/yr 31,400/yr");
    expect(f.milesPerYear).toBe(31_400);
    expect(f.use).toBeUndefined();
  });

  it("a dealer's 'for your personal vehicle' or 'commercial vehicle financing' is no use label", () => {
    expect(readHistoryFacts("1 owner. Trade in your personal vehicle. Commercial vehicle financing available").use).toBeUndefined();
  });

  it("a date that is no day is no date", () => {
    expect(readHistoryFacts("No accidents reported. CARFAX, available as of 13/40/26").asOf).toBeNull();
  });

  it("kept facts read back the same, and nothing else gets in", () => {
    const f = readHistoryFacts(carfaxText({ totalLoss: "Total loss reported to CARFAX.", odometerBrands: "Problem Reported" }));
    expect(cleanHistoryFacts(JSON.parse(JSON.stringify(f)))).toEqual(f);
    expect(cleanHistoryFacts({ accidents: 0, milesPerYear: "15,999", firstTitled: { date: "2014" }, lastReading: { miles: -4, date: "2026-12-17" }, totalLoss: "yes" })).toEqual({ accidents: 0 });
  });
});
