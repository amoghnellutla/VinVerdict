import { describe, expect, it } from "vitest";
import { generationOf } from "@/lib/cars/generations";
import type { BuyerRules } from "@/lib/rules/rules";
import { genCompare, genPlace, genPriceText, generationPrice, generationPrices, type GenRow } from "./generation-price";
import { searchesFromRules } from "./from-rules";
import type { SavedSearch } from "./match";

let id = 0;
const row = (year: number, price: number, miles: number | null, o: Partial<GenRow> & { clean?: boolean } = {}): GenRow => ({
  url: `https://x.example/${++id}`, vin: null, make: "Toyota", model: "Camry", year, price, miles,
  car: { cleanTitle: o.clean === false ? null : true, accident: null }, ...o,
});

describe("what a car's own generation asks", () => {
  // 2015-2017 cars (XV50) at 60k-100k miles, $11,000-$14,800; newer XV70 cars much dearer.
  const xv50 = Array.from({ length: 24 }, (_, i) => row(2015 + (i % 3), 11_000 + i * 160, 60_000 + i * 1_700));
  const xv70 = Array.from({ length: 10 }, (_, i) => row(2019, 19_000 + i * 200, 50_000));
  const rows = [...xv50, ...xv70, row(2016, 1_000, 80_000), row(2016, 9_000, 80_000, { clean: false }), row(2016, 12_000, 80_000, { car: { cleanTitle: true, accident: "reported" } })];

  it("uses only its generation's clean-title listings at similar miles, bait and accident cars cut", () => {
    const p = generationPrice(rows, { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 })!;
    expect(p.gen.name).toBe("XV50");
    expect(p.n).toBe(24); // the $1,000 bait, the car not saying clean title and the accident car are cut
    expect(p.low).toBeGreaterThanOrEqual(11_000);
    expect(p.high).toBeLessThanOrEqual(15_000);
    expect(p.assumption).toBe(false);
    expect(genPriceText(p)).toMatch(/middle half of \d+ listings saying clean title, 2015–2017 models, 55,000–105,000 miles/);
  });
  it("compares a car with the nearest model years of its generation first (a 2016 asks more than a 2012)", () => {
    const old = Array.from({ length: 12 }, (_, i) => row(2012 + (i % 2), 8_000 + i * 100, 70_000 + i * 2_000));
    const mid = Array.from({ length: 8 }, (_, i) => row(2015 + (i % 3), 13_000 + i * 150, 70_000 + i * 2_000));
    const p = generationPrice([...old, ...mid], { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 })!;
    expect(p.years).toEqual([2015, 2017]);
    expect(p.n).toBe(8);
    expect(p.low).toBeGreaterThanOrEqual(13_000);
    // Too few nearby years: the whole generation, said as such.
    const thin = generationPrice([...old, ...mid.slice(0, 3)], { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 })!;
    expect(thin.years).toBeNull();
    expect(genPriceText(thin)).not.toMatch(/models/);
  });
  it("leaves out a plug-in hybrid: its own car, with its own prices (run of Dec 11, 7:48 PM)", () => {
    const plug = [
      row(2016, 13_000, 80_000, { url: "https://www.craigslist.org/view/d/alexandria-2016-camry-plug-in/abc/" }),
      row(2016, 13_000, 80_000, { car: { cleanTitle: true, accident: null, adText: "2016 Toyota Camry PHEV\n$13,000" } }),
    ];
    expect(generationPrice([...rows, ...plug], { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 })!.n).toBe(24);
  });
  it("gives no number under 5 listings, and calls 5-19 an assumption", () => {
    expect(generationPrice(rows.slice(0, 4), { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 })).toBeNull();
    const few = generationPrice(xv70, { make: "Toyota", model: "Camry", year: 2020, miles: 50_000 })!;
    expect(few.n).toBe(10);
    expect(few.assumption).toBe(true);
    expect(generationPrice(rows, { make: "Toyota", model: "Corolla", year: 2016, miles: 80_000 })).toBeNull();
  });
  it("never compares a car with itself", () => {
    const five = Array.from({ length: 5 }, (_, i) => row(2019, 20_000 + i * 100, 50_000, { vin: i === 0 ? "4T1B21HK0KU000009" : null }));
    expect(generationPrice(five, { make: "Toyota", model: "Camry", year: 2019, miles: 50_000 })?.n).toBe(5);
    expect(generationPrice(five, { make: "Toyota", model: "Camry", year: 2019, miles: 50_000, url: five[1].url })).toBeNull();
    expect(generationPrice(five, { make: "Toyota", model: "Camry", year: 2019, miles: 50_000, vin: "4T1B21HK0KU000009" })).toBeNull();
  });
  it("counts the same car (VIN) on several sites once", () => {
    const same = Array.from({ length: 6 }, (_, i) => row(2019, 20_000 + i, 50_000, { vin: "4T1B21HK0KU000001" }));
    expect(generationPrice(same, { make: "Toyota", model: "Camry", year: 2019, miles: 50_000 })).toBeNull();
  });
  it("places a price against the range, and fills the strip", () => {
    const p = generationPrice(rows, { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 })!;
    expect(genPlace(p.low - 1, p)).toBe("below");
    expect(genPlace(p.mid, p)).toBe("inside");
    expect(genPlace(p.high + 1, p)).toBe("above");
    const strip = generationPrices(rows, [generationOf("Toyota", "Camry", 2016)!, generationOf("Toyota", "Camry", 2026)!]);
    expect(strip[0].price?.n).toBe(24);
    expect(strip[1].price).toBeNull();
  });
});

