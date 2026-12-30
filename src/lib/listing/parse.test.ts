import { describe, expect, it } from "vitest";
import { parseListing } from "./parse";
import { hasUnnegated } from "./text";

// Realistic (made-up) listings in the formats the analyzer will see.

const FACEBOOK = `2017 Honda Accord EX-L Sedan 4D
$9,000
Princeton, NJ
Driven 100,000 miles
Automatic transmission
Exterior color: Black · Interior color: Gray
Fuel type: Gasoline
Clean title
This vehicle has no significant damage or problems.
Seller's description
One owner, all service records. Selling my car because I'm moving. VIN 1HGCR2F8XHA000123`;

const CRAIGSLIST = `2016 toyota camry se - $11,500 (Edison)
condition: excellent
cylinders: 4 cylinders
fuel: gas
odometer: 84500
paint color: silver
title status: clean
transmission: automatic
type: sedan
2 owners, no accidents. Text 732-555-0100. Edison, NJ 08817`;

const DEALER = `Certified Pre-Owned 2019 Toyota RAV4 XLE AWD. Stock # T1234. Mileage: 45,210.
Price $21,995 + doc fee $499. We finance! Clean Carfax, 1-owner. Midnight Black Metallic exterior.`;

describe("parseListing", () => {
  it("parses a Facebook Marketplace listing", () => {
    expect(parseListing(FACEBOOK)).toMatchObject({
      kind: "text",
      vin: "1HGCR2F8XHA000123",
      year: 2017, make: "Honda", model: "Accord",
      price: 9000, miles: 100000,
      transmission: "automatic",
      titleStatus: "clean", accident: "none",
      exteriorColor: "black", ownerCount: 1, sellerType: "private", docFee: null,
    });
  });

  it("parses a Craigslist listing", () => {
    expect(parseListing(CRAIGSLIST)).toMatchObject({
      vin: null,
      year: 2016, make: "Toyota", model: "Camry",
      price: 11500, miles: 84500,
      transmission: "automatic",
      titleStatus: "clean", accident: "none",
      exteriorColor: "silver", ownerCount: 2, zip: "08817",
    });
  });

  it("parses a dealer listing and ignores the doc fee as a price", () => {
    expect(parseListing(DEALER)).toMatchObject({
      year: 2019, make: "Toyota", model: "RAV4",
      price: 21995, miles: 45210,
      titleStatus: "clean", ownerCount: 1, sellerType: "dealer", exteriorColor: "black", docFee: 499,
    });
  });

  it("handles 'k' shorthand and a model with no make", () => {
    const p = parseListing("2015 civic lx, 120k miles, asking 6.5k obo, cvt");
    expect(p).toMatchObject({ year: 2015, make: "Honda", model: "Civic", miles: 120000, price: 6500, transmission: "automatic" });
  });

  it("recognizes a bare VIN and a bare URL", () => {
    expect(parseListing("  1hgcr2f8xha000123 ")).toMatchObject({ kind: "vin", vin: "1HGCR2F8XHA000123" });
    expect(parseListing("https://www.facebook.com/marketplace/item/123/")).toMatchObject({
      kind: "url",
      sourceHost: "facebook.com",
    });
  });

  it("doesn't mistake mileage or price for the model year", () => {
    const p = parseListing("Honda Accord 2,018 miles $2015");
    expect(p.year).toBeNull();
  });

  it("detects branded titles, accidents and manual transmissions", () => {
    expect(parseListing("2014 Corolla rebuilt title runs great").titleStatus).toBe("rebuilt");
    expect(parseListing("2014 Corolla, rebuilt transmission, clean title").titleStatus).toBe("clean");
    // Maker paint names, labelled as the exterior; the interior's colour never counts.
    expect(parseListing("2020 Camry Ext. Color WIND CHILL PEARL Int. Color BLACK").exteriorColor).toBe("white");
    expect(parseListing("2019 Honda Accord Exterior Color: Obsidian Blue Pearl").exteriorColor).toBe("blue");
    expect(parseListing("2019 Honda Accord Exterior: Crystal Black Pearl").exteriorColor).toBe("black");
    expect(parseListing("2020 Camry Ext. Color: Celestial Silver Metallic Int. Color: Ash").exteriorColor).toBe("silver");
    expect(parseListing("2020 Toyota Camry Int. Color: Black").exteriorColor).toBeNull();
    // The make only in a dealer's name, the model after the year; Toyota's "8ECTI" is an automatic.
    const dealerName = parseListing("19348 2020 Camry | XLE FWD Mileage 82,633 mi Transmimssion 8ECTI DCH Wappingers Falls Toyota Open Today");
    expect([dealerName.make, dealerName.model, dealerName.year, dealerName.transmission]).toEqual(["Toyota", "Camry", 2020, "automatic"]);
    const otherMake = parseListing("Smith Toyota of Springfield. Used 2019 Accord EX-L, $21,500, 40,000 miles");
    expect([otherMake.make, otherMake.model]).toEqual(["Honda", "Accord"]);
    // The dealer's name, only above its opening hours (toyota.com); never guessed from other lines.
    expect(parseListing("2020 Camry $20,167\nDCH Wappingers Falls Toyota\nOpen Today|9:00 AM - 8:00 PM").dealerName).toBe("DCH Wappingers Falls Toyota");
    expect(parseListing("2020 Camry $20,167\nGreat car, runs well\nOpen Today|9:00 AM").dealerName).toBeNull();
    // Autotrader's dealer card below "similar styles from this dealer" (corpus case 79): name and place, read from the
    // whole page; a page with two different dealers' cards gives neither.
    const card = "Used 2015 Toyota Camry Hybrid XLE $7,995\nCheck out similar styles from this dealer\nRaleigh Imports LLC\nKBB.com® Dealer Rating\n4.4\n(521)\n3400 Capital Blvd, Raleigh, NC 27604(opens in new tab)\n(919) 867-0390\nClosed\nView all hours";
    expect(parseListing(card)).toMatchObject({ dealerName: "Raleigh Imports LLC", dealerCard: { name: "Raleigh Imports LLC", city: "Raleigh", state: "NC", zip: "27604" } });
    const two = `${card}\nDurham Motors LLC\n12 Main St, Durham, NC 27701\nOpen today`;
    expect(parseListing(two).dealerCard).toBeNull();
    // An address with no hours or phone after it isn't a dealer card.
    expect(parseListing("2015 Toyota Camry $7,995\nRaleigh Imports LLC\n3400 Capital Blvd, Raleigh, NC 27604\nGreat car").dealerCard).toBeNull();
    // "Imports" names a dealer too (the Raleigh Camry's seller, 2026-12-10).
    expect(parseListing("2015 Toyota Camry Hybrid XLE $7,995\nRaleigh Imports\nOpen today 9:00am - 7:00pm").dealerName).toBe("Raleigh Imports");
    expect(parseListing("2020 Toyota Camry $20,167 DCH Wappingers Falls Toyota").dealerName).toBeNull();
    // Private ads answer their own questions. "Salvage? No" must never read as a salvage title.
    const qa = (s: string) => parseListing(`2015 Honda Civic LX $7,500 120,000 miles. ${s}`);
    for (const s of ["Salvage? No. Flood? No. Accidents? None.", "Flood: no\nSalvage: no\nAccidents: none", "Accidents: 0, Flood: No, Rebuilt: No", "Salvage - no. Accident - no."]) {
      expect(qa(s).titleStatus, s).toBe("unknown");
      expect(qa(s).accident, s).toBe("none");
    }
    expect(qa("Has it been in a flood? No").titleStatus).toBe("unknown");
    expect(qa("Any flood damage? no").titleStatus).toBe("unknown");
    // Real answers still count, and "no problem" / "no injuries" aren't a "no".
    expect(qa("Flood: yes").titleStatus).toBe("flood");
    expect(qa("Accident? Yes, minor, fixed").accident).toBe("reported");
    expect(qa("accidents: 1 minor").accident).toBe("reported");
    expect(qa("Salvage title? No problem, it drives great").titleStatus).toBe("salvage");
    expect(qa("Accident: no injuries, rear bumper replaced").accident).toBe("reported");
    // Craigslist's attribute box, pasted: the fields run together, so the next field's name follows the value.
    expect(parseListing("2019 Nissan Altima - $14,995\ncondition: good\nodometer: 61500\ntitle status: rebuilt\ntransmission: automatic").titleStatus).toBe("rebuilt");
    expect(parseListing("2012 Honda Civic - $2,500\ntitle status: parts only\ntransmission: manual").titleStatus).toBe("branded");
    expect(parseListing("2015 Honda Fit - $6,000\ntitle status: clean\ntransmission: automatic\nrebuilt transmission last year").titleStatus).toBe("clean");
    expect(parseListing("no flood, no salvage, clean title").titleStatus).toBe("clean");
    expect(parseListing("minor fender bender last year").accident).toBe("reported");
    expect(parseListing("no rust, minor accident on bumper").accident).toBe("reported");
    expect(parseListing("never been in an accident").accident).toBe("none");
    expect(parseListing("6-speed manual transmission").transmission).toBe("manual");
  });

  it("keeps a VIN that fails the check digit so the scam rules can flag it", () => {
    expect(parseListing("VIN: 1HGCR2F81HA000123").vin).toBe("1HGCR2F81HA000123");
  });

  it("caps very long input", () => {
    expect(() => parseListing("a ".repeat(100_000))).not.toThrow();
  });
});

