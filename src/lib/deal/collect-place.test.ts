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

describe("an opened Facebook listing (live check 2026-12-11)", () => {
  // The shape of a real page: the car, then Facebook's suggestions and its log-in box.
  const page = (details: string, title = "2022 Toyota camry se", listed = "Listed 3 hours ago in Mission Viejo, CA") =>
    [
      "Marketplace", "Categories", "Vehicles", "Electronics", title, "$17,900", listed, "Message", "About this vehicle", "Driven 53,000 miles", "Automatic transmission", details, "Clean title", "",
      "This vehicle has no significant damage or problems.", "Seller's description", "Hello, I am selling my car, well kept and serviced on time. ".repeat(8) + "See more", "Seller information",
      "Today's picks", "Rialto, CA", "$160", "Phantom A10 Electric Scooter 28miles range", "$123,456", "Biggest Bestest Yard Sale Saturday!!!", "$35", "Craftsman WS 210 Gas String Trimmer",
      "See more on Facebook", "Email or phone number", "Password", "Log In",
    ].join("\n");
  const u = "https://www.facebook.com/marketplace/item/1519120803457476/";

  it("the stated fuel type settles hybrid or not; Facebook's suggestions are not the car's words", () => {
    const gas = cardToCar({ u, t: page("Fuel type: Gasoline") }, "facebook");
    expect(gas).toMatchObject({ hybrid: false, price: 17_900, miles: 53_000, cleanTitle: true, city: "Mission Viejo", state: "CA" });
    expect(gas!.adText).not.toMatch(/Scooter|Trimmer|Yard Sale/);
    expect(cardToCar({ u, t: page("Fuel type: Hybrid", "2022 Toyota camry hybrid se") }, "facebook")!.hybrid).toBe(true);
    // No fuel type stated: an "electric scooter" suggestion no longer makes it a hybrid.
    expect(cardToCar({ u, t: page("Exterior color: Grey") }, "facebook")!.hybrid).toBeNull();
    // The title says hybrid, the details gasoline: not known, so never a hybrid match.
    expect(cardToCar({ u, t: page("Fuel type: Gasoline", "2016 Toyota camry hybrid") }, "facebook")!.hybrid).toBeNull();
  });

  it("'Listed a day ago in Riverside, CA' gives the city alone", () => {
    expect(cardToCar({ u, t: page("Fuel type: Gasoline", "2021 Toyota camry", "Listed a day ago in Riverside, CA") }, "facebook")).toMatchObject({ city: "Riverside", state: "CA" });
  });

  it("Craigslist's 'fuel: gas' says not a hybrid", () => {
    const c = cardToCar({ u: "https://sfbay.craigslist.org/eby/cto/d/x/7999.html", t: "2016 Toyota Camry SE - $11,500 (Oakland)\ncondition: good\nfuel: gas\nodometer: 98000\ntitle status: clean\n" + "Runs great. ".repeat(60) }, "craigslist");
    expect(c).toMatchObject({ hybrid: false, year: 2016, price: 11_500 });
  });
});

describe("a Facebook listing saved before the fix", () => {
  it("is read without Facebook's suggestions, and hybrid is settled again from its own words", async () => {
    const { pageWordsFixed } = await import("./collect");
    const old = { make: "Toyota", model: "Camry", year: 2022, hybrid: true, adText: "2022 Toyota camry se\n$17,900\nDriven 53,000 miles\nFuel type: Gasoline\nClean title\nToday's picks\n$160\nPhantom A10 Electric Scooter" };
    expect(pageWordsFixed(old, "https://www.facebook.com/marketplace/item/1/")).toMatchObject({ hybrid: false, adText: "2022 Toyota camry se\n$17,900\nDriven 53,000 miles\nFuel type: Gasoline\nClean title" });
    // Not Facebook, or nothing to cut: unchanged.
    expect(pageWordsFixed(old, "https://sfbay.craigslist.org/x/1.html")).toBe(old);
    const clean = { ...old, adText: "2022 Toyota camry hybrid se\n$17,900\nFuel type: Hybrid" };
    expect(pageWordsFixed(clean, "https://www.facebook.com/marketplace/item/1/")).toBe(clean);
  });
});