describe("a car against its generation: the same money on both sides (never one with the fee against one without)", () => {
  // 24 2015-2017 cars, each with a known $800 dealer fee.
  const withFees = Array.from({ length: 24 }, (_, i) => row(2015 + (i % 3), 11_000 + i * 160, 60_000 + i * 1_700, { car: { cleanTitle: true, accident: null, fee: { amount: 800, source: "ad" } } }));
  const at = { make: "Toyota", model: "Camry", year: 2016, miles: 80_000 };

  it("its fee known: its price plus fee against the listings' price plus fee", () => {
    const p = generationPrice(withFees, at)!;
    const car = { price: p.low - 100, fee: { amount: 1_500 } };
    const b = genCompare(p, car);
    expect(b).toMatchObject({ withFee: true, value: p.low + 1_400, low: p.low + 800, mid: p.mid + 800, high: p.high + 800, n: p.n });
    // Asking under the cheapest quarter, but $700 more than the cheapest quarter with the fees: inside, not a bargain.
    expect(genPlace(car.price, p)).toBe("below");
    expect(genPlace(b.value, b)).toBe("inside");
    expect(genPriceText(p, b)).toMatch(/with the dealer fee .*middle half of 24 listings saying clean title with a known fee/);
  });

  it("its fee not known, or too few listings with a known fee: asking against asking", () => {
    const p = generationPrice(withFees, at)!;
    expect(genCompare(p, { price: 12_000, fee: { amount: null } })).toMatchObject({ withFee: false, value: 12_000, low: p.low, mid: p.mid, high: p.high });
    expect(genCompare(p, { price: 12_000 })).toMatchObject({ withFee: false, value: 12_000 });
    // Only 4 listings with a known fee: not enough to measure (the same 5-listing floor as asking prices).
    const mixed = withFees.map((r, i) => (i < 4 ? r : { ...r, car: { ...r.car, fee: { amount: null, source: "unknown" as const } } }));
    const q = generationPrice(mixed, at)!;
    expect(q.withFee).toBeNull();
    expect(genCompare(q, { price: 12_000, fee: { amount: 1_500 } })).toMatchObject({ withFee: false, value: 12_000, low: q.low });
    expect(genPriceText(q, genCompare(q, { price: 12_000 }))).not.toMatch(/fee/);
  });
});

