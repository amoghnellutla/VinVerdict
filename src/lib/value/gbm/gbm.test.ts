import { describe, expect, it } from "vitest";
import parity from "./fixtures/parity.json";
import { encode, FEATURES, modelTrim } from "./features";
import { asIfMiles, baseLog, outsideGbm, predictLog, priceCar, readModel, shapLog, type GbmModel } from "./model";
import { trainRows, type MarketIn } from "./train-rows";

// The fixture is written by `python tools/train_price.py --fixture`: a LightGBM model on synthetic cars (missing values
// included) and LightGBM's own raw predictions and pred_contrib (TreeSHAP) for 30 of them.
const model = readModel(parity.model)!;
const cases = parity.cases.map((c) => ({ x: c.x.map((v) => (v == null ? NaN : v)), raw: c.raw, contrib: c.contrib }));

describe("the price model runs exactly as LightGBM does", () => {
  it("reads the trainer's model", () => {
    expect(model).not.toBeNull();
    expect(model.trees.length).toBeGreaterThan(10);
  });
  it("gives LightGBM's predictions, missing values included", () => {
    for (const c of cases) expect(predictLog(model, c.x)).toBeCloseTo(c.raw, 9);
    expect(cases.some((c) => c.x.some(Number.isNaN))).toBe(true);
  });
  it("takes each price apart with TreeSHAP: LightGBM's pred_contrib, adding up to the prediction", () => {
    for (const c of cases) {
      const phi = shapLog(model, c.x);
      phi.forEach((v, i) => expect(v).toBeCloseTo(c.contrib[i], 7));
      expect(baseLog(model)).toBeCloseTo(c.contrib[c.contrib.length - 1], 7);
      expect(baseLog(model) + phi.reduce((a, b) => a + b, 0)).toBeCloseTo(c.raw, 7);
    }
  });
});

describe("a model the site can't trust is never used", () => {
  const good = parity.model as unknown as GbmModel;
  const tree0 = good.trees[0];
  const bad = (change: (m: GbmModel) => void) => {
    const m = structuredClone(good);
    change(m);
    return readModel(m);
  };
  it("refuses other features, a loop, a child out of range, a bad number, a silly range", () => {
    expect(bad((m) => (m.features = [...m.features].reverse()))).toBeNull();
    expect(bad((m) => (m.featuresVersion = 99))).toBeNull();
    expect(bad((m) => (m.trees[0].l[0] = 0))).toBeNull();
    expect(bad((m) => (m.trees[0].r[0] = tree0.f.length + 5))).toBeNull();
    expect(bad((m) => (m.trees[0].f[0] = 99))).toBeNull();
    expect(bad((m) => (m.trees[0].v[0] = Number.NaN))).toBeNull();
    expect(bad((m) => (m.q90 = 5))).toBeNull();
    expect(bad((m) => ((m.metrics as { hit: unknown }).hit = "0.9"))).toBeNull();
    expect(readModel(null)).toBeNull();
  });
});

describe("features", () => {
  it("encodes a car the same way every time, unknowns as NaN", () => {
    const x = encode({ make: "Toyota", model: "Camry", year: 2016, miles: 98_000, trim: "Hybrid XLE", seller: "private", state: "nc" });
    expect(x).toHaveLength(FEATURES.length);
    expect(x.slice(0, 3)).toEqual([2016, 98, 0]);
    expect(x[FEATURES.indexOf("trim_xle")]).toBe(1);
    expect(x[FEATURES.indexOf("trim_le")]).toBe(0);
    expect(x[FEATURES.indexOf("dealer")]).toBe(0);
    expect(x[FEATURES.indexOf("region_ne")]).toBe(0);
    const unknown = encode({ make: "Honda", model: "Accord", year: 2019, miles: null, trim: null, seller: null, state: null });
    expect(unknown[2]).toBe(1);
    expect(Number.isNaN(unknown[1]) && Number.isNaN(unknown[FEATURES.indexOf("trim_ex")]) && Number.isNaN(unknown[FEATURES.indexOf("dealer")])).toBe(true);
  });
  it("reads the trim from the ad when the feed has none", () => {
    expect(modelTrim({ trim: null, adText: "2017 Honda Accord Hybrid EX-L\n$14,500" })).toBe("EX-L");
    expect(modelTrim({ trim: "Limited", adText: undefined })).toBeNull();
  });
});

