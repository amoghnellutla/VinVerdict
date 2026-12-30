import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { parseListing } from "@/lib/listing/parse";
import { checkText } from "./check-text";

const car = (o: Partial<MarketCar> = {}): MarketCar => ({
  id: "x", source: "you", vin: "4T1BD1FK0DU091227", year: 2013, make: "Toyota", model: "Camry", trim: "Hybrid XLE", hybrid: true, price: 14_111, miles: 50_000,
  feesIncluded: null, color: null, dealer: "A Dealer", city: "Edison", state: "NJ", lat: null, lng: null, url: "https://www.truecar.com/used-cars-for-sale/listing/1/", carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: null, seller: "dealer", ...o,
});
const r = (c: MarketCar) => ({ car: c, price: c.price, url: c.url! });

describe("the check's listing text carries what the site states (live audit 2026-12-11)", () => {
  it("a site-stated clean title and no accidents are read by the check, as the listing's claims", () => {
    const t = checkText(r(car({ cleanTitle: true, accident: "none" })));
    expect(t).toMatch(/^Clean title$/m);
    const read = parseListing(t);
    expect(read.titleStatus).toBe("clean");
    expect(read.accident).toBe("none");
  });
  it("an accident on record is said", () => {
    expect(parseListing(checkText(r(car({ accident: "reported" })))).accident).toBe("reported");
  });
  it("nothing stated adds nothing", () => {
    expect(checkText(r(car()))).not.toMatch(/title|accident/i);
  });
  it("the seller's own words come first and aren't repeated", () => {
    const t = checkText(r(car({ cleanTitle: true, accident: "none", adText: "2013 Camry Hybrid, clean title, no accidents" })));
    expect(t).toBe("2013 Camry Hybrid, clean title, no accidents\nVIN 4T1BD1FK0DU091227");
    expect(checkText(r(car({ vin: null, cleanTitle: true, adText: "2013 Camry Hybrid XLE" })))).toBe("2013 Camry Hybrid XLE\nClean title");
  });
  it("a VIN saved with the listing is checked, though neither its card nor its words name one", () => {
    const known = { ...r(car({ vin: null })), vin: "4T1BD1FK0DU091227" };
    expect(parseListing(checkText(known)).vin).toBe("4T1BD1FK0DU091227");
    expect(parseListing(checkText({ ...known, car: car({ vin: null, adText: "2013 Toyota Camry Hybrid LE\n$7,500\n132,023 miles" }) })).vin).toBe("4T1BD1FK0DU091227");
    // The ad's own VIN, even a mistyped one, is never joined by another.
    expect(checkText({ ...known, car: car({ vin: null, adText: "2013 Camry Hybrid VIN 4T1BD1FK9DU091227" }) })).not.toContain("4T1BD1FK0DU091227");
  });
});