const saved = (o: Partial<SavedSearch>): SavedSearch => ({
  id: 1, name: "s", make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2024, maxPrice: 15_000, maxMiles: null, maxPerYear: 15_000,
  seller: "all", cleanTitle: false, zip: "08540", active: true, lastDealerRun: null, lastCollectorRun: null, ...o,
});
const rules: BuyerRules = {
  maxAsking: 15_000, cleanTitle: true, noAccidents: true, preferColor: null,
  models: [{ make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, prefer: [] }, { make: "Honda", model: "Accord", hybrid: true, minYear: 2014, prefer: [] }],
};
const NOW = new Date("2026-12-10T12:00:00Z");

describe("searches from My rules", () => {
  it("one whole-range search per car; pauses only what it covers whole", () => {
    const plan = searchesFromRules(rules, [
      saved({ id: 1, name: "Camry 2020-2024" }),
      saved({ id: 2, name: "Camry up to $21k", maxPrice: 21_000 }),
      saved({ id: 3, name: "Accord 2019-2023", make: "Honda", model: "Accord", minYear: 2019, maxYear: 2023, zip: null }),
      saved({ id: 4, name: "Corolla", model: "Corolla" }),
    ], NOW);
    expect(plan.create.map((s) => [s.name, s.minYear, s.maxYear, s.maxPrice, s.cleanTitle, s.zip, s.maxPerYear])).toEqual([
      ["Camry Hybrid 2013 and newer, up to $15,000 (My rules)", 2013, 2027, 15_000, true, "08540", 15_000],
      ["Accord Hybrid 2014 and newer, up to $15,000 (My rules)", 2014, 2027, 15_000, true, "08540", 15_000],
    ]);
    expect(plan.pause.map((s) => s.id)).toEqual([1, 3]);
  });
  it("carries the limits of the search it replaces, not of a wider one listed first (test account, Dec 10)", () => {
    const plan = searchesFromRules(rules, [saved({ id: 2, name: "Camry up to $21k, any miles", maxPrice: 21_000, maxPerYear: null }), saved({ id: 1, name: "Camry 2020-2024" })], NOW);
    expect(plan.create[0].maxPerYear).toBe(15_000);
    expect(plan.pause.map((s) => s.id)).toEqual([1]);
  });
  it("splits a car where its price limit changes: one search per band, not per generation (his Dec 10 limits)", () => {
    const mine: BuyerRules = { ...rules, models: [{ ...rules.models[0], limits: [{ from: 2015, to: 2017, max: 15_000 }, { from: 2021, to: null, max: 20_000 }] }] };
    const plan = searchesFromRules(mine, [saved({ id: 1, name: "Camry 2020-2024" }), saved({ id: 5, name: "Camry Hybrid, every year from 2013 (My rules)", minYear: 2013, maxYear: 2027, cleanTitle: true })], NOW);
    expect(plan.create.map((s) => [s.name, s.minYear, s.maxYear, s.maxPrice])).toEqual([
      ["Camry Hybrid 2013–2020, up to $15,000 (My rules)", 2013, 2020, 15_000],
      ["Camry Hybrid 2021 and newer, up to $20,000 (My rules)", 2021, 2027, 20_000],
    ]);
    // Both older searches are covered: every year of theirs at or under the new limit for that year.
    expect(plan.pause.map((s) => s.id)).toEqual([1, 5]);
    const again = searchesFromRules(mine, plan.create.map((c, i) => saved({ ...c, id: 20 + i })), NOW);
    expect([again.create.length, again.pause.length, again.keep.length]).toEqual([0, 0, 2]);
    // A search above the 2013-2020 limit isn't covered: it keeps running.
    expect(searchesFromRules(mine, [saved({ id: 7, minYear: 2016, maxYear: 2018, maxPrice: 18_000 })], NOW).pause).toEqual([]);
  });
  it("does nothing twice", () => {
    const made = searchesFromRules(rules, [], NOW).create.map((s, i) => saved({ ...s, id: 10 + i }));
    const again = searchesFromRules(rules, made, NOW);
    expect(again.create).toEqual([]);
    expect(again.pause).toEqual([]);
    expect(again.keep.length).toBe(2);
  });
});