describe("hasUnnegated", () => {
  it("respects nearby negation but not across punctuation", () => {
    expect(hasUnnegated("no accidents", /accident/)).toBe(false);
    expect(hasUnnegated("never been in an accident", /accident/)).toBe(false);
    expect(hasUnnegated("no rust, minor accident", /accident/)).toBe(true);
  });

  it("stops a finished negation from reaching the next line of a pasted page", () => {
    expect(hasUnnegated("no title issues reported 1 accident reported", /accident/)).toBe(true);
    expect(hasUnnegated("no accident or damage reported", /accident/)).toBe(false);
  });
});

describe("parseListing edge cases from real pages", () => {
  it("reads labelled VINs and VINs inside dealer links as VIN lookups", () => {
    expect(parseListing("VIN: 4T1C11AK3MU436772").kind).toBe("vin");
    expect(parseListing("vin # 4T1C11AK3MU436772").kind).toBe("vin");
    expect(parseListing("https://dealer.example/used-2021-camry-4t1c11ak3mu436772").kind).toBe("vin");
    expect(parseListing("VIN: 4T1C11AK3MU436772 $9,900").kind).toBe("text");
  });

  it("ignores safety-feature names when looking for accidents", () => {
    expect(parseListing("Toyota Safety Sense with Pre-Collision System").accident).toBe("unknown");
    expect(parseListing("Honda Sensing: Collision Mitigation Braking System").accident).toBe("unknown");
    expect(parseListing("Forward collision warning. Was rear-ended last year").accident).toBe("reported");
  });

  it("reads history boxes", () => {
    expect(parseListing("Accidents or damage: None reported").accident).toBe("none");
    expect(parseListing("Accidents or damage\nNone reported").accident).toBe("none");
    expect(parseListing("At least 1 accident or damage reported").accident).toBe("reported");
    expect(parseListing("Clean title: No").titleStatus).toBe("branded");
    expect(parseListing("clean title no accidents").titleStatus).toBe("clean");
    expect(parseListing("1-owner vehicle: No").ownerCount).toBeNull();
  });

  it("skips service-history and distance mileage", () => {
    expect(parseListing("new tires at 90k miles, about 150k miles total").miles).toBe(150000);
    expect(parseListing("Sherwood, AR (969 mi away) 183,086 mi").miles).toBe(183086);
    expect(parseListing("3-year/36,000 miles warranty. Mileage: 31,200").miles).toBe(31200);
  });

  it("skips reference prices", () => {
    expect(parseListing("MSRP $31,450 Internet Price $25,495").price).toBe(25495);
    expect(parseListing("$1,431 under market $21,488").price).toBe(21488);
  });

  it("tells private sellers from dealers", () => {
    expect(parseListing("Serviced at the dealer. No dealers please.").sellerType).toBe("private");
    expect(parseListing("Selling my car, all maintenance done at the Toyota dealer").sellerType).toBe("private");
    expect(parseListing("Autotrader Private Seller Cars ... Contact Dealer").sellerType).toBe("dealer");
  });
});

