import { describe, expect, it } from "vitest";
import { carName } from "@/lib/deal/market";
import { modelUsable, predictPrice, trainPriceModel, trimKey, type Obs } from "./price-model";

const NOW = new Date("2026-12-06T12:00:00Z");

// A market where price falls 6% a year of age and 4% per 10,000 miles, XLE costs 12% more, private sellers 10% less.
function market(n: number, noise = 0.03): Obs[] {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const year = 2020 + (i % 5);
    const miles = 15_000 + Math.round(rnd() * 120_000);
    const trim = i % 3 === 0 ? "XLE" : "LE";
    const seller = i % 7 === 0 ? ("private" as const) : ("dealer" as const);
    const age = (NOW.getTime() - Date.UTC(year, 0, 1)) / (365.25 * 86_400_000);
    const price = 30_000 * Math.pow(0.94, age) * Math.pow(0.96, miles / 10_000) * (trim === "XLE" ? 1.12 : 1) * (seller === "private" ? 0.9 : 1) * (1 + (rnd() - 0.5) * 2 * noise);
    return { price: Math.round(price), year, miles, trim: `Hybrid ${trim}`, state: ["NJ", "TX", "CA", "OH"][i % 4], seller };
  });
}

describe("the price model", () => {
  it("learns age, miles, trim and seller from the listings, and says its tested error", () => {
    const m = trainPriceModel(market(200), NOW)!;
    expect(m.n).toBe(200);
    expect(m.trims).toEqual(["XLE"]);
    expect(m.errorPct).toBeLessThan(5);
    expect(modelUsable(m)).toBe(true);
    const le = predictPrice(m, { year: 2022, miles: 50_000, trim: "LE", state: "NJ", seller: "dealer" }, NOW)!;
    const xle = predictPrice(m, { year: 2022, miles: 50_000, trim: "XLE", state: "NJ", seller: "dealer" }, NOW)!;
    const more = predictPrice(m, { year: 2022, miles: 60_000, trim: "LE", state: "NJ", seller: "dealer" }, NOW)!;
    expect(xle / le).toBeGreaterThan(1.08);
    expect(xle / le).toBeLessThan(1.16);
    expect(more / le).toBeGreaterThan(0.94);
    expect(more / le).toBeLessThan(0.98);
  });
  it("won't judge from too little, or from a model that can't predict well", () => {
    expect(trainPriceModel(market(30), NOW)).toBeNull();
    expect(modelUsable(trainPriceModel(market(200, 0.6), NOW))).toBe(false);
  });
  it("reads trims and names cars without saying Hybrid twice", () => {
    expect(trimKey("Hybrid XLE")).toBe("XLE");
    expect(trimKey("se nightshade")).toBe("SE");
    expect(carName({ year: 2021, make: "Honda", model: "Accord Hybrid", trim: "Hybrid EX-L", hybrid: true })).toBe("2021 Honda Accord Hybrid EX-L");
    expect(carName({ year: 2021, make: "Toyota", model: "Camry", trim: "LE", hybrid: true })).toBe("2021 Toyota Camry Hybrid LE");
    expect(carName({ year: 2021, make: "Toyota", model: "Camry", trim: "Hybrid LE", hybrid: true }, { make: false })).toBe("2021 Camry Hybrid LE");
  });
});
