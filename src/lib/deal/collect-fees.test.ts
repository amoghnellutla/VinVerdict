import { describe, expect, it } from "vitest";
import { carOfCard } from "./cards";
import { cardToCar, pageWordsFixed } from "./collect";

/** An opened CarGurus page (audit of the Dec 25 runs), the similar cars it ends with included. */
const page = (fee: string) =>
  ["Skip to content", "Save this listing", "2015 Honda Accord Hybrid Sedan", "$9,995", fee, "136,120 miles", "VIN: 1HGCR6F34FA000112", "Example Motors", "Toledo, OH",
    "Contact the dealer to check availability and more.", "Similar cars to consider", "2024 Honda Accord Sport", "25,493 miles", "Great Deal", "$24,728", "Price includes fees", "Norwalk, OH",
    "2021 Honda Accord EX", "134,493 miles", "Great Deal", "$16,658", "Price includes fees", "Toledo, OH", ...Array.from({ length: 12 }, (_, i) => `More about this site, line ${i + 1} of its footer text`)].join("\n");
const u = "https://www.cargurus.com/Cars/listing/1";

describe("an opened page's fees are this car's, never a similar car's", () => {
  it("\"Fees not disclosed\" stays unknown", () => {
    const c = cardToCar({ u, t: page("Fees not disclosed") }, "www.cargurus.com")!;
    expect(c).toMatchObject({ price: 9_995, miles: 136_120, hybrid: true, feesIncluded: null });
    expect(c.adText).not.toContain("Similar cars");
  });
  it("\"Price includes fees\" on the car itself counts", () => {
    expect(cardToCar({ u, t: page("Price includes fees") }, "www.cargurus.com")!.feesIncluded).toBe(true);
  });
  it("cars already saved: a similar car's fee words are dropped, and the car's own come back while its price is the page's", () => {
    const saved = { ...cardToCar({ u, t: page("Fees not disclosed") }, "www.cargurus.com")!, adText: page("Fees not disclosed") };
    expect(pageWordsFixed({ ...saved, feesIncluded: true }, u).feesIncluded).toBeNull();
    const own = { ...saved, adText: page("Price includes fees"), feesIncluded: null };
    expect(pageWordsFixed(own, u).feesIncluded).toBe(true);
    expect(pageWordsFixed({ ...own, price: 9_495 }, u).feesIncluded).toBeNull();
    // An older reading took the out-the-door price's fees for the asking price's (2026-12-27).
    expect(pageWordsFixed({ ...saved, adText: page("Out the door price includes all dealer fees"), feesIncluded: true }, u).feesIncluded).toBeNull();
  });
});

describe("a sentence that says the fee is in the price", () => {
  const page = (line: string) => ["2019 Toyota Camry Hybrid XLE", "Used · 88,940 mi", "Advertised price $14,200", line, "Shore Road Autos - Brick, NJ", "VIN: 4T1B31HK3KU589144"].join("\n");
  const read = (line: string) => carOfCard({ u: "https://www.truecar.com/used-cars-for-sale/listing/4T1B31HK3KU589144/2019-toyota-camry/", t: page(line), g: null })!;
  it("counts it once: included, and no fee on top", () => {
    const c = read("The advertised price includes the $895 dealer documentation fee.");
    expect([c.feesIncluded, c.fee]).toEqual([true, { amount: 0, source: "included" }]);
  });
  it.each(["Out-the-door price includes the $895 dealer documentation fee.", "$895 doc fee included in the total price.", "Total: $15,095, doc fee $895 included.", "Out-the-door price includes all dealer fees"])("in the total isn't in the asking price: %s", (line) => {
    const c = read(line);
    expect(c.feesIncluded).toBeNull();
    expect(c.fee?.source).not.toBe("included");
  });
  it("a mandatory fee left out of it is on top", () => {
    const c = read("Advertised price does not include the mandatory dealer documentation fee of $895.");
    expect([c.feesIncluded, c.fee?.amount]).toEqual([null, 895]);
  });
});

describe("a price box that adds up", () => {
  const read = (u: string, ...lines: string[]) => cardToCar({ u, t: ["2014 Toyota Camry LE", ...lines, "98,000 miles"].join("\n") }, "x")!;
  const DEALER = "https://dealer.example/used/1";
  it("isn't the asking price when it starts from another number (what a private seller paid)", () => {
    const fb = read("https://www.facebook.com/marketplace/item/1", "$7,500", "Listed a day ago in Edison, NJ", "Purchase price $6,000 new engine $2,500 total $8,500");
    expect([fb.price, fb.feesIncluded]).toEqual([7_500, null]);
    const cl = cardToCar({ u: "https://nj.craigslist.org/cto/1.html", t: "2014 Toyota Camry LE - $7,500 (edison)\n98,000 miles\nPurchase price $6,000 new engine $2,500 total $8,500 invested" }, "x")!;
    expect([cl.price, cl.feesIncluded]).toEqual([7_500, null]);
  });
  it("without the dealer's fee in it, doesn't hide the one the page says is on top", () => {
    const c = read(DEALER, "Price $14,000", "Electronic Filing Fee + $37", "Total Price $14,037", "Price does not include $899 dealer documentation fee, tax, title and tags.");
    expect([c.price, c.feesIncluded, c.fee?.amount]).toEqual([14_037, null, 899]);
    const open = read(DEALER, "Price $14,000", "Window Etch + $199", "Total Price $14,199", "Advertised prices exclude dealer documentation fee.");
    expect([open.price, open.feesIncluded]).toEqual([14_199, null]);
    expect(open.priceTerms?.feeOpen).toBeTruthy();
  });
  it("with the dealer's fee in it, has it included once", () => {
    const c = read(DEALER, "Price $14,000", "Doc Fee + $899", "Total Price $14,899", "Price excludes $899 dealer doc fee.");
    expect([c.price, c.feesIncluded, c.fee]).toEqual([14_899, true, undefined]);
  });
});
