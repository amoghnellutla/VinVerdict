import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { cleanLabel, TRAINS_VALUE } from "./labels";
import { marketFamily, marketRow } from "./rows";
import { cardToCar } from "@/lib/deal/collect";

const car = (o: Partial<MarketCar> = {}): MarketCar =>
  ({ id: "x", source: "collect", vin: null, year: 2016, make: "Toyota", model: "Camry", trim: "SE", hybrid: true, price: 13_900, miles: 98_000, feesIncluded: null, color: null, dealer: null, city: "Edison", state: "NJ", lat: null, lng: null, url: "https://www.example.com/car/1", carfaxUrl: null, cleanTitle: null, accident: null, daysListed: null, seller: "dealer", ...o }) as MarketCar;

describe("the market table keeps Camry Hybrids 2013+ and Accord Hybrids 2014+, at any price", () => {
  it("knows its families", () => {
    expect(marketFamily(car())?.key).toBe("camry-hybrid");
    expect(marketFamily(car({ make: "Honda", model: "Accord Hybrid", year: 2014 }))?.key).toBe("accord-hybrid");
    expect(marketFamily(car({ year: 2012 }))).toBeNull(); // before 2013
    expect(marketFamily(car({ make: "Honda", model: "Accord", year: 2013 }))).toBeNull(); // Honda made no 2013 Accord Hybrid
    expect(marketFamily(car({ hybrid: false }))).toBeNull();
    expect(marketFamily(car({ hybrid: null }))).toBeNull(); // not known to be a hybrid: not kept
    expect(marketFamily(car({ model: "Corolla" }))).toBeNull();
  });
  it("keeps any price, a real VIN only, and a short page text", () => {
    const row = marketRow(car({ price: 24_500, vin: "4T1BD1FK5GU123456", adText: "x".repeat(9_000) }), "autotrader.com")!;
    expect(row).toMatchObject({ make: "Toyota", model: "Camry", year: 2016, price: 24_500, vin: "4T1BD1FK5GU123456" });
    expect(row.car.adText).toHaveLength(4_000);
    expect(marketRow(car({ vin: "NOTAVIN" }), "x")!.vin).toBeNull();
    expect(marketRow(car({ url: "javascript:alert(1)" }), "x")).toBeNull();
    expect(marketRow(car({ price: 100 }), "x")).toBeNull();
  });
});

describe("clean-title labels (only verified and clean teach the value models)", () => {
  it("labels from the record, the listing's words, research and the owner's checks", () => {
    expect(cleanLabel({ car: car({ cleanTitle: true }) })).toBe("clean");
    expect(cleanLabel({ car: car({ adText: "2016 Camry Hybrid SE. Clean title, no accidents, one owner." }) })).toBe("clean");
    expect(cleanLabel({ car: car() })).toBe("unknown");
    expect(cleanLabel({ car: car({ cleanTitle: true }), history: "clean" })).toBe("verified");
    expect(cleanLabel({ car: car(), history: "clean" })).toBe("verified");
  });
  it("anything branded or damaged never counts as clean, even with a clean-title flag", () => {
    const clean = car({ cleanTitle: true });
    expect(cleanLabel({ car: clean, research: "problem" })).toBe("branded");
    expect(cleanLabel({ car: clean, research: "damage" })).toBe("branded");
    expect(cleanLabel({ car: clean, history: "problem" })).toBe("branded");
    expect(cleanLabel({ car: clean, nicb: "record" })).toBe("branded");
    expect(cleanLabel({ car: clean, pageWords: "check" })).toBe("branded");
    expect(cleanLabel({ car: car({ cleanTitle: true, accident: "reported" }) })).toBe("branded");
    expect(cleanLabel({ car: car({ adText: "Rebuilt title, runs great." }) })).toBe("branded");
    expect(cleanLabel({ car: car({ cleanTitle: true }), history: "clean", research: "problem" })).toBe("branded"); // a record wins
  });
  it("only verified and clean train value", () => {
    expect(["verified", "clean", "unknown", "branded"].filter((l) => TRAINS_VALUE(l as never))).toEqual(["verified", "clean"]);
  });
});

describe("search-page cards the collector reads become market rows", () => {
  it("keeps a hybrid card at any price and skips a plain Camry", () => {
    const hyb = cardToCar({ u: "https://www.autotrader.com/cars-for-sale/vehicle/1", t: "Used 2016 Toyota Camry Hybrid SE\n98,412 miles\n$21,995" }, "www.autotrader.com")!;
    const row = marketRow(hyb, "autotrader.com");
    expect(row).toMatchObject({ make: "Toyota", model: "Camry", year: 2016, price: 21_995, miles: 98_412 });
    const plain = cardToCar({ u: "https://www.autotrader.com/cars-for-sale/vehicle/2", t: "Used 2016 Toyota Camry SE\n98,412 miles\n$13,995" }, "www.autotrader.com")!;
    expect(marketRow(plain, "autotrader.com")).toBeNull();
  });
});

describe("a market row's stored dealer fee, read for the generation prices", () => {
  it("keeps a well-formed fee (an unknown one as unknown) and drops anything else", async () => {
    const { storedFee } = await import("./store");
    // The collector stores each car with its fee (lib/deal/cards carOfCard), so marketRow keeps it.
    expect(marketRow(car({ fee: { amount: 599, source: "ad" } }), "example.com")!.car.fee).toEqual({ amount: 599, source: "ad" });
    expect(storedFee({ amount: 599, source: "ad" })).toEqual({ amount: 599, source: "ad" });
    expect(storedFee({ amount: 0, source: "private" })).toEqual({ amount: 0, source: "private" });
    expect(storedFee({ amount: null, source: "unknown" })).toEqual({ amount: null, source: "unknown" });
    for (const bad of [null, "599", { amount: 599 }, { amount: -1, source: "ad" }, { amount: 99_999, source: "ad" }, { amount: "599", source: "ad" }, { amount: 599, source: "toString" }]) {
      expect(storedFee(bad)).toBeUndefined();
    }
  });
});
