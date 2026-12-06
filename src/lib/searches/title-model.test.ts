import { describe, expect, it } from "vitest";
import { dealerRecord, dealerWarning, featuresOf, titleRiskScore, trainTitleModel, type Labelled } from "./title-model";

const NOW = new Date("2026-12-06T12:00:00Z");
// Synthetic labelled research: cars far under typical without Carfax's clean flag turn up records; the rest mostly don't.
function synth(n: number, seed = 7): Labelled[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const under = rnd() * 0.35 - 0.05;
    const carfax = rnd() < 0.3;
    const p = under > 0.15 && !carfax ? 0.8 : 0.08;
    return { vin: `V${i}`, verdict: rnd() < p ? "problem" : "none", listing: { under, cleanTitle: carfax, year: 2021, source: "dealer", seller: "dealer", daysListed: 40, perYear: 12_000, dealer: `D${i % 9}` } };
  });
}

describe("the title-risk model (learns from the owner's web research)", () => {
  it("stays off until the data can support it", () => {
    expect(trainTitleModel(synth(20), NOW)).toBeNull(); // too few examples
    expect(trainTitleModel(synth(60).map((r) => ({ ...r, verdict: "none" as const })), NOW)).toBeNull(); // nothing to learn
  });

  it("learns that far-under-typical cars without a clean-title record turn up records, and beats guessing", () => {
    const m = trainTitleModel(synth(160), NOW);
    expect(m).not.toBeNull();
    expect(m!.brier).toBeLessThan(m!.baseBrier * 0.9);
    const risky = titleRiskScore(m, { under: 0.25, cleanTitle: false, year: 2021, source: "dealer", seller: "dealer" }, NOW)!;
    const fine = titleRiskScore(m, { under: 0.02, cleanTitle: true, year: 2021, source: "dealer", seller: "dealer" }, NOW)!;
    expect(risky).toBeGreaterThan(0.5);
    expect(fine).toBeLessThan(0.3);
  });

  it("needs the listing's facts", () => {
    expect(featuresOf(null)).toBeNull();
    expect(featuresOf({ year: 2021 })).toBeNull();
    expect(titleRiskScore(null, { under: 0.3, year: 2021 })).toBeNull();
  });

  it("names a dealer with 2 or more researched cars that had records, on its other cars", () => {
    const rows: Labelled[] = [
      { vin: "A", verdict: "problem", listing: { dealer: "All Will Drive Motors LLC", seller: "dealer" } },
      { vin: "B", verdict: "damage", listing: { dealer: "All Will Drive Motors", seller: "dealer" } },
      { vin: "C", verdict: "none", listing: { dealer: "All Will Drive Motors", seller: "dealer" } },
      { vin: "D", verdict: "problem", listing: { dealer: "Good Toyota", seller: "dealer" } },
    ];
    const rec = dealerRecord(rows);
    expect(dealerWarning("ALL WILL DRIVE MOTORS", rec)).toMatch(/^This dealer's researched cars: 2 of 3 had/);
    expect(dealerWarning("Good Toyota", rec)).toBeNull(); // one record isn't a pattern
    expect(dealerWarning(null, rec)).toBeNull();
  });
});
