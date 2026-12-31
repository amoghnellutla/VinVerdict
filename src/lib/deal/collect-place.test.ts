import { describe, expect, it } from "vitest";
import { cardToCar, dealerSignsOf } from "./collect";

describe("a card's place line (live audit 2026-12-11)", () => {
  it("TrueCar's 'Dealer - City, ST': the dealer isn't part of the city", () => {
    const c = cardToCar({ u: "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0DU091227/2013-toyota-camry-hybrid/", t: "Discount available\n2013 Toyota Camry Hybrid\nXLE\n50,123 miles\n$14,111\nSmith Toyota - Winston-Salem, NC" }, "truecar");
    expect(c).toMatchObject({ city: "Winston-Salem", state: "NC", dealer: "Smith Toyota", year: 2013, price: 14_111 });
  });
  it("AutoTempest's distance after the place isn't part of it", () => {
    const c = cardToCar({ u: "https://www.ebay.com/itm/123456789", t: "2023 Honda Accord Hybrid Sport\n$11,858\n75,000 mi.\nGardena, CA (2422 mi. from 08540)" }, "autotempest");
    expect(c).toMatchObject({ city: "Gardena", state: "CA", dealer: null });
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
    // The title says hybrid, the details gasoline: the title wins (the fuel field is a menu pick, often wrong).
    expect(cardToCar({ u, t: page("Fuel type: Gasoline", "2016 Toyota camry hybrid") }, "facebook")!.hybrid).toBe(true);
  });

  it("'Listed a day ago in Riverside, CA' gives the city alone", () => {
    expect(cardToCar({ u, t: page("Fuel type: Gasoline", "2021 Toyota camry", "Listed a day ago in Riverside, CA") }, "facebook")).toMatchObject({ city: "Riverside", state: "CA" });
  });

  it("Craigslist's 'fuel: gas' on a car titled hybrid is still a hybrid (a real 2016 Camry Hybrid LE, Dec 11)", () => {
    const c = cardToCar({ u: "https://www.craigslist.org/view/d/hyannis-2016-toyota-camry-hybrid-le-4dr/HDNz", t: "2016 Toyota Camry Hybrid LE 4dr Sedan - $13995.00\nVIN: 4T1BD1FK0GU184088\nfuel: gas\ntitle status: clean\nMileage : 116321 miles\n" + "Great car. ".repeat(60) }, "craigslist");
    expect(c).toMatchObject({ hybrid: true, year: 2016, price: 13_995, vin: "4T1BD1FK0GU184088" });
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

describe("an opened Craigslist post (live check 2026-12-11: six Camry Hybrids, all by dealers)", () => {
  const post = (head: string, body: string) => ["CL", "lancaster, PA >", "for sale by dealer >", "cars+trucks", "Posted 4 days ago", head, "2014 toyota camry hybrid le", "fuel: hybrid", "odometer: 102,000", "title status: clean", body, "VIN: 4T1BD1FK4EU141421", "Call or text today. ".repeat(30)].join("\n");
  const u = "https://www.craigslist.org/view/d/mount-joy-2014-toyota-camry-hybrid-le/ezMS";

  it("the post's title holds the price asked now, over an older one in the description; a dealer's post is a dealer's", () => {
    const c = cardToCar({ u, t: post("2014 Toyota Camry Hybrid LE Sedan - $12,950 (mount joy)", "Price: $13,400") }, "craigslist");
    expect(c).toMatchObject({ price: 12_950, seller: "dealer", hybrid: true, miles: 102_000, vin: "4T1BD1FK4EU141421", cleanTitle: true });
    expect(cardToCar({ u, t: post("2014 Toyota Camry Hybrid LE 4dr Sedan - $13995.00", "") }, "craigslist")!.price).toBe(13_995);
  });

  it("a post by its owner stays a private seller's; a saved dealer post is read as a dealer's", async () => {
    const own = post("2014 Toyota Camry Hybrid LE - $11,000 (lititz)", "").replace("for sale by dealer >", "for sale by owner >");
    expect(cardToCar({ u, t: own }, "craigslist")!.seller).toBe("private");
    const { pageWordsFixed } = await import("./collect");
    const saved = { make: "Toyota", model: "Camry", year: 2014, hybrid: true, seller: "private" as const, adText: "CL\nlancaster, PA >\nfor sale by dealer >\ncars+trucks" };
    expect(pageWordsFixed(saved, u).seller).toBe("dealer");
  });
});

describe("a Craigslist post's place (live check 2026-12-11)", () => {
  it("the title's place is the city when nothing else names one; the map point is kept only inside the US", async () => {
    const { mapPoint } = await import("./collect");
    const t = ["CL", "south coast >", "for sale by dealer >", "2016 Toyota Camry Hybrid LE 4dr Sedan - $13995.00 (hyannis port)", "fuel: gas", "Nice car. ".repeat(70)].join("\n");
    expect(cardToCar({ u: "https://www.craigslist.org/view/d/hyannis-2016/HDNz", t }, "craigslist")).toMatchObject({ city: "Hyannis Port", price: 13_995 });
    expect(mapPoint([41.66666, -70.300992])).toEqual({ lat: 41.667, lng: -70.301 });
    for (const bad of [[51.5, -0.12], ["41", "-70"], [41.6], null, [Number.NaN, -70]]) expect(mapPoint(bad)).toBeNull();
  });
});

describe("a 'private' listing that sells like a dealer's (live check 2026-12-11)", () => {
  const u = "https://www.facebook.com/marketplace/item/1692149008982680/";
  const page = (title: string, reviews: string) =>
    ["Marketplace", title, "$9,990", "Listed 16 hours ago in West Sacramento, CA", "About this vehicle", "Driven 186,516 miles", "Fuel type: Hybrid", "Clean title", "Seller's description", "Clean Title(FIRM PRICE). Runs and drives great, all records. ".repeat(6), "Seller information", "Homayoon", "(82)", "Seller reviews", reviews, "Today's picks", "$5", "Lamp"].join("\n");

  it("financing offered, or reviews naming a dealership: judged as a dealer's and said; many reviews alone isn't a sign", async () => {
    const a = cardToCar({ u, t: page("2015 Honda accord hybrid ex-l clean title finance available", "Stand up guy, very helpful.") }, "facebook");
    expect(a).toMatchObject({ seller: "dealer", dealerSigns: "it offers financing", price: 9_990, hybrid: true });
    const b = cardToCar({ u, t: page("2015 Honda accord hybrid touring clean title", "Gentle Drive Auto Group is one of the best dealerships") }, "facebook");
    expect(b).toMatchObject({ seller: "dealer", dealerSigns: "its seller's reviews name a dealership" });
    const c = cardToCar({ u, t: page("2015 Honda accord hybrid touring", "Great to deal with, better than any dealer.") }, "facebook");
    expect(c).toMatchObject({ seller: "private" });
    expect(c!.dealerSigns).toBeUndefined();
  });

  it("a doc fee, a stock number, financing options, reviews calling them a dealer (Dec 16, 1:48 AM run)", async () => {
    // The 2021 Camry Hybrid SE in Everett, WA.
    const everett = "We welcome trade-ins and offer financing options for qualified buyers. The listed price excludes tax and registration fees, plus a negotiable $200 doc fee.\nStock #69552A See less\nSeller reviews\nJason our salesman, was very friendly";
    expect(dealerSignsOf(everett)).toBe("it offers financing, it charges a doc fee, it gives a stock number and its seller's reviews call them a dealer");
    // The 2014 Camry Hybrid LE in Chandler, AZ.
    const chandler = "$10,900 out the door total\nCheck us out at\nSky Auto Sales\nSeller reviews\nI'll buy his twin brothers first car from this dealer 10 stars\nShady car salesman";
    expect(dealerSignsOf(chandler)).toBe("its seller's reviews call them a dealer");
    const d = cardToCar({ u, t: page("2021 Toyota Camry Hybrid SE", "By far the best car buying experience I have had, Jason our salesman") }, "facebook");
    expect(d).toMatchObject({ seller: "dealer", dealerSigns: "its seller's reviews call them a dealer" });
    // A private seller's own words: no doc fee, cheaper than a dealer, a stock (factory) part, a dealer they bought it from.
    for (const own of ["No doc fees, cash only", "No $300 doc fee like the dealers", "Stock stereo, stock wheels", "Bought from the Toyota dealer, all service at the dealership", "Seller reviews\nMuch better than any car dealer", "Seller reviews\nNicer than a dealer"])
      expect(dealerSignsOf(own), own).toBeNull();
  });

  it("a saved listing is read the same way", async () => {
    const { pageWordsFixed } = await import("./collect");
    const saved = { make: "Honda", model: "Accord", year: 2015, hybrid: true, seller: "private" as const, adText: "2015 Honda accord hybrid\nWe finance, all credit welcome" };
    expect(pageWordsFixed(saved, u)).toMatchObject({ seller: "dealer", dealerSigns: "it offers financing" });
  });
});

describe("miles too few to be the odometer (live check 2026-12-11, OfferUp)", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("a 2014 car's '95 miles' is unknown, not 95; a nearly new car's low miles stay", async () => {
    const { cardToCar, fewMilesFixed } = await import("./collect");
    const old = cardToCar({ u: "https://offerup.com/item/detail/1", t: "2014 Toyota Camry Hybrid\n$7,500\n95 miles\nBrooklyn, NY" }, "offerup.com", now);
    expect(old).toMatchObject({ year: 2014, price: 7500, miles: null });
    const real = cardToCar({ u: "https://offerup.com/item/detail/2", t: "2016 Toyota Camry Hybrid\n$8,999\n113k miles\nEast Haven, CT" }, "offerup.com", now);
    expect(real?.miles).toBe(113000);
    const fresh = cardToCar({ u: "https://offerup.com/item/detail/3", t: "2026 Toyota Camry\n$31,500\n420 miles\nEdison, NJ" }, "offerup.com", now);
    expect(fresh?.miles).toBe(420);
    expect(fewMilesFixed({ year: 2013, miles: 112 }, now)).toEqual({ year: 2013, miles: null });
    expect(fewMilesFixed({ year: 2013, miles: 112000 }, now)).toEqual({ year: 2013, miles: 112000 });
  });
});

describe("an opened OfferUp listing (live check 2026-12-11)", () => {
  const menu = ["2016 Toyota Camry Hybrid for Sale in East Haven, CT - OfferUp", "Skip to main content", "For sale", "Kennett Square", "Post", "Get the app", "Log in", "Vehicles", "Navigate Categories by tabbing to the major areas. Use the Down key to open the subcategory and then use the Down key once more to enter it.", "Home", "›", "Cars & Trucks", "Take action", "Back to main", ""];
  const others = ["Skip Advertisement", "Related searches", "Honda Civic", "Toyota Tacoma", "Similar items", "Clean", "$8,200", "Philadelphia, PA", "2017 Hyundai Sonata Hybrid", "$9,500", "Broomall, PA", "C&A Autos's other offers", "2017 Toyota Corolla", "$6,999", "190k miles", "New Haven, CT", "Footer links"];
  it("a rebuilt title, a dealer seller, the price now and the listing's own place", () => {
    const t = [...menu, "$8,999", "", "$9,999", "2016 Toyota Camry Hybrid", "", "113,000 Miles", "43/39 MPG", "Front-Wheel Drive", "Automatic", "Hybrid", "Rebuilt title", "", "Last updated 5 days ago in East Haven, CT", "Listed in categories:", "Sold by", "", "C&A Autos", "", "Verified Auto Dealer", "Business Information", "14920 Hwy 187", "Eureka Springs, AR 72631, USA", "Description", "2016 Toyota Camry XLE LIMITED Hybrid 113,000 miles 8,999 miles branded title", "Details", "Condition", "Very Good", "Title Status", "rebuilt", ...others].join("\n");
    const c = cardToCar({ u: "https://offerup.com/item/detail/8d72e541-4bf9-33db-8807-c05a0b4ef2f8", t }, "offerup.com");
    expect(c).toMatchObject({ year: 2016, price: 8999, hybrid: true, titleBranded: true, seller: "dealer", dealer: "C&A Autos", city: "East Haven", state: "CT" });
    expect(c?.cleanTitle).toBeNull();
    expect(c?.adText).not.toMatch(/Corolla|Sonata/);
  });
  it("a verified dealer's VIN and miles; a private seller's 'Posted ... in' place", () => {
    const dealer = [...menu, "$13,995", "2016 Toyota Camry Hybrid", "127,316 Miles", "FWD", "Regular unleaded", "VIN", "4T1BD1FK5GU190789", "Posted in Bay Shore, NY", "Sold by", "AR Motorsports", "4.8", "(Google reviews)", "Verified Auto Dealer", "Description", "Financing available-- bad/no credit/ITIN/No license? OK!", ...others].join("\n");
    const d = cardToCar({ u: "https://offerup.com/item/detail/2ab937c0", t: dealer }, "offerup.com");
    expect(d).toMatchObject({ price: 13995, miles: 127316, vin: "4T1BD1FK5GU190789", hybrid: true, seller: "dealer", dealer: "AR Motorsports", city: "Bay Shore", state: "NY" });
    expect(d?.dealerSigns).toBeUndefined();
    const own = [...menu, "$13,000", "2013 Toyota Camry Hybrid", "111,566 Miles", "Clean title", "Posted 13 days ago in Dumfries, VA", "Sold by", "Harris", "Joined Mar 2025", "Ask", "Make offer", "Description", "2013 Toyota Camry Hybird XLE. Clean title, Mileage 111,566", ...others].join("\n");
    expect(cardToCar({ u: "https://offerup.com/item/detail/1a99e7f4", t: own }, "offerup.com")).toMatchObject({ price: 13000, miles: 111566, seller: "private", cleanTitle: true, city: "Dumfries", state: "VA" });
  });
});

describe("a card that says its price includes the dealer's fees (live check 2026-12-11)", () => {
  it("TrueCar's 'Dealer fees/add-ons included' adds no fee on top; Autotrader's payment estimate isn't that", async () => {
    const { feeFor } = await import("./fees");
    const t = "2015 Toyota Camry\nHybrid XLE\nUsed · 127,555 mi · 40/38 MPG\nADVERTISED PRICE\n$11,928\nExcellent price\nDealer fees/add-ons included\nSee your actual price\nHybrid\nNo accidents\nClean title\nGreat Auto LLC - Rutherford, NJ\nVIN: 4T1BD1FK2FU165394\n108 mi away • $264 delivery • Rutherford, NJ";
    const c = cardToCar({ u: "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK2FU165394/2015-toyota-camry/", t }, "truecar.com")!;
    expect(c).toMatchObject({ price: 11928, feesIncluded: true, seller: "dealer", dealer: "Great Auto LLC", state: "NJ" });
    expect(feeFor({ seller: c.seller, price: c.price, feesIncluded: c.feesIncluded, state: "MD" })).toEqual({ amount: 0, source: "included" });
    const at = cardToCar({ u: "https://www.autotrader.com/cars-for-sale/vehicle/1", t: "Used 2015 Toyota Camry Hybrid XLE\n127K mi\n$11,928\nEstimate includes dealer fees: $799\nSmith Toyota" }, "autotrader.com")!;
    expect(at.feesIncluded).toBeNull();
  });
});

describe("the runs of Dec 27, 2026", () => {
  const body = `CL\nsacramento >\ncars+trucks\n2018 Honda Accord Hybrid EX - $14,269 (WHERE)\nodometer: 148,695\nfuel: hybrid\n${"clean and ready. ".repeat(40)}`;
  const read = (where: string) => cardToCar({ u: "https://www.craigslist.org/view/d/roseville-2018-honda-accord-hybrid/AbCdEf0123456789", t: body.replace("WHERE", where) }, "craigslist.org")!;
  it("a shop's name in the place's spot isn't a city; a real place still is", () => {
    expect(read("Future Ford Lincoln of Roseville").city).toBeNull();
    expect(read("Prestige Wholesale").city).toBeNull();
    expect(read("roseville").city).toBe("Roseville");
    expect(read("Carson City").city).toBe("Carson City");
  });
  it("DLR at the end of a line marks a dealer", () => {
    expect(dealerSignsOf("Serious buyers only\nThank you DLR\nKeywords: hybrid")).toBe("it's marked DLR (dealer)");
    expect(dealerSignsOf("Private sale, no DLR.")).toBeNull();
    expect(dealerSignsOf("DLR trade-in offer was $8,000, I want more")).toBeNull();
  });
});