describe("phone numbers", () => {
  it("finds US phone numbers in common formats, not VINs or post ids", () => {
    expect(parseListing("Call (732) 555-0100 or text 908.555.0142, +1 609-555-0199").phones).toEqual(["7325550100", "9085550142", "6095550199"]);
    expect(parseListing("VIN 1HGCR2F8XHA000123 post id: 7790123456, 0000000000").phones).toEqual([]);
    // A Craigslist post id shaped like a phone number (8017890456 = 801-789-0456) is still the post id.
    expect(parseListing("Phone: (615)555-0142\n\npost id: 8017890456\n\nposted: about 2 hours ago").phones).toEqual(["6155550142"]);
    expect(parseListing("2017 Honda Accord Hybrid - $13,495\n\npost id: 8017890456").phones).toEqual([]);
  });
});

describe("short texts", () => {
  it("reads two-digit years, bare prices and 'k' miles", () => {
    expect(parseListing("selling my 08 accord 4cyl 165k, 4500 cash")).toMatchObject({ year: 2008, model: "Accord", price: 4500, miles: 165000, sellerType: "private" });
    expect(parseListing("'15 camry le 98k miles 9k obo")).toMatchObject({ year: 2015, price: 9000, miles: 98000 });
    expect(parseListing("2014 civic, new tires at 140k, asking 6500").miles).toBeNull();
  });
});

