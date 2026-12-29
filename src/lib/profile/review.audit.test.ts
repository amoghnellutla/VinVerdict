/** Independent review of the nationwide profile's money and comparison: each case here was wrong once. Every car is made up. */
import { describe, expect, it } from "vitest";
import { readPriceTerms } from "@/lib/deal/price-terms";
import { NO_PREFS } from "@/lib/patient/prefs";
import type { Reviewed } from "@/lib/searches/review";
import { cashPrice } from "./cash";
import { configKey } from "./comps";
import { moneyContext } from "./context";
import { conditionOf } from "./worth";

const NOW = new Date("2026-12-27T17:00:00Z");
const read = (price: number, text: string) => cashPrice({ price, text, terms: readPriceTerms(text), now: NOW });

describe("a down payment or a price with a condition is never read as cash", () => {
  it.each([
    "$1,500 enganche", "Enganche $1,500", "Enganche de $1,500", "Down: $1,500", "$1,500 gets you in", "$1,500 DN", "$1,500 starting down", "1500 initial payment", "Only $1500 total down", "$1,500 minimum down",
    "$1,500 as down payment", "$1,500 is the down payment", "CASH PRICE $1,500 DOWN",
  ])("down payment: %s", (text) => expect(read(1_500, text)).toMatchObject({ price: null, settled: false }));
  it.each([
    "$9,500 if you trade", "$9,500 when you trade in your vehicle", "$9,500 plus your trade", "$9,500 plus trade", "Price with trade: $9,500", "Price after trade-in: $9,500", "$9,500 w/trade", "$9,500 with $2,000 trade",
    "Sale price $9,500 includes $1,000 trade-in assistance", "Cash price $9,500 with trade", "$9,500 with approved credit", "$9,500 OAC", "$9,500 for qualified buyers", "$9,500 after $1,000 finance rebate",
  ])("needs something: %s", (text) => expect(read(9_500, text).settled).toBe(false));
  it("an amount beside the words \"cash price\" isn't the price", () => {
    expect(read(9_500, "Cash price $500 off")).toMatchObject({ price: { low: 9_500, high: 9_500 }, settled: true });
    expect(read(9_500, "Cash price $500 more")).toMatchObject({ price: { low: 10_000, high: 10_000 }, settled: false });
  });
  it.each([
    "$9,500. Trades welcome", "$9,500, will consider a trade", "Asking $9,500 or trade", "Price $9,500 down from $10,500", "Marked down: $9,500", "$9,500 cash. Financing available with approved credit", "$9,500 plus tax, trade-ins welcome",
    "$9,500. $1,500 down with approved credit gets you driving", "Cash price $9,500", "$9,500, qualified mechanic owned", "Priced to sell $9,500 drives great",
  ])("still the cash price: %s", (text) => expect(read(9_500, text)).toMatchObject({ price: { low: 9_500, high: 9_500 }, settled: true }));
});

let n = 0;
const car = (price: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed => {
  const id = ++n;
  return {
    id, searchId: 1, url: `https://dealer${id}.example/used/${id}`, vin: `TSTVN000000${String(id).padStart(6, "0")}`, price, cost: price, flags: [], stop: false, titleRisk: false, maybeSold: false, alsoOn: [], source: "dealer", research: null, track: null,
    lastSeen: "2026-12-27T12:00:00Z", firstSeen: "2026-12-20T12:00:00Z", prices: [], ...o,
    car: { year: 2016, make: "Toyota", model: "Corolla", hybrid: false, trim: "LE", miles: 80_000, seller: "dealer", feesIncluded: true, dealer: `Dealer ${id}`, accident: null, state: "NJ", lat: 40.7, lng: -74.2, ...(o.car ?? {}) },
  } as unknown as Reviewed;
};
const compsOf = (r: Reviewed, others: Reviewed[]) => moneyContext({ rows: [r, ...others], prefs: NO_PREFS, zip: "07030", fuelPrice: 3, now: NOW }).of(r, { mpg: 32 }).money!.comps;

describe("cars like it", () => {
  it.each([
    ["its address", { url: "https://cars.example/used/2016-toyota-corolla-hatchback-se/9" }], ["another site's address", { alsoOn: [{ source: "x", url: "https://m.example/2016_corolla_hatchback/1", price: 1 }] }],
    ["5-Door", { car: { trim: "SE 5-Door" } }], ["5 Door", { car: { trim: "SE 5 Door" } }], ["5D", { car: { trim: "SE 5D" } }], ["Sportback", { car: { trim: "Premium Sportback" } }],
    ["the decode", { buyer: { spec: { body: { kind: "other", text: "Hatchback", source: null } } } }],
  ])("a hatchback named only by %s is never one of them", (_, o) => {
    expect(configKey(car(12_000, o as object))).toBeNull();
    const like = Array.from({ length: 6 }, (_x, k) => car(12_000 + k * 200, k < 2 ? (o as object) : {}));
    expect(compsOf(car(8_000), like)).toMatchObject({ n: 4, strong: false });
  });
  it("a dealer's own name says nothing about the body", () => {
    expect(configKey(car(12_000, { url: "https://hatch.example/used/2016-toyota-corolla/9?body=hatchback" }))).not.toBeNull();
  });
  it("a plain trim isn't a bargain for costing less than a dearer one; its own trim still counts", () => {
    const six = (trim: string | null, from: number) => Array.from({ length: 6 }, (_, k) => car(from + k * 200, { car: { trim } }));
    expect(compsOf(car(9_000), six("XSE", 15_000))).toMatchObject({ n: 0, strong: false });
    expect(compsOf(car(9_000), [...six("XSE", 15_000), ...six("LE Hybrid", 14_000)])).toMatchObject({ n: 6, strong: true });
    // A trim nobody named, among several, is never said to be cheap for what it is; where no ad names one, it's the only version.
    expect(compsOf(car(9_000, { car: { trim: null } }), [...six("XSE", 15_000), ...six("LE", 14_000)])).toMatchObject({ strong: false, text: expect.stringMatching(/trim isn't stated/) });
    expect(compsOf(car(9_000, { car: { trim: null } }), six(null, 14_000))).toMatchObject({ n: 6, strong: true });
  });
  it("a repair its own ad names leaves its cost open, and it isn't offered to be driven home; nor with an open recall", async () => {
    const like = Array.from({ length: 6 }, (_, k) => car(14_000 + k * 200));
    const at = (o: object) => { const r = car(9_000, { car: o }); return moneyContext({ rows: [r, ...like], prefs: NO_PREFS, zip: "07030", fuelPrice: 3, now: NOW }).of(r, { mpg: 32, ...conditionOf(r) }).money!; };
    expect(at({})).toMatchObject({ comps: { strong: true }, safety: null });
    const broken = at({ adText: "Runs, but needs a transmission. Clean title" });
    expect(broken.comps.strong).toBe(false);
    expect(broken.routes.map((x) => x.kind)).toEqual(["ship"]);
    const recalled = at({ history: { detail: { openRecalls: 1 } } });
    expect(recalled.routes.map((x) => x.kind)).toEqual(["ship"]);
    expect(recalled.safety).toMatch(/open recall/);
  });
  it("a car with no VIN isn't compared with its own copy", () => {
    const four = Array.from({ length: 4 }, (_, k) => car(12_000 + k * 200, { car: { miles: 78_000 + k } }));
    const me = car(8_000, { vin: null, car: { miles: 81_234 } });
    expect(compsOf(me, [...four, car(12_500, { car: { miles: 81_234 } })])).toMatchObject({ n: 4, strong: false });
  });
});
