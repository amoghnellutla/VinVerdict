import { describe, expect, it } from "vitest";
import { pricedLikeBranded, salvageSellerOf, shareUnder, TITLE_RISK_SHARE } from "./title-risk";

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

describe("salvage sellers", () => {
  it("names a seller whose website name says salvage or wrecked cars, and nothing else", () => {
    expect(salvageSellerOf("https://asalvagecar.com/vdp/1/x")).toBe("asalvagecar.com");
    expect(salvageSellerOf("https://www.salvagereseller.com/cars/1")).toBe("salvagereseller.com");
    expect(salvageSellerOf("https://wreckedexotics.example.com/a")).toBe("wreckedexotics.example.com");
    expect(salvageSellerOf("https://www.cars.com/vehicledetail/1/")).toBeNull();
    expect(salvageSellerOf("https://www.craigslist.org/view/d/salvage-title-camry/1")).toBeNull();
    expect(salvageSellerOf("not a url")).toBeNull();
    expect(salvageSellerOf(null)).toBeNull();
  });
});
