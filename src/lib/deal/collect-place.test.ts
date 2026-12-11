import { describe, expect, it } from "vitest";
import { cardToCar } from "./collect";

describe("a card's place line (live audit 2026-12-11)", () => {
  it("TrueCar's 'Dealer - City, ST': the dealer isn't part of the city", () => {
    const c = cardToCar({ u: "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0DU091227/2013-toyota-camry-hybrid/", t: "Discount available\n2013 Toyota Camry Hybrid\nXLE\n50,123 miles\n$14,111\nSmith Toyota - Winston-Salem, NC" }, "truecar");
    expect(c).toMatchObject({ city: "Winston-Salem", state: "NC", dealer: "Smith Toyota", year: 2013, price: 14_111 });
  });
  it("AutoTempest's distance after the place isn't part of it", () => {
    const c = cardToCar({ u: "https://www.ebay.com/itm/123456789", t: "2023 Honda Accord Hybrid Sport\n$11,858\n75,000 mi.\nGardena, CA (2422 mi. from 08540)" }, "autotempest");
    expect(c).toMatchObject({ city: "Gardena", state: "CA", dealer: "ebay.com" });
  });
  it("a plain place line is unchanged", () => {
    expect(cardToCar({ u: "https://www.facebook.com/marketplace/item/1/", t: "$9,500\n2014 Toyota Camry Hybrid\nEdison, NJ\n120K miles" }, "facebook")).toMatchObject({ city: "Edison", state: "NJ" });
  });
});

describe("rows saved before the fix are read right", () => {
  it("'Dealer - City' in the city is split on reading", async () => {
    const { foundFrom } = await import("@/lib/searches/store");
    const car = cardToCar({ u: "https://www.truecar.com/used-cars-for-sale/listing/X/", t: "2013 Toyota Camry Hybrid\n$14,111\nWest Chester, PA" }, "truecar")!;
    const row = { id: 1, search_id: 1, url: car.url!, source: "truecar", car: { ...car, city: "Jonathan's Auto Outlet - West Chester", dealer: "truecar.com" }, price: 14_111, vin: null, prices: [], first_seen: "2026-12-10T00:00:00Z", last_seen: "2026-12-10T00:00:00Z", track: null };
    expect(foundFrom(row as never).car).toMatchObject({ city: "West Chester", state: "PA", dealer: "Jonathan's Auto Outlet" });
    // A real city with a hyphen and no spaces around it is left alone.
    expect(foundFrom({ ...row, car: { ...row.car, city: "Winston-Salem" } } as never).car.city).toBe("Winston-Salem");
  });
});
