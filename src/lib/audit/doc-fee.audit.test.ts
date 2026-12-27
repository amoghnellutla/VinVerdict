/**
 * The pasted check's dealer fee, through parseListing, on the 50 wordings labelled for the shared reader
 * (lib/deal/fee-cases.fixture). With its own reader it got 24 of them wrong on 2026-12-26: "$1,295" gave 1, a range its
 * low end, a loan's "72 months" 72. An unclear fee, or one already in the price, is null: nothing to add.
 */
import { describe, expect, it } from "vitest";
import { FEE_CASES, HELD_OUT, OWN, type FeeCase } from "@/lib/deal/fee-cases.fixture";
import { readFee } from "@/lib/deal/page-fee";
import { readPriceTerms } from "@/lib/deal/price-terms";
import { parseListing } from "@/lib/listing/parse";
import { vinCheckDigit } from "@/lib/vin";

const PLACES: Record<string, string> = { VA: "Fredericksburg, VA", MD: "Rockville, MD", PA: "Lancaster, PA" };
const read = (c: FeeCase) => parseListing(`${OWN}${c.state === null ? "" : `${PLACES[c.state ?? "VA"]}\n`}${c.text}`);
const said = (t: string) => parseListing(`${OWN}Fredericksburg, VA\n${t}`).docFee;
/** A required add-on takes the price away ("not the cash price") and keeps the fee with the sum. */
const feeOf = (l: ReturnType<typeof parseListing>) => l.docFee ?? l.priceTerms?.fee ?? null;

describe("the dealer's fee in a pasted listing", () => {
  it("reads all 50 labelled wordings as labelled, and never takes the fee for the price", () => {
    const all = [...FEE_CASES, ...HELD_OUT];
    expect(all).toHaveLength(50);
    const wrong = all.flatMap((c) => {
      const l = read(c);
      const want = typeof c.fee === "number" ? c.fee : null;
      const price = l.price ?? l.priceTerms?.advertised;
      return feeOf(l) === want && price === 12_500 ? [] : [{ id: c.id, want, got: feeOf(l), price }];
    });
    expect(wrong).toEqual([]);
  });

  it("a fee already in the price is never one to add, with or without 'is'", () => {
    for (const t of ["Doc fee $599 included in price", "Doc fee ($599) included.", "Dealer fees ($439) included.", "$599 doc fee included in the price.", "Includes $599 doc fee.", "Doc fee: $499 (included)"]) expect(said(t), t).toBeNull();
    for (const t of ["Doc fee $499 not included.", "A $499 doc fee isn't included."]) expect(said(t), t).toBe(499);
  });

  it("the other names for it follow the same rules", () => {
    expect(said("Reconditioning fee $895")).toBe(895);
    expect(said("Reconditioning fee: $495 - $895.")).toBeNull();
    expect(said("Title prep fee $85")).toBeNull();
  });

  it("'No additional dealer fees' (a site's own line, on an auction broker's car too) is not a promise of $0", () => {
    expect(said("No additional dealer fees.")).toBeNull();
    expect(said("We never charge a doc fee.")).toBe(0);
  });

  it("a car's own page keeps its fee when another car's card with its own VIN follows, with no heading between", () => {
    const vin = (n: number) => {
      const v = `JHMCR6F50HC${String(9_100 + n).padStart(6, "0")}`;
      return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
    };
    const card = (n: number) => `2016 Honda Accord EX\n$11,200\n102,000 miles\nVIN ${vin(n)}\n4 accidents reported\n`;
    const words = `A $399 documentation fee is added.\n${"Heated seats and a sunroof. ".repeat(24)}\n`;
    expect(parseListing(`${OWN}VIN ${vin(1)}\n${words}${card(2)}`)).toMatchObject({ vin: vin(1), year: 2017, price: 12_500, miles: 88_210, docFee: 399 });
    // Card after card is a results page: it isn't about its first car.
    expect(parseListing(`${OWN}VIN ${vin(1)}\n${card(2)}${card(3)}`)).toMatchObject({ vin: null, price: null });
  });
});

/** Wordings the shared reader (lib/deal/page-fee) got wrong for the board and the deep check until 2026-12-26. */
describe("the shared reader, on wordings it missed", () => {
  const kind = (t: string) => readFee(`${OWN}${t}`).kind;
  it("'Doc fee $599 included in price' is in the price, never $599 on top", () => expect(kind("Doc fee $599 included in price")).toBe("included"));
  it("'Dealer fees ($439) included.' is in the price, never $439 on top", () => expect(kind("Dealer fees ($439) included.")).toBe("included"));
  it("'No additional dealer fees.' isn't a stated $0", () => expect(kind("No additional dealer fees.")).not.toBe("zero"));
  it("a reconditioning fee is a required charge of its own, never the documentation fee, so it's added once", () => {
    expect(readPriceTerms("Reconditioning fee $895 is added to every sale.")?.charges).toEqual([{ label: "reconditioning fee", amount: 895 }]);
    expect(readFee(`${OWN}Reconditioning fee $895 is added to every sale.`).amount).toBeNull();
  });
});
