import { describe, expect, it } from "vitest";
import { checkListingRead, mergeAiRead } from "@/lib/ai/listing-read";
import { settleByVin } from "@/lib/analyze";
import { makeName } from "@/lib/format";
import { carIdentity } from "@/lib/identity";
import { parseListing } from "@/lib/listing/parse";
import type { DecodedVin } from "@/lib/nhtsa/parse";

/** The incident of 2026-12-26: a used Camry on a Subaru dealer's page became a "Toyota Outback". */
const camry = { year: 2013, make: "TOYOTA", model: "Camry", trim: "XLE" } as DecodedVin;
const ad = (year: number | null, make: string | null, model: string | null) => ({ year, make, model });

describe("one record names the car", () => {
  it("never takes the make from the VIN and the model from the page", () => {
    expect(carIdentity({ listing: ad(2026, "Subaru", "Outback"), decoded: camry, vinCheck: { ok: true } })).toEqual(ad(2013, "TOYOTA", "Camry"));
    expect(carIdentity({ listing: ad(null, null, "Outback"), decoded: { ...camry, model: null }, vinCheck: { ok: true } }).make).toBe("TOYOTA");
  });
  it("a decode without a model takes the ad's only when the ad is about the same make and year", () => {
    const partial = { ...camry, model: null };
    expect(carIdentity({ listing: ad(2013, "Toyota", "Camry"), decoded: partial, vinCheck: { ok: true } }).model).toBe("Camry");
    expect(carIdentity({ listing: ad(2026, "Subaru", "Outback"), decoded: partial, vinCheck: { ok: true } }).model).toBeNull();
    expect(carIdentity({ listing: ad(2015, "Toyota", "Prius"), decoded: partial, vinCheck: { ok: true } }).model).toBeNull();
  });
  it("a VIN that fails its check digit doesn't name the car over the ad", () => {
    expect(carIdentity({ listing: ad(2017, "Honda", "Accord"), decoded: camry, vinCheck: { ok: false } })).toEqual(ad(2017, "Honda", "Accord"));
    expect(carIdentity({ listing: ad(null, null, null), decoded: camry, vinCheck: { ok: false } })).toEqual(ad(2013, "TOYOTA", "Camry"));
  });
});

describe("the AI's second reading can't build a car that doesn't exist", () => {
  // Two cars and no facts to tell them apart: the page itself can't say which is for sale.
  const page = "2026 Subaru Outback\n2013 Toyota Camry Hybrid XLE\nCall us about it";
  const said = (year: number, make: string, model: string, quote: string) => checkListingRead({ year: { value: year, quote }, make: { value: make, quote }, model: { value: model, quote } }, page);

  it("adds no model while the page's year or make is open", () => {
    const l = parseListing(page);
    expect(l.unsure?.map((u) => u.field)).toEqual(expect.arrayContaining(["year", "make", "model"]));
    const m = mergeAiRead(l, said(2026, "Subaru", "Outback", "2026 Subaru Outback"));
    expect([m.year, m.make, m.model]).toEqual([null, null, null]);
    const settled = settleByVin(m, camry, makeName, []);
    expect([settled.year, settled.make, settled.model]).toEqual([2013, "Toyota", "Camry"]);
  });
  it("still fills in a car the page's reader missed", () => {
    const m = mergeAiRead({ ...parseListing("a car for sale $9,000 80,000 miles"), }, { year: { value: 2015, quote: "x" }, make: { value: "Honda", quote: "x" }, model: { value: "Fit", quote: "x" } });
    expect([m.year, m.make, m.model]).toEqual([2015, "Honda", "Fit"]);
  });
  it("a different make read by the AI doesn't bring its model along", () => {
    const m = mergeAiRead({ ...parseListing("2013 Toyota $8,027 204,109 miles"), model: null }, { make: { value: "Subaru", quote: "x" }, model: { value: "Outback", quote: "x" } });
    expect(m.model).toBeNull();
  });
});

describe("the VIN settles the page's cars together or not at all", () => {
  const two = parseListing(`2013 Honda Civic\n2016 Mazda CX-5\nCall us about it`);
  it("a year that happens to match doesn't settle a make that doesn't", () => {
    const notes: string[] = [];
    const s = settleByVin(two, camry, makeName, notes);
    expect([s.year, s.make, s.model]).toEqual([null, null, null]);
    expect(notes).toEqual([]);
  });
});
