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

describe("training money matches judging money", () => {
  it("trains on the asking price plus a known dealer fee", async () => {
    const { observation } = await import("./price-model");
    const car = { year: 2022, miles: 30_000, trim: "LE", state: "TX", seller: "dealer" as const };
    expect(observation(20_000, { ...car, fee: { amount: 599, source: "ad" } as never }).price).toBe(20_599);
    expect(observation(20_000, { ...car, fee: undefined }).price).toBe(20_000);
    expect(observation(20_000, { ...car, fee: { amount: null, source: "unknown" } as never }).price).toBe(20_000);
  });
});

describe("one car against the model: the same money on both sides (never one with the fee against one without)", () => {
  // Every listing has a known $2,000 dealer fee, so the model's typical with the fee is about $2,000 above asking.
  const rows = market(200).map((o) => ({ price: o.price, car: { ...o, fee: { amount: 2_000, source: "ad" as const } } }));
  const car = { year: 2022, miles: 50_000, trim: "LE", state: "NJ", seller: "dealer" as const };

  it("its fee known: its price plus fee against typical price plus fee", async () => {
    const { judgeOneCar } = await import("./price-model");
    const asking = predictPrice(trainPriceModel(market(200), NOW)!, car, NOW)!;
    const v = judgeOneCar(rows, car, { price: asking, fee: 2_000 }, NOW)!;
    expect(v.withFee).toBe(true);
    expect(Math.abs(v.typical! - (asking + 2_000))).toBeLessThan(asking * 0.02);
    expect(v.verdict).toBe("about");
  });

  it("its fee not known: its asking price against typical asking prices, so a typical car isn't called under typical", async () => {
    const { judgeOneCar } = await import("./price-model");
    const asking = predictPrice(trainPriceModel(market(200), NOW)!, car, NOW)!;
    const v = judgeOneCar(rows, car, { price: asking, fee: null }, NOW)!;
    expect(v.withFee).toBe(false);
    expect(Math.abs(v.typical! - asking)).toBeLessThan(asking * 0.02);
    expect(v.verdict).toBe("about");
    // The old, mixed comparison: its bare price against the fee-inclusive typical read about 8% under.
    const { judgeByModel, observation } = await import("./price-model");
    const mixed = judgeByModel(trainPriceModel(rows.map((x) => observation(x.price, x.car)), NOW), car, asking, NOW)!;
    expect(mixed.verdict).toBe("under");
    expect(judgeOneCar(rows, car, { price: Math.round(asking * 0.8), fee: null }, NOW)).toMatchObject({ verdict: "under", withFee: false });
  });

  it("Auto search gets both models from the same listings: one with their known fees, one of asking prices", async () => {
    const { trainPriceModels } = await import("./price-model");
    const asking = predictPrice(trainPriceModel(market(200), NOW)!, car, NOW)!;
    const { model, askModel } = trainPriceModels(rows, NOW);
    expect(Math.abs(predictPrice(model!, car, NOW)! - (asking + 2_000))).toBeLessThan(asking * 0.02);
    expect(Math.abs(predictPrice(askModel!, car, NOW)! - asking)).toBeLessThan(asking * 0.02);
  });
});

describe("bait in the training data", () => {
  it("isn't learned as the market: half-price ads don't drag typical prices down", () => {
    const clean = market(200);
    // 15% of ads are down payments or bait at 45-60% of a real price (Facebook's "$9,000 2023 Camry").
    const baited = clean.map((o, i) => (i % 7 === 3 ? { ...o, price: Math.round(o.price * (0.45 + (i % 4) * 0.05)) } : o));
    const truth = trainPriceModel(clean, NOW)!;
    const m = trainPriceModel(baited, NOW)!;
    const car = { year: 2022, miles: 50_000, trim: "LE", state: "NJ", seller: "dealer" as const };
    const ratio = predictPrice(m, car, NOW)! / predictPrice(truth, car, NOW)!;
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
    // Its error is judged on the listings it kept as real.
    expect(m.errorPct).toBeLessThan(5);
  });
});

describe("judging one car by the model (any car checked, not only Auto search)", () => {
  it("says under or over only beyond the model's tested error", async () => {
    const { judgeByModel, baseModel } = await import("./price-model");
    const m = trainPriceModel(market(200), NOW)!;
    const car = { year: 2022, miles: 50_000, trim: "LE", state: "NJ", seller: "dealer" as const };
    const typical = predictPrice(m, car, NOW)!;
    expect(judgeByModel(m, car, typical, NOW)!.verdict).toBe("about");
    expect(judgeByModel(m, car, Math.round(typical * 0.8), NOW)).toMatchObject({ verdict: "under", gapPct: 20 });
    expect(judgeByModel(m, car, Math.round(typical * 1.25), NOW)!.verdict).toBe("over");
    expect(judgeByModel(null, car, 20_000, NOW)).toBeNull();
    expect(judgeByModel(trainPriceModel(market(200, 0.6), NOW), car, 20_000, NOW)).toBeNull(); // too rough to judge by
    expect(judgeByModel(m, { ...car, miles: null }, 20_000, NOW)).toBeNull();
    expect(baseModel("Camry Hybrid")).toBe("Camry");
    expect(baseModel("accord hybrid sport")).toBe("accord sport");
  });
});

describe("what the price model learned from", () => {
  it("won't price a car past the miles or outside the years it saw", async () => {
    const { judgeByModel, outsideModel } = await import("./price-model");
    const m = trainPriceModel(market(200), NOW)!;
    // The market has 2020–2024 cars with 15,000 to 135,000 miles.
    expect(m.coverage.years["2022"]).toBe(40);
    expect(m.coverage.miles[1]).toBeLessThanOrEqual(135_000);
    const car = { year: 2022, miles: 50_000, trim: "LE", state: "NJ", seller: "dealer" as const };
    expect(outsideModel(m, car)).toBeNull();
    expect(outsideModel(m, { ...car, miles: 175_865 })).toMatch(/175,865 miles is past what it learned from/);
    expect(outsideModel(m, { ...car, year: 2015 })).toMatch(/no 2015 listings/);
    // The edge year counts its neighbour.
    expect(outsideModel(m, { ...car, year: 2019 })).toBeNull();
    expect(judgeByModel(m, { ...car, miles: 175_865 }, 9_000, NOW)).toMatchObject({ verdict: "outside", typical: null });
  });
});
