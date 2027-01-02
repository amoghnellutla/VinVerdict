import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { matches, nearMiss, whyNot, type SavedSearch } from "@/lib/searches/match";
import { namedCar, whyNotProfile } from "./card";
import { profileSearchInput } from "./policy";

const marker = { ...profileSearchInput("08540"), id: 9, active: true, lastDealerRun: null, lastCollectorRun: null } as SavedSearch;
const read = (t: string, u = "https://www.cars.com/vehicledetail/1/") => cardToCar({ u, t }, "x", new Date("2026-12-28"))!;
const car = (title: string, more: Partial<MarketCar> = {}) => ({ ...read(`${title}\n$9,900\n90,000 mi`), ...more });

describe("a card against the nationwide profile", () => {
  it.each([
    ["2009 Toyota Camry Hybrid sedan", "year"],
    ["2010 Honda Civic Sedan 5-speed manual", "manual"],
    ["2014 Mazda3 i Sport 6MT", "manual"],
    ["2012 Toyota Prius Two", "body"],
    ["2016 Honda Civic hatchback", "body"],
    ["2015 Honda Fit EX", "body"],
    ["2019 Toyota RAV4 LE", "body"],
    ["2013 Honda Accord Coupe EX", "body"],
    ["2017 Toyota Corolla iM", "body"],
    // Not on the owner's list, whatever its MPG (2027-01-02: "the nationwide search is searching random cars").
    ["2017 Audi A4 Premium sedan", "model"],
    ["2016 BMW 328d sedan", "model"],
    ["2014 Dodge Dart SXT", "model"],
    ["2016 Chevrolet Cruze LT sedan", "model"],
    ["2015 Nissan Versa S Plus", "model"],
    ["2024 Toyota Crown XLE", "model"],
    ["2019 Toyota Camry LE", "powertrain"],
    ["2012 Toyota Corolla LE", "year"],
  ])("%s is out: %s", (title, why) => expect(whyNotProfile(car(title), title)).toBe(why));
  it.each(["2014 Toyota Corolla LE Sedan 4D", "2016 Mazda3 i Touring", "2018 Toyota Yaris iA", "2017 Honda Civic LX sedan with manual mode automatic", "2015 Lexus ES 300h", "2015 Honda Civic EX 6-speed", "2025 Toyota Camry XLE"])(
    "%s stays: nothing it says rules it out",
    (title) => expect(whyNotProfile(car(title), title)).toBeNull(),
  );
  it("never for its price, its miles, its seller or an accident", () => {
    for (const x of [{ price: 1_500 }, { price: 48_000 }, { miles: 290_000 }, { miles: null }, { seller: "private" as const }, { accident: "reported" as const }, { hybrid: null }]) expect(matches(car("2016 Honda Civic LX", x), marker)).toBe(true);
  });
  it("a branded title said by the ad is out, one not stated stays", () => {
    expect(whyNot(car("2016 Honda Civic LX", { titleBranded: true }), marker)).toBe("title");
    expect(whyNot(car("2016 Honda Civic LX", { cleanTitle: null }), marker)).toBeNull();
  });
  it("an opened page's own gearbox and body fields count", () => {
    const page = (f: string) => ({ ...car("2013 Honda Civic LX"), adText: `2013 Honda Civic LX\n${f}\nRuns great` });
    expect(whyNotProfile(page("transmission: manual"))).toBe("manual");
    expect(whyNotProfile(page("transmission: automatic\nMazda manual included"))).toBeNull();
    expect(whyNotProfile(page("type: hatchback"))).toBe("body");
    expect(whyNotProfile(page("type: sedan"))).toBeNull();
  });
  it("a car just outside isn't shown as a near miss", () => expect(nearMiss(car("2009 Honda Civic LX"), marker)).toBeNull());
  it("names the seeds the reader doesn't know", () => {
    const c = read("2016 Scion iA Sedan 4D\n$7,900\n61,000 miles");
    expect(namedCar(c, "2016 Scion iA Sedan 4D")).toMatchObject({ make: "Scion", model: "iA" });
    expect(namedCar(read("2017 Toyota Yaris iA\n$8,900"), "2017 Toyota Yaris iA")).toMatchObject({ model: "Yaris iA" });
    expect(namedCar({ make: "Ford", model: "F-150" }, "2016 Scion iA")).toEqual({ make: "Ford", model: "F-150" });
  });
  it.each(["2016 Scion iA Sedan 4D", "2018 Toyota yaris ia Sedan 4D", "2016 Mazda 3 Touring", "2017 Honda Accord Touring Hybrid Sedan 4D", "2016 Toyota Camry XLE Hybrid", "2026 Toyota Camry SE", "2014 Honda Civic LX", "2021 Toyota Corolla LE Hybrid Sedan 4D", "2014 Toyota Corolla S Plus", "2020 Honda Insight Touring", "2015 Lexus ES 300h", "2014 Lexus ES300h Sedan 4D"])(
    "%s is his at the card, and still is once it's saved without its title",
    (title) => {
      const kept = namedCar(car(title), title);
      expect([whyNotProfile(kept, title), whyNotProfile(kept)]).toEqual([null, null]);
    },
  );
  it("a Lexus badge says hybrid, and the gas one's doesn't", () => {
    expect(car("2015 Lexus ES 300h").hybrid).toBe(true);
    expect(car("2015 Lexus ES 350").hybrid).not.toBe(true);
  });
  it("another search is judged as before", () => {
    const camry = { ...marker, make: "Toyota", model: "Camry", minYear: 2013, maxYear: 2017 };
    expect(whyNot(car("2016 Honda Civic LX"), camry)).toBe("model");
  });
});
