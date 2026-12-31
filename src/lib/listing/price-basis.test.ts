import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { financeExample } from "./finance";
import { parseListing } from "./parse";
import { normalizeText } from "./text";
import { evaluateScamRules } from "@/lib/scam/rules";
import { dealerFee, priceWithFee } from "@/lib/format";

/**
 * The Dec 16 review's price cases. The Camry is a real Autotrader page's lines (supplied by Amogh); the Civics are the
 * review's fictional controls. Every surface reads the price from parseListing, so these pin the source of truth.
 */
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const CAMRY = fixture("autotrader-2016-camry-hybrid-xle.txt");
const FINANCE =
  "Estimated monthly payment of $214 based on a vehicle price of $14,876, 8.49% APR for 72 months, $2,975 down payment, and $12,086 amount financed. Total of all payments: $18,441, including $2,975 down payment.";

describe("Autotrader 2016 Camry Hybrid XLE: the price box", () => {
  const variants: [string, string][] = [
    ["as pasted", CAMRY],
    ["line breaks flattened", CAMRY.replace(/\s*\n\s*/g, " ")],
    ["similar cars removed", CAMRY.split("Check out similar styles from this dealer")[0]],
    ["headings repeated", CAMRY.replace("Build Your Offer", "Build Your Offer\nBuild Your Offer\nListing Price\nListing Price")],
  ];
  it.each(variants)("%s: $14,876 + $85 doc + $37 filing = $14,998, counted once", (_n, text) => {
    const l = parseListing(text);
    expect(l.price).toBe(14876);
    expect(l.docFee).toBe(122);
    expect(dealerFee(l)).toBe(122);
    expect(priceWithFee(l)).toBe("$14,998 ($14,876 + $122 dealer fee)");
  });
  it("reads the car, not the Corolla below it", () => {
    const l = parseListing(CAMRY);
    expect(l).toMatchObject({ year: 2016, make: "Toyota", model: "Camry", trim: "XLE", miles: 107886, vin: "4T1BD1FK1GU177442", sellerType: "dealer", accident: "reported" });
    expect(l.adHybrid).toBe(true);
  });
  it("without the amount financed, no financing gap is guessed", () => {
    const hits = evaluateScamRules({ text: CAMRY, listing: parseListing(CAMRY) }).hits.map((h) => h.id);
    expect(hits).not.toContain("finance-gap");
  });
  it("with the ad's financing example: $14,998 − $2,975 = $12,023, so $63 of the $12,086 financed is unexplained", () => {
    const text = CAMRY.replace("Finance Terms", `${FINANCE}\nFinance Terms`);
    const l = parseListing(text);
    expect(l.price).toBe(14876);
    const hit = evaluateScamRules({ text, listing: l }).hits.find((h) => h.id === "finance-gap");
    expect(hit?.title).toBe("The ad's loan example finances $63 more than expected after the down payment");
    expect(hit?.reason).toContain("$14,998 minus the $2,975 down is $12,023");
    const ex = financeExample(normalizeText(FINANCE), 14998);
    expect(ex).toMatchObject({ monthly: 214, apr: 8.49, months: 72, down: 2975, financed: 12086, totalPayments: 18441, gap: 63 });
  });
});

describe("The review's Civic controls (fictional ads)", () => {
  it("E: no down payment needed, $799 fee extra: $17,794 before tax and registration", () => {
    const l = parseListing(fixture("review-civic-E.txt"));
    expect(l.price).toBe(16995);
    expect(priceWithFee(l)).toBe("$17,794 ($16,995 + $799 dealer fee)");
    expect(l.unsure).toBeUndefined();
  });
  it("B: the price reflects $2,995 down: no cash price, the condition said", () => {
    const l = parseListing(fixture("review-civic-B.txt"));
    expect(l.price).toBeNull();
    expect(l.docFee).toBeNull();
    expect(l.unsure?.[0]).toMatchObject({ field: "price" });
    expect(String(l.unsure?.[0].values[0])).toContain("$16,995 only with $2,995 down");
    expect(String(l.unsure?.[0].values[0])).not.toContain("17,794");
  });
  it("F: the remaining balance after a required $2,995 down: $19,990 car, $20,789 with the fee, and the $18,995 'was' conflicts", () => {
    const l = parseListing(fixture("review-civic-F.txt"));
    expect(l.price).toBeNull();
    const said = String(l.unsure?.[0].values[0]);
    expect(said).toContain("$19,990 for the car");
    expect(said).toContain("$20,789 with the $799 fee before tax and registration");
    expect(said).toContain("more than the $18,995 it says it was");
  });
  it("financing-only and trade-in prices aren't cash prices either", () => {
    expect(parseListing("2019 Honda Accord LX $18,500 52,000 miles. Price requires dealer financing.").price).toBeNull();
    expect(parseListing("2019 Honda Accord LX $18,500 52,000 miles. Price includes a trade-in.").price).toBeNull();
    expect(parseListing("2019 Honda Accord LX $18,500 52,000 miles. Financing available.").price).toBe(18500);
  });
});

