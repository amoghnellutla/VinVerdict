/**
 * Every way a page can word a dealer's fee, through all three places that read one: the board (a dealer's page), the
 * collector (an opened listing) and the deep check's report. They share one reader, so they must give one answer. The
 * labels were written by hand from the words alone (./fee-cases.fixture). A fee that's unclear must stay unknown.
 */
import { describe, expect, it } from "vitest";
import { readPage } from "@/lib/buyer-report/page";
import { carOfCard } from "./cards";
import { pageWordsFixed } from "./collect";
import { FEE_CASES, HELD_OUT, OWN, type FeeCase } from "./fee-cases.fixture";
import { readFee } from "./page-fee";
import { pageFacts, readDealerPage } from "./page-facts";
import { readPriceTerms } from "./price-terms";
import { sideOf } from "./offers";

const VIN = "JHMCR6F57HC009392";
const HTML = (t: string) => `<h1>2017 Honda Accord Hybrid EX-L</h1><p>${t}</p>`;
type Answer = number | "included" | "unknown";
const stateOf = (c: FeeCase) => (c.state === undefined ? "VA" : c.state);

const READERS: Record<string, (c: FeeCase) => Answer> = {
  board: (c) => {
    const text = `${OWN}VIN ${VIN}\n${c.text}`;
    const f = pageFacts(readDealerPage({ html: HTML(text), text, url: "https://dealer.example.com/car" }), { vin: VIN, year: 2017, make: "Honda", model: "Accord", price: 12_500, state: stateOf(c) });
    if (!f.ok) throw new Error(f.why);
    return !f.fee ? "unknown" : "included" in f.fee ? "included" : f.fee.amount;
  },
  report: (c) => {
    const p = readPage(`${OWN}${c.text}`, [], { state: stateOf(c), price: 12_500 });
    return p.feeTerms === "included" ? "included" : p.docFee ?? "unknown";
  },
};

describe.each(Object.entries(READERS))("the %s's fee reader", (_, read) => {
  it("reads every wording as labelled: nothing invented, missed, wrong or read from another car or state", () => {
    const wrong = [...FEE_CASES, ...HELD_OUT].map((c) => ({ id: c.id, want: c.fee, got: read(c) })).filter((x) => x.got !== x.want);
    expect(wrong).toEqual([]);
  });
});

it("the kind of wording is named, so the buyer can be told why a fee is unknown", () => {
  expect([...FEE_CASES, ...HELD_OUT].filter((c) => readFee(`${OWN}${c.text}`).kind !== c.kind).map((c) => c.id)).toEqual([]);
});

it("required extras are counted once, apart from the fee, and optional ones never", () => {
  const got = [...FEE_CASES, ...HELD_OUT].map((c) => ({ id: c.id, extras: (readPriceTerms(`${OWN}${c.text}`)?.charges ?? []).map((x) => x.amount) }));
  expect(got.filter((x) => x.extras.length)).toEqual([...FEE_CASES, ...HELD_OUT].filter((c) => c.extras).map((c) => ({ id: c.id, extras: c.extras })));
});

it("the set covers every kind", () => expect(new Set(FEE_CASES.map((c) => c.kind)).size).toBe(9));

describe("a stored listing keeps its own page's fee", () => {
  const page = (words: string, place = "Fredericksburg, VA") => ({ u: "https://dealer.example.com/car/1", g: null, t: `${OWN}VIN ${VIN}\n${place}\n${words}\n${"Bluetooth, heated seats, backup camera. ".repeat(14)}` });
  it("uses the selling state's fee, once", () => {
    const c = carOfCard(page("Processing fee: $500 in Maryland, $999 in Virginia."))!;
    expect(c.fee).toEqual({ amount: 999, source: "ad" });
    expect(sideOf({ price: c.price, url: c.url!, car: c }, "dealer.example.com", null)).toMatchObject({ fee: 999, total: 13_499, charges: [] });
  });
  it("no selling place: no fee and no total, and the reason is kept", () => {
    const c = carOfCard(page("Processing fee: $500 in Maryland, $999 in Virginia.", ""))!;
    expect(c.fee?.source).not.toBe("ad");
    expect(sideOf({ price: c.price, url: c.url!, car: c }, "dealer.example.com", null).total).toBeNull();
    expect(c.priceTerms?.feeOpen).toMatch(/where this car is sold isn't known/);
  });
  it("a saved car's \"fees included\" that came from the out-the-door price is cleared; from the asking price it stays", () => {
    const saved = (line: string) => pageWordsFixed({ ...carOfCard(page(line))!, adText: page(line).t, feesIncluded: true }, "https://dealer.example.com/car/1").feesIncluded;
    expect(saved("Out the door price includes all dealer fees")).toBeNull();
    expect(saved("Price includes dealer fees")).toBe(true);
  });
  it("a price that includes the fees never gets one added", () => {
    const c = { ...carOfCard(page("Sales tax is extra."))!, feesIncluded: true, fee: { amount: 499, source: "dealer" as const } };
    expect(sideOf({ price: 12_500, url: "https://dealer.example.com/car/1", car: c }, "x", null)).toMatchObject({ fee: null, total: 12_500 });
  });
  it("a state's legal maximum is never a stated fee", () => {
    const c = carOfCard(page("Sales tax is extra."))!;
    expect(sideOf({ price: c.price, url: c.url!, car: { ...c, fee: { amount: 85, source: "cap" } } }, "x", null).total).toBeNull();
  });
});