describe("prior use: police and taxi", () => {
  it("doesn't read safety advice as police or taxi use", () => {
    expect(parseListing("2017 Accord $13,900. Happy to meet at a bank or police station.").usage).toBe("unknown");
    expect(parseListing("2017 Accord $13,900. I'll take a taxi home after the sale.").usage).toBe("unknown");
  });
  it("still catches a car that was a police car or taxi", () => {
    expect(parseListing("2015 Ford Taurus police interceptor, 120k miles").usage).toBe("fleet");
    expect(parseListing("2016 Toyota Camry hybrid, former taxi, 300k miles").usage).toBe("fleet");
  });
});

describe("title and accident wording (probe 2026-11-10)", () => {
  it("reads more title brands", () => {
    expect(parseListing("2016 Civic, salvaged title, runs great").titleStatus).toBe("salvage");
    expect(parseListing("never salvaged, clean title").titleStatus).toBe("clean");
    expect(parseListing("junk title, parts car").titleStatus).toBe("branded");
    expect(parseListing("lemon law buyback, all fixed").titleStatus).toBe("lemon");
    expect(parseListing("manufacturer buyback").titleStatus).toBe("lemon");
    expect(parseListing("not a lemon, clean title").titleStatus).toBe("clean");
  });
  it("doesn't read a lemon color or air freshener as a lemon title", () => {
    expect(parseListing("lemon yellow paint, clean title").titleStatus).toBe("clean");
    expect(parseListing("comes with a lemon tree air freshener lol").titleStatus).toBe("unknown");
  });
  it("reads clean-title variants, but not 'clear title' (that means no lien)", () => {
    expect(parseListing("clean blue title").titleStatus).toBe("clean");
    expect(parseListing("clean and clear title").titleStatus).toBe("clean");
    expect(parseListing("title is clear").titleStatus).toBe("unknown");
  });
  it("reads wrecks and hit-a-deer as accidents", () => {
    expect(parseListing("was in a wreck last year, repaired").accident).toBe("reported");
    expect(parseListing("hit a deer, hood and bumper replaced").accident).toBe("reported");
    expect(parseListing("never been wrecked").accident).toBe("none");
    expect(parseListing("no wrecks, garage kept").accident).toBe("none");
  });
});

describe("more makes, and Autotrader's footer menu (real case 27)", () => {
  it("reads common non-Japanese makes and models when the make is named", () => {
    expect(parseListing("Certified 2024 BMW X5 sDrive40i RWD $43,191")).toMatchObject({ make: "BMW", model: "X5" });
    expect(parseListing("2019 Mercedes-Benz GLC 300 4MATIC $24,900")).toMatchObject({ make: "Mercedes-Benz", model: "GLC" });
    expect(parseListing("2018 jeep grand cherokee limited")).toMatchObject({ make: "Jeep", model: "Grand Cherokee" });
    expect(parseListing("2021 Tesla Model 3 long range")).toMatchObject({ make: "Tesla", model: "Model 3" });
  });
  it("doesn't take their model names as plain words", () => {
    expect(parseListing("2017 Accord, compass display, model 3 years old tires").make).toBe("Honda");
    expect(parseListing("built-in compass, 120k miles, $6,000").make).toBeNull();
  });
  it("doesn't read the footer's 'For Sale By Owner' link as a private seller", () => {
    expect(parseListing("2024 BMW X5 $43,191 Stock#: R9T70371 Used Cars for Sale Certified Cars for Sale New Cars for Sale For Sale By Owner Car Deals").sellerType).toBe("dealer");
    expect(parseListing("2015 Civic for sale by owner, $9,000").sellerType).toBe("private");
  });
});

