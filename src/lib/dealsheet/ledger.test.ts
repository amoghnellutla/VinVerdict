import { describe, expect, it } from "vitest";
import { applyTold, type Told } from "@/lib/assistant/apply";
import { factsFromSentence } from "@/lib/assistant/facts";
import type { Analysis } from "@/lib/analyze";
import { parseListing } from "@/lib/listing/parse";
import { addPaperwork, addSellerQuote, adLedger, changeText, dealLedger, usdCents } from "./ledger";
import { parseDealSheet } from "./parse";

// The master brief's Civic (§3B, VV-078).
const CIVIC = `2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
$249/mo for 72 months
$2,995 down payment
Was $18,995
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
Mandatory dealer-installed protection package $1,495 not included in advertised price.`;
const TERMS = parseListing(CIVIC).priceTerms!;
const offline = (text: string) => ({ text, listing: parseListing(text), vinCheck: null, decoded: null, vehicle: null, recalls: null, ratings: null, complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-17", fuel: null, notices: [] }) as unknown as Analysis;
const said = (reply: string): Told[] => [{ id: "t0", label: "Seller said", reply, facts: factsFromSentence(reply) }];

const PAPER = parseDealSheet("Vehicle Price $19,990.00\nDocumentation Fee $799.00\nPaint Protection $995.00\nDown Payment $2,995.00");

describe("the price ledger (brief §3B)", () => {
  it("the ad implies $22,284 before tax, with tax and registration unknown, not guessed", () => {
    const l = adLedger(TERMS);
    const [ad] = l.scenarios;
    expect(ad.beforeTax).toBe(2_228_400);
    expect(usdCents(ad.beforeTax!)).toBe("$22,284");
    expect(ad.taxes).toBeNull();
    expect(ad.registration).toBeNull();
    expect(l.lines.find((x) => x.bucket === "tax")).toMatchObject({ cents: null, confidence: "unknown" });
    expect(l.lines.map((x) => [x.label, x.cents, x.requirement])).toContainEqual(["protection package", 149_500, "required"]);
    expect(l.lines.every((x) => x.doc === "ad" && x.supersededBy == null)).toBe(true);
  });

  it("the seller removing the $1,495 package gives a separate $20,789 scenario; the ad's line is superseded, not deleted", () => {
    const l = addSellerQuote(adLedger(TERMS), [1_495], { date: "2026-12-17" });
    expect(l.scenarios.map((s) => [s.kind, s.beforeTax])).toEqual([["ad", 2_228_400], ["seller", 2_078_900]]);
    const pkg = l.lines.find((x) => x.doc === "ad" && x.label === "protection package")!;
    expect(pkg.supersededBy).toBe("seller-1-0");
    expect(l.lines.find((x) => x.id === "seller-1-0")).toMatchObject({ requirement: "removed", charged: false, confidence: "seller", date: "2026-12-17" });
    expect(l.scenarios[1].unresolved).toEqual(["The $1,495 protection package's removal is seller-reported: get it in writing."]);
    const change = changeText(l.scenarios[1], l.scenarios[0])!;
    expect(change).toBe("$1,495 lower than the ad's figure");
    expect(change).not.toMatch(/sav/i);
  });

  it("paperwork adding a $995 product gives a third scenario, $21,784, with its requirement unresolved", () => {
    const l = addPaperwork(addSellerQuote(adLedger(TERMS), [1_495]), PAPER, { date: "2026-12-18" });
    expect(l.scenarios.map((s) => [s.kind, s.beforeTax])).toEqual([["ad", 2_228_400], ["seller", 2_078_900], ["paperwork", 2_178_400]]);
    const paper = l.scenarios[2];
    expect(paper.unresolved.some((u) => /^Ask whether the \$995 .+ is required: it's charged on the paperwork/.test(u))).toBe(true);
    // The down payment on the paper is a payment toward the total, not a discount.
    expect(paper.deposit).toBe(299_500);
    expect(paper.taxes).toBeNull();
    expect(changeText(paper, l.scenarios[1])).toBe("$995 higher than the seller's quote");
    // The three documents stay apart: each line keeps its own document, and the ad's price lines point at the paper's.
    expect(new Set(l.lines.map((x) => x.doc))).toEqual(new Set(["ad", "seller-1", "paper-1"]));
    expect(l.lines.filter((x) => x.doc === "ad" && x.bucket === "vehicle").every((x) => x.supersededBy === "paper-1-0")).toBe(true);
    // A whole paper without the package confirms its removal: no longer only the seller's word.
    expect(paper.unresolved.some((u) => /seller-reported/.test(u))).toBe(false);
  });

  it("a paper quoting only the product adds it to what the ad and seller said", () => {
    const l = addPaperwork(addSellerQuote(adLedger(TERMS), [1_495]), parseDealSheet("Paint Protection $995.00"));
    expect(l.scenarios[2].beforeTax).toBe(2_178_400);
    expect(l.scenarios[2].unresolved.some((u) => /seller-reported/.test(u))).toBe(true);
  });

  it("the package back on the paper after the seller removed it is asked about, and a declined line isn't charged", () => {
    const back = addPaperwork(addSellerQuote(adLedger(TERMS), [1_495]), parseDealSheet("Vehicle Price $19,990.00\nDoc Fee $799.00\nProtection Package $1,495.00"));
    const line = back.lines.find((x) => x.doc === "paper-1" && x.cents === 149_500)!;
    expect(line).toMatchObject({ requirement: "unclear", charged: true });
    expect(line.note).toMatch(/seller said it was removed/);
    expect(back.scenarios[2].beforeTax).toBe(2_228_400);
    const declined = addPaperwork(adLedger(TERMS), parseDealSheet("Vehicle Price $19,990.00\nDoc Fee $799.00\nGAP Insurance $695.00 Declined"));
    expect(declined.lines.find((x) => x.doc === "paper-1" && x.bucket === "product")).toMatchObject({ requirement: "declined", charged: false });
    expect(declined.scenarios[1].beforeTax).toBe(2_078_900);
  });

  it("dealLedger follows PriceTerms as applyTold leaves it after the seller's message", () => {
    const terms = applyTold(offline(CIVIC), said("We removed the $1,495 protection package.")).listing.priceTerms!;
    expect(dealLedger(terms, null).scenarios.map((s) => s.beforeTax)).toEqual([2_228_400, 2_078_900]);
    expect(dealLedger(terms, PAPER).scenarios.map((s) => s.beforeTax)).toEqual([2_228_400, 2_078_900, 2_178_400]);
    expect(dealLedger(TERMS, null).scenarios).toHaveLength(1);
  });
});
