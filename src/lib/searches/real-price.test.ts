import { describe, expect, it } from "vitest";
import { notPriceText, otherAmount, priceReader, realPrices, type Asked } from "./real-price";

const NOW = new Date("2027-01-02T12:00:00Z");
const car = (price: number, year: number, miles: number | null = (2027 - year) * 12_000, model = "Corolla", hybrid: boolean | null = false): Asked => ({ price, car: { make: "Toyota", model, year, miles, hybrid } });
/** Real 2020 to 2024 Corollas. */
const real = [14_900, 15_400, 15_995, 16_500, 17_200, 17_900, 18_400, 19_300].map((p, k) => car(p, 2020 + (k % 5)));
const not = (rows: Asked[], x: Asked) => priceReader([...rows, x], NOW)(x);

describe("a number that can't be the car's price", () => {
  it("the two cars of 2 January 2027: $895 for a 2022 Corolla, $999 for a 2021 Accord", () => {
    expect(not(real, car(895, 2022, 78_914))).toMatchObject({ asked: 895, high: false });
    expect(not([], { price: 999, car: { make: "Honda", model: "Accord", year: 2021, miles: 70_000 } })).toMatchObject({ asked: 999, about: null });
  });

  it("holds when most of the listings are down payments too, whatever their amounts", () => {
    const stubs = [500, 895, 995, 999, 1_000, 1_500, 1_999, 2_000, 2_500, 2_995, 3_000, 3_500, 3_995, 289, 349, 1, 1_234, 4_000].map((p, k) => car(p, 2020 + (k % 5)));
    const read = priceReader([...real, ...stubs], NOW);
    expect(stubs.filter((x) => !read(x))).toEqual([]);
    expect(real.filter((x) => read(x))).toEqual([]);
    expect(realPrices([...real, ...stubs], NOW)).toEqual(real);
  });

  it("a price that's only a mistake the other way is out too", () => {
    expect(not(real, car(169_950, 2022))).toMatchObject({ high: true });
  });

  it("never turns away a real bargain, an old car or a worn one", () => {
    // The 2013 Accord EX-L with 90,000 miles his friend bought for $7,000, about 36% under the nearest.
    const accords = [9_800, 10_400, 10_995, 11_300, 11_900, 12_500].map((p) => ({ price: p, car: { make: "Honda", model: "Accord", year: 2013, miles: 95_000 } }));
    expect(not(accords, { price: 7_000, car: { make: "Honda", model: "Accord", year: 2013, miles: 90_000 } })).toBeNull();
    for (const x of [car(9_500, 2022, 78_000), car(2_900, 2010, 190_000), car(3_800, 2014, 240_000), car(4_500, 2016, 210_000), car(6_500, 2018, 180_000), car(8_500, 2020, 150_000)]) expect(not(real, x), JSON.stringify(x)).toBeNull();
  });

  it("new, cheap and dear cars in one model don't rule each other out", () => {
    const wide = [2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024, 2026].flatMap((y) => [0.9, 1.1, 1.4].map((f) => car(Math.round(22_000 * 0.89 ** (2027 - y) * f), y)));
    expect(realPrices(wide, NOW)).toHaveLength(wide.length);
  });

  it("says nothing about a car whose year isn't known", () => {
    expect(not(real, { price: 895, car: { make: "Toyota", model: "Corolla", year: null, miles: null } })).toBeNull();
  });

  it("offers the amount the ad itself names, never as the price", () => {
    const n = not(real, car(895, 2022, 78_914))!;
    expect(otherAmount(n, "$895 DOWN! Was $45,000. Cash price $15,995 or $299 a month")).toBe(15_995);
    expect(otherAmount(n, "$895 Down We Finance !")).toBeNull();
    expect(notPriceText(n, "Cash price $15,995")).toMatch(/^Price not stated: the ad shows \$895, which can't be what this car costs .*also mentions \$15,995\. Ask for the full cash price$/);
  });
});
