import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pageParts } from "@/lib/evidence/page-parts";
import { parseListing } from "@/lib/listing/parse";
import { evaluateScamRules } from "@/lib/scam/rules";
import { classifyListingPage } from "@/lib/searches/listed";
import { cardToCar } from "./collect";

/** Pages the Dec 27 13:51 run's cars were on, opened one by one. */
describe("opened pages (Dec 27)", () => {
  it("an opened Autolist page reads as its own car, with the other matches left out", () => {
    const t = readFileSync("src/lib/listing/corpus/cases/91-autolist-other-great-matches.txt", "utf8");
    expect(cardToCar({ u: "https://www.autolist.com/listings/1HGCR6F55FA002307", t }, "autolist.com")).toMatchObject({ year: 2015, model: "Accord", price: 8_900, miles: 190_720, city: "Springfield", state: "MO", vin: "1HGCR6F55FA002307" });
    const { main, rest } = pageParts(t);
    expect(main).toContain("190,720 miles");
    expect(main).not.toContain("$25,616");
    expect(rest).toContain("$25,616");
  });
  it("a dealer who won't send the Carfax is said", () => {
    const text = "2015 Honda Accord Hybrid Touring\n$8,849\n191,807 miles\n(CARFAX IS ONLY AVAILABLE AT OUR DEALERSHIP, WE ARE UNABLE TO PROVIDE IT OVER THE PHONE OR THROUGH EMAIL)";
    expect(evaluateScamRules({ text, listing: parseListing(text) }).hits.map((h) => h.id)).toContain("carfax-withheld");
  });
  it("a Craigslist ad answering 410 is gone", () => {
    const url = "https://cnj.craigslist.org/cto/8004621987.html";
    expect(classifyListingPage({ url, status: 410, final: url }).state).toBe("gone");
  });
});
