import { describe, expect, it } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import { PAGE_TEXT, VIN } from "./accord2017.fixture";
import { pageAgainstCard, pageIdentity } from "./page";

/** A synthetic VIN with its check digit set right (position 9). */
export const vinOk = (body: string) => body.slice(0, 8) + vinCheckDigit(`${body.slice(0, 8)}0${body.slice(9)}`) + body.slice(9);
const MINE = vinOk("4T1B11HK0LU000123");
const OTHER = vinOk("4T1B11HK0KU000456");

// Audit Deep Check risk 4 / R11: the card says $10,298, the page for the same VIN says $12,298, and the page goes on to a
// different, cheaper car. Synthetic pages only.
const samePageHigher = `2020 Toyota Camry LE
Price $12,298
84,103 miles  VIN ${MINE}  Stock #EX991
Similar vehicles
2019 Toyota Camry SE  $8,999  VIN ${OTHER}`;

describe("which car and price a listing page is about", () => {
  it("R11: the same VIN at a higher page price is a conflict; the cheaper car below 'Similar vehicles' is ignored", () => {
    const id = pageIdentity(samePageHigher);
    expect(id.vins).toEqual([MINE]);
    expect(id.price).toBe(12_298);
    expect(id.prices).not.toContain(8_999);
    expect(pageAgainstCard({ vin: MINE, price: 10_298 }, id)).toEqual({ otherVin: null, price: { card: 10_298, page: 12_298 } });
  });

  it("a redirect to another car's page (its VIN, not the card's) is another car", () => {
    const redirected = `2019 Toyota Camry SE\nInternet Price: $9,500\nVIN: ${OTHER}`;
    expect(pageAgainstCard({ vin: MINE, price: 10_298 }, pageIdentity(redirected))).toEqual({ otherVin: OTHER, price: null });
  });

  it("the card's price on the page (a was/now cut, a payment, a down payment around it): no conflict", () => {
    const cut = `VIN ${MINE}\nWas $12,298 Now $10,298\n$249/mo for 72 months, $2,995 down`;
    const id = pageIdentity(cut);
    expect(id.prices).toEqual([10_298]);
    expect(pageAgainstCard({ vin: MINE, price: 10_298 }, id)).toEqual({ otherVin: null, price: null });
  });

  it("an unrelated lower-priced car further down never lowers or flags the price (control)", () => {
    const page = `Price $10,298\nVIN ${MINE}\nYou may also like: 2018 Toyota Camry $8,999 VIN ${OTHER}`;
    expect(pageAgainstCard({ vin: MINE, price: 10_298 }, pageIdentity(page))).toEqual({ otherVin: null, price: null });
  });

  it("no VIN on the card: the page's VIN can't make it another car", () => {
    expect(pageAgainstCard({ vin: null, price: 9_500 }, pageIdentity(`Price $9,500 VIN ${OTHER}`)).otherVin).toBeNull();
  });

  it("the recorded Accord page agrees with its card ($9,995; the -$1,000 special and the old $10,995 aren't conflicts)", () => {
    expect(pageAgainstCard({ vin: VIN, price: 9_995 }, pageIdentity(PAGE_TEXT))).toEqual({ otherVin: null, price: null });
  });

  it("a VIN that fails its check digit isn't read as a VIN", () => {
    const bad = MINE.slice(0, 8) + (MINE[8] === "1" ? "2" : "1") + MINE.slice(9);
    expect(pageIdentity(`VIN ${bad}`).vins).toEqual([]);
  });
});