describe("The review's RAV4 (case D): a very low price on a recent car", () => {
  const D = "2023 Toyota RAV4 XLE AWD\nPrice $3,200\n18,500 miles\nPrivate seller. Newark NJ. Runs perfectly, clean title, no accidents. Selling because we bought a bigger SUV.";
  const now = new Date("2026-12-16T12:00:00Z");
  it("S13: asks whether $3,200 is the full price, with no made-up value and no fraud claim", () => {
    const hits = evaluateScamRules({ text: D, listing: parseListing(D), now }).hits;
    const h = hits.find((x) => x.id === "price-whole");
    expect(h).toMatchObject({ action: "flag", title: "Is $3,200 the full price?" });
    expect(h?.reason).not.toMatch(/scam|\d+% below/);
    expect(evaluateScamRules({ text: "2012 Toyota Camry LE $3,200 190,000 miles", listing: parseListing("2012 Toyota Camry LE $3,200 190,000 miles"), now }).hits.map((x) => x.id)).not.toContain("price-whole");
  });
  it("S14: 87% below a KBB value the buyer typed is named as theirs and never a scam stop by itself", () => {
    const hits = evaluateScamRules({ text: D, listing: parseListing(D), now, valuePct: 0.87, valueBasis: "the KBB value you quoted" }).hits;
    expect(hits.map((x) => x.id)).not.toContain("too-good-plus-flags");
    const h = hits.find((x) => x.id === "too-good");
    expect(h?.reason).toContain("87% below the KBB value you quoted");
    expect(h?.reason).not.toMatch(/market|VIN/);
    // The same gap against the market (a price check) with a missing VIN is still the scam combination.
    expect(evaluateScamRules({ text: D, listing: parseListing(D), now, valuePct: 0.87 }).hits.map((x) => x.id)).toContain("too-good-plus-flags");
  });
});

describe("a dealer page's own sums and crossed-out prices (Dec 30, 2026)", () => {
  const sum = (over = "") =>
    `2013 Toyota Camry Hybrid\n152,230 mi\n$8,500\n${over}Vehicle price\ntaxable\n$8,500.00\nFlorida title fee\nnot taxed\n$75.00\nRegistration - new plate\nincludes the $225 initial registration fee\n$289.85\nFlorida state sales tax (6%)\n6% of $8,500.00\n$510.00\nOut-the-door price\t$9,374.85`;
  it("the out-the-door total is the same price with the state's money on top", () => {
    expect(parseListing(sum()).price).toBe(8500);
  });
  it("a total its lines don't add up to stays a question", () => {
    expect(parseListing(sum().replace("$289.85", "$189.85"))).toMatchObject({ price: null });
  });
  it("another price higher on the page isn't settled by the sum", () => {
    expect(parseListing(sum("Sale price $9,100\n")).price).toBeNull();
  });
  it("a dealer fee inside the sum is still read as a dealer fee", () => {
    const withFee = sum().replace("Florida title fee", "Dealer doc fee $499.00\nFlorida title fee").replace("$9,374.85", "$9,873.85");
    expect(parseListing(withFee)).toMatchObject({ price: 8500, docFee: 499 });
  });
  it("an old price printed right before today's is not a second price", () => {
    expect(parseListing("2017 Honda Accord Hybrid\nPrice\n$9,995\nVehicle Price $10,995 $9,995\n192,910 miles").price).toBe(9995);
  });
  it("today's price must be printed by itself too, with no condition on it", () => {
    expect(parseListing("2017 Honda Accord Hybrid\nPrice\n$9,995\nVehicle Price $10,995 $9,995 with financing\n192,910 miles").price).not.toBe(9995);
    expect(parseListing("2017 Honda Accord Hybrid\nPrice\n$9,995\nVehicle Price $10,995\n192,910 miles").price).toBeNull();
  });
});