describe("training rows", () => {
  const row = (i: number, o: Partial<MarketIn> = {}): MarketIn => ({
    id: i, url: `https://x.example.com/${i}`, vin: null, make: "Toyota", model: "Camry", year: 2016, price: 12_000 + i * 50, miles: 80_000 + i * 1_000,
    first_seen: "2026-12-01T00:00:00Z", last_seen: `2026-12-0${1 + (i % 9)}T00:00:00Z`, car: { cleanTitle: true, trim: "XLE", seller: "dealer", state: "TX", hybrid: true }, ...o,
  });
  it("keeps clean-labelled cars once each, drops bait, plug-ins and branded ones", () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => row(i)),
      row(20, { vin: "4T1BD1FK4GU191111" }),
      row(21, { vin: "4T1BD1FK4GU191111", url: "https://y.example.com/21" }), // the same car on another site
      row(22, { price: 3_000 }), // bait: under half the middle price
      row(23, { car: { cleanTitle: null, trim: "XLE" } }), // no clean title stated: not a training row
      row(24, { car: { cleanTitle: true, adText: "2016 Camry Hybrid, rebuilt title" } }),
      row(25, { make: "Honda", model: "Accord", year: 2017, car: { cleanTitle: true, adText: "2017 Accord Plug-in Hybrid" } }),
    ];
    const t = trainRows(rows);
    expect(t.features).toEqual([...FEATURES]);
    expect(t.rows.map((r) => r.id).filter((id) => id.includes("4T1BD1FK4GU191111"))).toHaveLength(1);
    expect(t.rows).toHaveLength(11);
    expect(t.rows.every((r) => r.fam === "camry" && r.gen === "Toyota Camry XV50")).toBe(true);
    // JSON has no NaN: every feature is a number or null, so the trainer reads exactly what the site encodes.
    expect(t.rows.every((r) => r.x.every((v) => v === null || Number.isFinite(v)))).toBe(true);
    expect(JSON.parse(JSON.stringify(t)).rows[0].x).toEqual(t.rows[0].x);
  });
});

describe("the price answer", () => {
  // A real-shaped model from the fixture: features are the site's own, so it prices a car like the site would.
  const m: GbmModel = { ...model, coverage: { years: { "camry:2015": 20, "camry:2016": 20, "camry:2017": 20 }, miles: [10_000, 200_000] } };
  const car = { make: "Toyota", model: "Camry", year: 2016, miles: 98_000, trim: "XLE", seller: "dealer" as const, state: "TX" };
  it("prices a car, gives the range and parts that add up", () => {
    const a = priceCar(m, car, 12_000)!;
    expect(a.low).toBeLessThanOrEqual(a.price);
    expect(a.high).toBeGreaterThanOrEqual(a.price);
    const sum = a.parts.reduce((s, p) => s + p.usd, 0);
    // Parts under $50 are left out, and everything is rounded: within a few hundred of price − base.
    expect(Math.abs(sum - (a.price - a.base))).toBeLessThan(400);
    expect(a.parts.find((p) => p.group === "Miles")?.words).toBe("98,000 miles");
  });
  it("prices nothing outside what it learned from", () => {
    expect(outsideGbm(m, { ...car, year: 2021 })).toMatch(/only 0 listings/);
    expect(outsideGbm(m, { ...car, miles: 260_000 })).toMatch(/past what it learned from/);
    expect(outsideGbm(m, { ...car, miles: null })).toMatch(/isn't known/);
    expect(priceCar(m, { ...car, miles: null })).toBeNull();
  });
  it("finds the miles a car would have at its asking price (more miles, lower price)", () => {
    const at = (miles: number) => Math.exp(predictLog(m, encode({ ...car, miles })));
    const asking = Math.round(at(150_000));
    const miles = asIfMiles(m, car, asking)!;
    expect(Math.abs(miles - 150_000)).toBeLessThanOrEqual(15_000);
    expect(asIfMiles(m, car, 1_000_000)).toBeNull();
  });
});