describe("expensive cars and dealer fees (real case 28)", () => {
  it("reads a price over $250,000 instead of an option's price", () => {
    expect(parseListing("2026 Porsche 911 Turbo S. Sport Tailpipes $630. Listing Price $435,640").price).toBe(435640);
    expect(parseListing("Listing Price $1,250,000").price).toBeNull();
  });
  it("adds up the dealer's own fees from Autotrader's price box, not the state's (cases 28, 29)", () => {
    expect(parseListing("Listing Price $435,640 Dealer Fee + $995 Electronic Filing Fee + $499 Total Price $437,134 Dealer fees ($1,494) included.").docFee).toBe(1494);
    expect(parseListing("Listing Price $11,995 Title Fee + $18 Temp Tag Fee + $23 Doc Fee + $398 Total Price $12,434 Dealer fees ($439) included.").docFee).toBe(398);
    // Only state fees in the box: no dealer fee to report.
    expect(parseListing("Listing Price $9,995 Title Fee + $18 Registration Fee + $40 Total Price $10,053").docFee).toBeNull();
    // The box's mixed total alone isn't used: it can include state fees.
    expect(parseListing("2019 Kia Forte $11,995 Dealer fees ($439) included.").docFee).toBeNull();
    expect(parseListing("Doc fee $499").docFee).toBe(499);
  });
});

describe("rebuilt salvage titles, auction cars and links that aren't the listing (real case 29)", () => {
  it("reads a rebuilt salvage title as rebuilt, a plain salvage title as salvage", () => {
    expect(parseListing("This Vehicle Holds a Rebuilt Salvage Title").titleStatus).toBe("rebuilt");
    expect(parseListing("rebuilt from salvage, drives great").titleStatus).toBe("rebuilt");
    expect(parseListing("previously salvaged, now has a rebuilt title").titleStatus).toBe("rebuilt");
    expect(parseListing("salvage title, needs work").titleStatus).toBe("salvage");
  });
  it("reads the sellers' shorthand 'r-title' as rebuilt, never a word ending in r (real case 80)", () => {
    expect(parseListing("Selling a 2023 Honda accord hybrid 38k miles r-title").titleStatus).toBe("rebuilt");
    expect(parseListing("2016 Camry hybrid R title, runs great").titleStatus).toBe("rebuilt");
    expect(parseListing("2016 Camry hybrid, R/title, $7,500").titleStatus).toBe("rebuilt");
    expect(parseListing("2016 Camry hybrid, not r title, clean title in hand").titleStatus).toBe("clean");
    expect(parseListing("2016 Camry hybrid, the car's title is clean").titleStatus).toBe("clean");
    expect(parseListing("2016 Camry hybrid, our title is clean").titleStatus).toBe("clean");
    expect(parseListing("2016 Camry hybrid, title in hand").titleStatus).toBe("unknown");
  });
  it("reads the exterior colour, not a part's colour or the interior line", () => {
    expect(parseListing("Gravity Grey Exterior Black Interior Exterior Black Grille w/Chrome Surround").exteriorColor).toBe("gray");
    expect(parseListing("Exterior color: White").exteriorColor).toBe("white");
    expect(parseListing("Exterior Black Sapphire Metallic Rear Spoiler").exteriorColor).toBe("black");
  });
  it("doesn't take the seller's video, a Carfax link or a map as the listing's address", () => {
    expect(parseListing("2019 Kia Forte <a href=https://www.youtube.com/watch?v=abc>walk-around</a>")).toMatchObject({ url: null, sourceHost: null });
    expect(parseListing("Free report https://www.carfax.com/VehicleHistory/p/Report.cfx?vin=1 and https://www.cars.com/vehicledetail/123/").sourceHost).toBe("cars.com");
  });
});

describe("Land Rover and other two-word makes (real case 31)", () => {
  it("reads the make and the right Range Rover", () => {
    expect(parseListing("Used 2025 Land Rover Range Rover SE AWD $114,999")).toMatchObject({ make: "Land Rover", model: "Range Rover" });
    expect(parseListing("2019 Land Rover Range Rover Sport HSE")).toMatchObject({ make: "Land Rover", model: "Range Rover Sport" });
    expect(parseListing("2020 Land Rover Discovery Sport SE")).toMatchObject({ make: "Land Rover", model: "Discovery Sport" });
    expect(parseListing("2018 Alfa Romeo Giulia Ti")).toMatchObject({ make: "Alfa Romeo", model: "Giulia" });
    expect(parseListing("2022 Genesis GV70 2.5T")).toMatchObject({ make: "Genesis", model: "GV70" });
  });
  it("reads a 1-mile odometer exactly as listed", () => {
    expect(parseListing("Used 2025 Land Rover Range Rover SE (308 mi away) 1 mi").miles).toBe(1);
  });
});

