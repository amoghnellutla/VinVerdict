import { describe, expect, it } from "vitest";
import { pricedLikeBranded, shareUnder, TITLE_RISK_SHARE } from "./title-risk";

describe("priced like a rebuilt or salvage car (any car, any make)", () => {
  it("measures how far under a typical price a cost is", () => {
    expect(shareUnder(8_500, 10_000)).toBeCloseTo(0.15);
    expect(shareUnder(12_000, 10_000)).toBe(0); // over typical
    expect(shareUnder(9_000, null)).toBe(0); // nothing to compare with
    expect(shareUnder(9_000, 0)).toBe(0);
  });

  it("flags 15% or more under typical only when no clean title is on record", () => {
    expect(TITLE_RISK_SHARE).toBe(0.15);
    for (const typical of [6_000, 15_000, 32_000, 55_000]) {
      expect(pricedLikeBranded(typical * 0.84, typical, false)).toBe(true);
      expect(pricedLikeBranded(typical * 0.84, typical, true)).toBe(false); // a clean title on record: judged on price
      expect(pricedLikeBranded(typical * 0.9, typical, false)).toBe(false); // an ordinary good price
    }
    expect(pricedLikeBranded(5_000, null, false)).toBe(false);
  });
});
