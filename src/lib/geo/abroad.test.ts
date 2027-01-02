import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import { hybridFrom } from "@/lib/deal/market";
import { marketRow } from "@/lib/market/rows";
import { whyNotProfile } from "@/lib/profile/card";
import { keepPageReads, whyNot, type SearchInput } from "@/lib/searches/match";
import { abroadText } from "./abroad";

const camry = { name: "x", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip: "08540" } as unknown as SearchInput;
const cl = (t: string) => cardToCar({ u: "https://www.craigslist.org/view/d/a/b", t }, "www.craigslist.org")!;

describe("a car for sale outside the United States", () => {
  // Real cards of the run of 2027-01-02, 7 AM.
  it("is never a match, on a card or a page, nor a price to compare with", () => {
    for (const t of ["2014 Toyota Camry XLE Hybrid\n$13,888\n333 North Road, Coquitlam B.C.", "2014 Toyota Camry XLE Hybrid\n$13,888\nCoquitlam, BC\n333 North Road"]) {
      const c = cl(t);
      expect(whyNot(c, camry), t).toBe("abroad");
      expect(whyNotProfile(c, t), t).toBe("abroad");
      expect(marketRow(c, "craigslist"), t).toBeNull();
    }
    const fb = cardToCar({ u: "https://www.facebook.com/marketplace/item/1/", t: "$9,000\n2014 Toyota Camry Hybrid LE\nSurrey, BC\n90K miles" }, "www.facebook.com")!;
    expect(whyNot(fb, camry)).toBe("abroad");
  });
  it("is told from a US town of the same name", () => {
    for (const t of ["Vancouver, WA", "Ontario, CA", "Montreal", "Richmond", "333 North Road", "Listed 2 days ago in Toronto, OH", "B.C. Motors", "Toyota Camry, ON SALE", "Delaware, ON the way"]) expect(abroadText(t), t).toBe(false);
    const c = cl("2014 Toyota Camry XLE Hybrid\n$13,888\nVancouver, WA\nnear Coquitlam B.C.");
    expect([whyNot(c, camry), c.city, c.state]).toEqual([null, "Vancouver", "WA"]);
    for (const t of ["Listed 3 days ago in Windsor, ON", "5511 Kingsway, Burnaby BC V5H 2A9", "Montréal, QC"]) expect(abroadText(t), t).toBe(true);
  });
});

describe("where a Craigslist car is sold", () => {
  const u = "https://www.craigslist.org/view/d/a/b";
  const card = cl("2021 Toyota Camry Hybrid SE\n$16,500\nSanta Ana, CA");
  const page = { ...cl(`2021 Toyota Camry Hybrid SE - $16,500\n2021 Toyota Camry Hybrid SE\nodometer:\n137,192\n${"Runs great. ".repeat(60)}`), adText: "page", lat: 33.7, lng: -117.8 };
  const after = (was: typeof card, now: typeof card) => keepPageReads([{ url: u, vin: null, car: now }], [{ url: u, car: was }])[0].car;
  it("stays known when its page is opened, and after the next card", () => {
    expect(page.state).toBeNull();
    const opened = after(card, page);
    expect(opened).toMatchObject({ city: "Santa Ana", state: "CA", lat: 33.7 });
    expect(after(opened, card)).toMatchObject({ city: "Santa Ana", state: "CA", lat: 33.7, lng: -117.8 });
  });
  it("a place in the US clears an earlier reading that it was abroad", () => {
    expect(after({ ...card, state: null, adSays: "abroad" }, card).adSays).toBeUndefined();
    expect(after({ ...card, state: null, adSays: "abroad" }, { ...card, state: null }).adSays).toBe("abroad");
  });
});

describe("words that say a car is no hybrid", () => {
  it("make it a gasoline car", () => {
    expect(whyNot(cl("Toyota Camry 2019 L sedan Non-Hybrid\n$13,500\nPass Christian, MS"), camry)).toBe("powertrain");
    for (const t of ["2019 Camry non hybrid", "2019 Camry LE (not a hybrid)", "Camry, isn't hybrid"]) expect(hybridFrom(t), t).toBe(false);
  });
  it("but a hybrid stays one", () => {
    for (const t of ["2019 Camry Hybrid", "2019 Camry Hybrid, non hybrid battery issues", "2019 Camry Hybrid LE, not hybrid plug in"]) expect(hybridFrom(t), t).toBe(true);
    expect(whyNot(cl("2019 Toyota Camry Hybrid LE\n$13,500\nReno, NV"), camry)).toBeNull();
  });
});