describe("a VIN typed by hand (O/I/Q for 0/1, spaces): read only when the check digit then passes", () => {
  const R = "4T1B11HK8JU145889";
  it.each([
    ["4TIB11HK8JU145889", R, "4TIB11HK8JU145889"],
    ["4T1B11HK8JUI45889", R, "4T1B11HK8JUI45889"],
    ["4t1b 11hk 8ju1 45889", R, undefined],
    ["4T1B-11HK8-JU145889", R, undefined],
    ["2018 Camry LE 126k miles $14,500 VIN 4TIB11HK8JU145889 clean title", R, "4TIB11HK8JU145889"],
  ])("%s → %s", (text, vin, typed) => {
    const l = parseListing(text);
    expect(l.vin).toBe(vin);
    expect(l.vinTyped).toBe(typed);
  });
  it("a VIN that fails its check digit is kept as typed (the scam check flags it); random text has none", () => {
    expect(parseListing("VIN: 4T1B11HK8JU1458B9").vin).toBe("4T1B11HK8JU1458B9");
    expect(parseListing("random words here OOOO 12345").vin).toBeNull();
    expect(parseListing("4TIB11HK8JU145880").vin).toBeNull();
  });
});

describe("exterior paint vs the next line's interior, and the dealer's blurb (real case 34)", () => {
  it("doesn't take the interior's paint name as the exterior", () => {
    expect(parseListing("Sterling Gray Metallic Exterior\nJet Black With Red Accents Interior").exteriorColor).toBe("gray");
    expect(parseListing("Exterior: Jet Black\nInterior: Gray cloth").exteriorColor).toBe("black");
    expect(parseListing("Ext. Color: Wind Chill Pearl").exteriorColor).toBe("white");
  });
  it("reads a dealer's name from its blurb, never a private seller's sentence", () => {
    expect(parseListing("Chevrolet-Cadillac of Turnersville, located at the Turnersville AutoMall, is minutes away.").dealerName).toBe("Chevrolet-Cadillac of Turnersville");
    expect(parseListing("Route 22 Toyota Motors is located in Hillside.").dealerName).toBe("Route 22 Toyota Motors");
    expect(parseListing("My Honda Civic, located in Edison, runs great. $6,500").dealerName).toBeNull();
    expect(parseListing("The Toyota is located in Newark, NJ").dealerName).toBeNull();
    expect(parseListing("Honda Civic located in Edison").dealerName).toBeNull();
  });
});

describe("screenshot text (OCR) misreads", () => {
  it("reads a thousands comma read as a period as thousands, only for prices and miles", async () => {
    const { ocrThousands } = await import("./parse");
    expect(parseListing("2019 Honda Civic\n$21.298\n48.211 mi").price).toBe(21298);
    expect(parseListing("2019 Honda Civic\n$21.298\n48.211 mi").miles).toBe(48211);
    expect(parseListing("2012 Honda Civic, only 4.100 original miles! $8,900 firm").miles).toBe(4100);
    // Not an engine size, a version or cents.
    expect(ocrThousands("2.5L engine, $22.50 car wash, version 1.234")).toBe("2.5L engine, $22.50 car wash, version 1.234");
  });

  it("reads O as 0 and l as 1 inside a dollar amount or a mileage", () => {
    const l = parseListing("2016 Nissan Altima\nCash Price $11,995\nFinance Price $1O,995\nMiles: 98,1OO");
    // Both amounts read through the O/0 misread; a labelled cash price and a financing price are a choice (Dec 24 audit),
    // so the cash price is the price and the financing one is kept with its condition.
    expect(l.price).toBe(11995);
    expect(l.priceOptions).toMatchObject({ cash: 11995, financing: 10995 });
    expect(parseListing("2017 Toyota Camry $13,4OO 86,2l1 miles").miles).toBe(86211);
  });
});

