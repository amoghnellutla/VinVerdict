import { describe, expect, it } from "vitest";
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
  });
});
