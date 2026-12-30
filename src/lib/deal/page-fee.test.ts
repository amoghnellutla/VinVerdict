import { describe, expect, it } from "vitest";
import { feeOnPage, pageFee, pagePrices, readFee } from "./page-fee";

const CALCULATOR = "The total loan amount includes your down payment and trade-in value. Figures exclude taxes, title, registration, and dealer fees unless otherwise noted.";
const amount = (t: string) => pageFee(`${t}\n${CALCULATOR}`)?.amount ?? null;

describe("a dealer page's own words about its fee (the wordings of real pages, 2026-12-25)", () => {
  it("a stated amount", () => {
    expect(amount("Disclaimer: All vehicle purchases are subject to a standard $99 documentation fee. This fee applies to every vehicle.")).toBe(99);
    expect(amount("Pricing. Sparks charges a documentation fee, currently $495, which is not included in the advertised price.")).toBe(495);
    expect(amount("Dealer Doc Fee: $1,199")).toBe(1_199);
  });
  it("an amount by state is the car's own state's, or nothing", () => {
    const f = pageFee("The processing fee in Virginia is $999 and in Maryland is $500 (not required by law).");
    expect(feeOnPage(f, [], { price: 11_966, state: "VA" })).toEqual({ amount: 999 });
    expect(feeOnPage(f, [], { price: 11_966, state: "MD" })).toEqual({ amount: 500 });
    expect(feeOnPage(f, [], { price: 11_966, state: "NC" })).toBeNull();
    expect(feeOnPage(f, [], { price: 11_966, state: null })).toBeNull();
  });
  it("included, only while the page asks the car's price", () => {
    for (const t of ["LISTING PRICE INCLUDES ALL DEALER FEES. SALES TAX IS ADDITIONAL TO THE LISTING PRICE.", "$200 dealer doc fee is included in the price! Vehicle does have hail damage as pictured.", "$895 doc fee included in the price."]) {
      const f = pageFee(`$10,950\n${t}\n${CALCULATOR}`);
      expect(f).toMatchObject({ included: true, amount: null });
      expect(feeOnPage(f, pagePrices("Now $10,950"), { price: 10_950, state: "CO" })).toEqual({ included: true });
      expect(feeOnPage(f, pagePrices("Now $10,950"), { price: 9_950, state: "CO" })).toBeNull();
    }
  });
  it("a fee that isn't in the price stays on top", () => {
    for (const t of ["$895 doc fee not included in the price.", "Price plus $895 doc fee.", "Price shown without $895 doc fee included.", "Total with $895 doc fee included.", "Neither tax nor $895 doc fee included.", "No $895 doc fee included.", "Sale price is before the $895 doc fee is included.", "Sale price is before the $895 doc fee is included in the price.", "Price shown without doc fee of $895 included."]) expect(amount(t)).toBe(895);
  });
  it("anything unclear stays unknown", () => {
    for (const t of [
      "", "Price does not include tax, title, registration and dealer document fees.", "Prices include all dealer fees unless financed elsewhere.",
      "Dealer document fees may vary up to $899.", "A $75 processing fee applies to your loan application.", "$399 delivery and processing charge for shipped cars.",
      "Doc fee $199.\nA documentation fee of $499 is added to every sale.", "Price includes all dealer fees.\nA $499 documentation fee is added at signing.", "Doc fee $25", "Documentation fee $12,900",
    ]) expect(pageFee(`${t}\n${CALCULATOR}`), t).toBeNull();
  });
  it("another car's fee words, under \"Similar vehicles\", aren't this car's", () => {
    expect(pageFee(`${"2015 Honda Accord Hybrid, one owner. ".repeat(8)}\nSimilar vehicles\nPrice includes all dealer fees.`)).toBeNull();
  });
});

describe("a fee first on the list of what the price leaves out", () => {
  it("stands alone when the rest is about other things", () => {
    expect(readFee("Prices do not include $399.00 dealer documentation fee, charges for sales tax if you are Tennessee resident, tag fees.")).toMatchObject({ kind: "amount", amount: 399 });
  });
  it.each([
    "Prices do not include $799 dealer fee, $999 in Florida.",
    "Price does not include $499 doc fee, Maryland residents pay $300.",
    "Price does not include $499 doc fee, Maryland residents only.",
    "Prices do not include $499 dealer fee, $299 dealer processing fee, tax, title.",
    "Prices do not include $399 doc fee, up to $899 in other states.",
    "Prices do not include $499 doc fee, which varies by state.",
    "Price does not include $499 dealer doc fee, waived this month.",
  ])("isn't settled when the rest says more about the fee: %s", (t) => {
    expect(readFee(t).kind).not.toBe("amount");
  });
});