describe("warnings come from this car's part of the page", () => {
  it("another car's 'Current bid' or 'Lien reported' badge doesn't flag this one", async () => {
    const { buildVerdict } = await import("@/lib/verdict");
    const ad = "2019 Toyota Corolla LE\n$15,995\n34,600 mi.\nClean title\n\nSimilar vehicles\n2017 Chevrolet Malibu LT\n$8,990\nCurrent bid: $4,100\nLien reported\nTMU";
    const ids = buildVerdict({ text: ad, listing: parseListing(ad), decoded: null }, {}, new Date("2026-11-09")).hits.map((h) => h.id);
    expect(ids).not.toContain("auction-broker");
    expect(ids).not.toContain("lien");
    expect(ids).not.toContain("odometer-unknown");
  });
});

describe("Autotrader's price box with a combined doc and title prep fee (real page, Dec 2026)", () => {
  it("'Doc & Title Prep Fees + $784' is the dealer's fee", () => {
    const l = parseListing("2022 Toyota Camry SE Hybrid\nListing Price\n$20,807\nDoc & Title Prep Fees\n+ $784\nTotal Price\n$21,591\nDealer Fees Included\n82,702 miles");
    expect(l).toMatchObject({ price: 20_807, docFee: 784 });
  });
});

describe("independent dealers' own sites (real pages, Dec 2026)", () => {
  it("safety-feature names aren't an accident", () => {
    for (const feature of [
      "Impact sensor - post-collision safety system",
      "Pre-collision warning system - audible warning",
      "Programmable Distance Anti Collision System",
      "Accident Data Recorder",
      "Accident data (if applicable)",
      "Forward Collision Warning",
    ]) {
      expect(parseListing(`2023 Toyota Camry Hybrid LE\n$18,499\n97,588 miles\nFeatures\n${feature}`).accident, feature).toBe("unknown");
    }
  });

  it("'Vehicle Totaled by Insurance' is a branded title and an accident", () => {
    const l = parseListing("2024 Toyota Camry SE\n$14,995\nMileage: 99,987\nVehicle Totaled by Insurance due to Cosmetic Hail Damage");
    expect(l).toMatchObject({ titleStatus: "branded", accident: "reported" });
    expect(parseListing("2024 Toyota Camry SE $14,995, never totaled by insurance, clean title").titleStatus).toBe("clean");
  });

  it("the model's lifespan in the write-up isn't this car's miles", () => {
    const l = parseListing("2022 TOYOTA CAMRY HYBRID\nOdometer:\t94955\nCamry Hybrids are well documented for reaching 200,000 miles and beyond. Many original batteries are still operating well beyond 150,000 miles.");
    expect(l.miles).toBe(94955);
    expect(l.unsure?.some((u) => u.field === "miles") ?? false).toBe(false);
  });

  it("a spec table's 'Miles⇥98,185' row is the odometer, but '100,000 miles 15,995' isn't", () => {
    expect(parseListing("2022 TOYOTA CAMRY\nCondition\tUsed Clear Title\nMiles\t98,185\nEngine\t2.5L I4\n$20,399").miles).toBe(98185);
    expect(parseListing("2015 Honda Accord under 100,000 miles 15,995 obo").miles).toBe(100000);
  });

  it("a 'Recently Viewed' menu link at the top isn't a strip of other cars; 'We think you might like these...' is", () => {
    const l = parseListing(
      "3507 FM 528 Road, Alvin, TX\nRecently Viewed\nFavorites\nOpen 9:00 AM to 7:00 PM\nInventory\n2023 Toyota Camry Hybrid LE\n82,730 miles\nVIN\n4T1C31AK1PU053637\nAuto Boutique Price\n$19,720\nESTIMATED PAYMENT\n$307 / mo.\nAuto Boutique Price\t$19,495\nDealer Fees\t$225\nNo-haggle price\t$19,720\nWe think you might like these...\n2024 Honda Accord Hybrid\nSport\n62,083 miles\n$23,720\n2019 Honda Accord Hybrid\n69,111 miles\n$19,720",
    );
    expect(l).toMatchObject({ year: 2023, make: "Toyota", price: 19_495, docFee: 225, miles: 82_730 });
  });

  it("a lone 'Retail $17,999' box is the price", () => {
    const l = parseListing("Photos (22)\n2023 Toyota Camry Hybrid LE CVT (Natl)\nRetail\n$17,999\nTrim: Hybrid LE CVT (Natl)\nColor: Gray\nMileage: 85,140");
    expect(l).toMatchObject({ price: 17_999, miles: 85_140, year: 2023 });
  });

  it("the dealer's founding year isn't the car's year", () => {
    expect(parseListing("Locally owned and serving Utah since 2007. A lot full of quality vehicles. © 2025 Planet Auto").year).toBeNull();
  });
});

