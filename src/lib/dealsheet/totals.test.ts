/**
 * NIGHT-02 (overnight brief, Dec 17): a subtotal must never read like a final price. The /deal example's arithmetic
 * in whole cents; "Target before tax" with the unknowns listed when tax isn't known; the printed total, the total the
 * lines give and the target kept apart; and the "up to" figure split into the price, optional products and the loan,
 * so finance money (spread over 72 months) is never added to cash off the price. Synthetic papers only.
 */
import { describe, expect, it } from "vitest";
import { checkDealSheet, type AdFacts } from "./check";
import { EXAMPLES } from "./example";
import { monthlyPayment } from "./loan";
import { negotiationPlan } from "./negotiate";
import { parseDealSheet } from "./parse";

const AD: AdFacts = { ...EXAMPLES.used.ad, sellerType: "dealer" };
const run = (text: string, ad: AdFacts | null = AD, state: "NJ" | null = "NJ", myAprPct: number | null = null) => {
  const sheet = parseDealSheet(text);
  const check = checkDealSheet({ sheet, ad, state, modelYear: 2021, myAprPct });
  return { sheet, check, plan: negotiationPlan({ sheet, check, ad, state, modelYear: 2021, myAprPct }) };
};
const RAV4 = EXAMPLES.used.paper;
const FIT = RAV4.replace("2021 Toyota RAV4 XLE", "2019 Honda Fit")
  .replace("Vehicle Price $21,998.00", "Vehicle Price $19,998.00")
  .replace("Total Price $26,635.71", "Total Price $24,635.71")
  .replace("Balance Due $23,635.71", "Balance Due $21,635.71");

describe("the example's arithmetic, in whole cents", () => {
  it("$21,998 + 799 + 399 + 199 + 1,295 + 310 + 1,635.71 = $26,635.71; the add-ons are $1,893; without them $23,107 before tax", () => {
    const { plan } = run(RAV4);
    expect(plan.paper.printed).toBe(26635.71);
    expect(plan.paper.calculated).toBe(26635.71);
    expect(plan.paper.tax).toBe(1635.71);
    expect(plan.paper.refused).toBe(1893);
    expect(plan.paper.withoutRefusedBeforeTax).toBe(23107);
    // The down payment is the buyer's money, never taken off the price.
    expect(plan.paper.calculated).not.toBe(23635.71);
  });

  it("the edited Fit: $21,107 before tax, said as a target before tax with the tax listed as unknown", () => {
    const { plan } = run(FIT);
    expect(plan.paper.printed).toBe(24635.71);
    expect(plan.paper.withoutRefusedBeforeTax).toBe(21107);
    expect(plan.target).toBe(21107);
    expect(plan.taxKnown).toBe(false);
    expect(plan.label).toBe("Target before tax, with every add-on refused");
    // Its $1,635.71 was worked out on another price: it isn't reused on the new one.
    expect(plan.unknowns.join(" ")).toMatch(/Sales tax/);
    expect(plan.unknowns.join(" ")).toContain("$1,635.71");
    expect(plan.parts.find((p) => p.label === "Tax")?.amount ?? null).toBeNull();
    expect(plan.message).not.toMatch(/\$21,107 out the door/);
    expect(plan.message).toContain("$21,107 before tax");
    expect(plan.steps.join(" ")).not.toMatch(/\$21,107 (plus tax )?out the door/);
  });

  it("the original example: tax checked against New Jersey's rate, so the target is out the door and nothing is unknown", () => {
    const { plan } = run(RAV4);
    expect(plan.taxKnown).toBe(true);
    expect(plan.unknowns).toEqual([]);
    expect(plan.label).toBe("Out-the-door price to ask for, with every add-on refused");
  });

  it("a paper with no tax line and no state: before tax, both unknowns listed, and never called out the door", () => {
    const { plan } = run("Vehicle Price $18,000.00\nDoc Fee $499.00\nTotal $18,499.00", null, null);
    expect(plan.target).toBe(18499);
    expect(plan.taxKnown).toBe(false);
    expect(plan.unknowns).toEqual(["Sales tax: not on this paper.", "Title and registration: not on this paper."]);
    expect(plan.message).not.toMatch(/out the door/);
    expect(plan.plusTax).toBe(true);
  });

  it("a printed total that the lines don't reach is shown apart from what they add up to", () => {
    const { plan } = run("Vehicle Price $18,000.00\nDoc Fee $499.00\nTitle & Registration $210.00\nSales Tax $1,240.00\nTotal $20,449.00", null, null);
    expect(plan.paper.printed).toBe(20449);
    expect(plan.paper.calculated).toBe(19949);
  });
});

describe("'Up to $X to take off': no double counting, finance kept apart", () => {
  it("the example's $5,253 was $2,593 off the price plus $2,659.68 over a 72-month loan: shown apart, with the math", () => {
    const { check } = run(RAV4);
    expect(check.takeOff.price).toBe(700);
    expect(check.takeOff.optional).toBe(1893);
    expect(check.takeOff.finance).toBe(2659.68);
    expect(check.takeOff.upTo).toBe(2593);
    expect(check.takeOff.math).toBe("$700 price above the ad + $1,893 in add-ons to refuse");
    expect(check.summary).toContain("up to $2,593 to take off the price");
    expect(check.summary).toContain("$2,660 more over the loan");
    expect(check.summary).not.toContain("$5,253");
    // Every line is counted once.
    const whats = check.hidden.map((h) => h.what);
    expect(new Set(whats).size).toBe(whats.length);
    expect(check.hidden.every((h) => h.group != null)).toBe(true);
  });

  it("your own rate's interest saving is finance too, never added to the price", () => {
    const { check } = run(RAV4, AD, "NJ", 5.9);
    expect(check.takeOff.upTo).toBe(2593);
    expect(check.takeOff.finance).toBeGreaterThan(2659.68);
  });

  it("zero APR: a payment that matches is right, nothing on the loan to take off", () => {
    const principal = 20000;
    const p = monthlyPayment(principal, 0, 60);
    expect(p).toBe(333.33);
    const { check } = run(`Vehicle Price $20,000.00\nTotal Price $20,000.00\nAmount Financed $20,000.00\nAnnual Percentage Rate 0.00%\nTerm 60 months\nMonthly Payment $333.33\nTotal of Payments $19,999.80`, null, null);
    expect(check.loan?.verdict).toBe("right");
    expect(check.takeOff.finance).toBe(0);
  });

  it("zero APR with a payment above the math: the excess is finance, not price", () => {
    const { check } = run(`Vehicle Price $20,000.00\nTotal Price $20,000.00\nAmount Financed $20,000.00\nAnnual Percentage Rate 0.00%\nTerm 60 months\nMonthly Payment $358.33\nTotal of Payments $21,499.80`, null, null);
    expect(check.loan?.verdict).toBe("wrong");
    expect(check.takeOff.price).toBe(0);
    expect(check.takeOff.finance).toBe(1500);
    expect(check.takeOff.upTo).toBe(0);
  });

  it("no APR on the paper: the loan isn't checked and nothing is guessed", () => {
    const { check, plan } = run("Vehicle Price $20,000.00\nVIN Etching $299.00\nTotal Price $20,299.00\nAmount Financed $20,299.00\nTerm 60 months\nMonthly Payment $400.00", null, null);
    expect(check.loan).toBeNull();
    expect(check.takeOff).toMatchObject({ price: 0, optional: 299, finance: 0, upTo: 299 });
    expect(plan.taxKnown).toBe(false);
  });
});