describe("the trim the ad names right after the model (Amogh, 2026-12-10)", () => {
  const trim = (t: string) => parseListing(t).trim ?? null;
  it("reads the common layouts", () => {
    expect(trim("Used 2015 Toyota Camry XLE w/ Moonroof Package FWD\n$7,995\n175,865 mi")).toBe("XLE");
    expect(trim("2020 Toyota Camry Hybrid LE, 41,000 miles, $21,500")).toBe("LE");
    expect(trim("2019 Honda Accord EX-L 2.0T, 60,112 mi, $19,900")).toBe("EX-L");
    expect(trim("2014 Honda Accord exl sedan 118k miles $9,800")).toBe("EX-L");
    expect(trim("2021 Honda Accord Hybrid Touring - $24,995 - 30,000 miles")).toBe("Touring");
    expect(trim("2018 Honda Accord Sport 1.5T, 75,000 mi, $17,000")).toBe("Sport");
    expect(trim("2023 Toyota RAV4 TRD Off-Road, 12,000 mi, $34,000")).toBe("TRD Off-Road");
  });
  it("never guesses: no trim right after the model means none", () => {
    expect(trim("2017 Toyota Camry, leather seats, 98,000 miles, $13,500")).toBeNull();
    expect(trim("Toyota Camry for sale. LE trim. 2016, 120k miles, $10,000")).toBeNull();
    expect(trim("2016 Toyota Camry 4dr Sedan, 88,000 mi, $12,900")).toBeNull();
  });
  it("says hybrid when the ad does, and only then", () => {
    expect(parseListing("2016 Toyota Camry Hybrid SE, 100,000 mi, $12,000").adHybrid).toBe(true);
    expect(parseListing("Used 2015 Toyota Camry XLE\nSpecs\nHybrid: Gas/Electric\n$7,995").adHybrid).toBe(true);
    expect(parseListing("2016 Toyota Camry SE, 100,000 mi, $12,000").adHybrid).toBeNull();
  });
});

describe("a model year after the word 'mileage' (an AutoTempest card, live check 2026-12-11)", () => {
  it("'This LOW MILEAGE 2013 Toyota...' isn't 2,013 miles; the card's own '90,672 mi.' stands", () => {
    const t = "2013 Toyota Camry Hybrid XLE\n$14,797\n Good Deal\n90,672 mi.\n16 days ago\n Bethesda, MD (162 mi. from 08540)\nJim Coleman Toyota\nThis LOW MILEAGE 2013 Toyota Camry Hybrid XLE sedan delivers impressive efficien ... Read More";
    expect(parseListing(t)).toMatchObject({ miles: 90_672 });
    // A real reading written that way still counts.
    expect(parseListing("2019 Honda Accord, mileage 2019 miles, $24,000").miles).toBe(2_019);
    expect(parseListing("2019 Honda Accord. Mileage: 45,000. $18,500").miles).toBe(45_000);
  });
});

describe("words after the miles and the price that aren't about them", () => {
  it.each(["88,000 miles: 3rd owner", "88,000 miles : 0 accidents", "88,000 miles: 2014 build", "88,000 miles: 1 owner", "88,000 miles: 2 previous owners", "88,000 miles: 2 keys"])("\"%s\" is 88,000 miles", (x) => {
    expect(parseListing(`2014 Toyota Camry LE $9,500\n${x}`)).toMatchObject({ price: 9_500, miles: 88_000 });
  });
  it("CA after a city is California, and CA$ alone is Canada", () => {
    expect(parseListing("2014 Toyota Camry LE\nRiverside, CA$9,500\n98,000 miles").price).toBe(9_500);
    expect(parseListing("2014 Toyota Camry LE\nCA$9,500\n98,000 miles").price).toBeNull();
  });
  it("a Canadian car isn't a price in Canadian dollars", () => {
    for (const x of ["$13,500\nCanadian car", "$13,500 Canadian vehicle", "$13,500 Canadian title"]) expect(parseListing(`2014 Toyota Camry LE\n${x}, 98,000 miles`).price, x).toBe(13_500);
    for (const x of ["$13,500 Canadian", "$13,500 Canadian dollars", "C$13,500"]) expect(parseListing(`2014 Toyota Camry LE\n${x}, 98,000 miles`).price, x).toBeNull();
  });
});
