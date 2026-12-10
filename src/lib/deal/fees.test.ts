import { describe, expect, it } from "vitest";
import { capFor, DOC_FEE_CAPS, dealerSite, dealerSiteFee, dealerSiteIncludesFee, feedBase, feeFor, feeIsExact } from "./fees";
import { betterForTheMoney, soldSummary, underPressure } from "./insights";
import type { MarketCar } from "./market";
import { rankDeal } from "./rank";

describe("a car's dealer fee, best source first (Amogh, 2026-12-06)", () => {
  const dealer = { seller: "dealer" as const, feesIncluded: null, state: "NJ", price: 20_000 };
  it("typed > private > included > ad > dealer's own site > state cap > unknown", () => {
    expect(feeFor({ ...dealer, adFee: 799, youFee: 499 })).toEqual({ amount: 499, source: "you" });
    expect(feeFor({ ...dealer, seller: "private", adFee: 799 })).toEqual({ amount: 0, source: "private" });
    expect(feeFor({ ...dealer, feesIncluded: true, adFee: 799 })).toEqual({ amount: 0, source: "included" });
    expect(feeFor({ ...dealer, adFee: 799, dealerFee: 699 })).toEqual({ amount: 799, source: "ad" });
    expect(feeFor({ ...dealer, dealerFee: 699 })).toEqual({ amount: 699, source: "dealer" });
    expect(feeFor({ ...dealer, state: "NY" })).toEqual({ amount: 175, source: "cap" });
    // New Jersey has no cap on file: never a made-up number.
    expect(feeFor(dealer)).toEqual({ amount: null, source: "unknown" });
    expect(feeIsExact({ amount: 175, source: "cap" })).toBe(false);
    expect(feeIsExact({ amount: 0, source: "private" })).toBe(true);
  });
  it("state caps follow each law's conditions, each with its official page", () => {
    expect(capFor("MI", 4_000)!.amount).toBe(200); // 5% of the price, under $280
    expect(capFor("MI", 20_000)!.amount).toBe(280);
    expect(capFor("MN", 2_500)!.amount).toBe(250); // 10%
    expect(capFor("RI", 9_000)!.amount).toBe(0); // no fee under $10,000
    expect(capFor("RI", 15_000)!.amount).toBe(400);
    expect(capFor("PA", 20_000)!.amount).toBe(490);
    expect(capFor("NJ", 20_000)).toBeNull();
    for (const [st, c] of Object.entries(DOC_FEE_CAPS)) expect(c.source.href, st).toMatch(/^https:\/\/[^/]*(?:\.gov|\.us|ark\.org|revisor\.mn\.gov|oregonlegislature\.gov|mgaleg\.maryland\.gov|legis\.iowa\.gov|lmvc\.la\.gov|mmvc\.ms\.gov)\//);
  });
  it("reads a dealer's fee the way real dealer sites word it (Dec 2026)", () => {
    expect(dealerSiteFee("Original price $18,339 Dealer fee $899")).toBe(899);
    expect(dealerSiteFee("See dealer for details. Tax, tag, title, license and $399 service fee (unless itemized above) are extra.")).toBe(399);
    expect(dealerSiteFee("Doc Fee:\n$180")).toBe(180);
    expect(dealerSiteFee("Figures exclude taxes, title, registration, and dealer fees unless otherwise noted.")).toBeNull();
    expect(dealerSiteFee("Dealer fee $18,339")).toBeNull();
    expect(dealerSiteIncludesFee("The vehicle price includes the documentation fee. Sales tax, state Tag & Title fees are not.")).toBe(true);
    expect(dealerSiteIncludesFee("Prices exclude dealer fees")).toBe(false);
  });
  it("keys a fee by the dealer's own website, never a marketplace", () => {
    expect(dealerSite("https://www.toyotaofashland.com/used/123")).toBe("toyotaofashland.com");
    expect(dealerSite("https://www.cargurus.com/Cars/inventorylisting/x")).toBeNull();
    expect(dealerSite("https://newjersey.craigslist.org/cto/d/x/1.html")).toBeNull();
  });
});

const car = (i: number, o: Partial<MarketCar> = {}): MarketCar => ({
  id: `c${i}`, source: "marketcheck", vin: null, year: 2021, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: 20_000 + i * 200, miles: 60_000 + (i % 5) * 1_000,
  feesIncluded: null, color: null, dealer: "D", city: "Edison", state: "NJ", lat: null, lng: null, url: `https://d${i}.example.com/car`, carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: 30, seller: "dealer", ...o,
});
const target = { price: 21_000, miles: 62_000, year: 2021, hybrid: true, model: "Camry", fee: 799 };

describe("ranked out the door: price plus each dealer's fee", () => {
  it("a low price with a big fee isn't cheaper than a higher price with none", () => {
    const market = Array.from({ length: 20 }, (_, i) => car(i));
    const plain = rankDeal({ ...target, fee: 0 }, market)!;
    const withFee = rankDeal({ ...target, fee: 2_000 }, market)!;
    expect(withFee.cost).toBe(23_000);
    expect(withFee.cheaperShare).toBeGreaterThan(plain.cheaperShare);
    // Another car's known fee counts against it.
    const feed = market.map((c, i) => (i === 0 ? { ...c, price: 19_000, fee: { amount: 3_000, source: "dealer" as const } } : c));
    const r = rankDeal(target, feed)!;
    expect(r.cars.find((c) => c.id === "c0")!.cost).toBe(22_000);
    expect(r.unknownFees).toBe(19);
  });
  it("widens until 20 cars: never 3", () => {
    const few = [...Array.from({ length: 3 }, (_, i) => car(i)), ...Array.from({ length: 25 }, (_, i) => car(100 + i, { year: 2020, miles: 90_000 }))];
    const r = rankDeal(target, few)!;
    expect(r.n).toBeGreaterThanOrEqual(20);
    expect(r.rule.widened.length).toBeGreaterThan(0);
  });
});

describe("beyond the label", () => {
  it("a better car for about the same money: newer or 15,000+ fewer miles, at most $500 more", () => {
    const market = [...Array.from({ length: 20 }, (_, i) => car(i)), car(50, { year: 2022, price: 21_200 }), car(51, { miles: 40_000, price: 21_100 }), car(52, { year: 2022, price: 25_000 })];
    const r = rankDeal({ ...target, fee: 0 }, market)!;
    const b = betterForTheMoney(r, market, target);
    expect(b.map((c) => c.id)).toEqual(["c50", "c51"]);
  });
  it("what similar cars sold for: middle last asking price and days listed, at least 3 cars", () => {
    const sold = [car(1, { price: 19_000, daysListed: 20 }), car(2, { price: 20_000, daysListed: 30 }), car(3, { price: 21_000, daysListed: 40 }), car(4, { model: "Corolla", price: 9_000 })];
    expect(soldSummary(sold, target)).toMatchObject({ n: 3, midCost: 20_000, midDays: 30 });
    expect(soldSummary(sold.slice(0, 2), target)).toBeNull();
  });
  it("a dealer under pressure: listed clearly longer than similar cars took to sell", () => {
    expect(underPressure(64, 31)).toBe(true);
    expect(underPressure(40, 31)).toBe(false);
    expect(underPressure(null, 31)).toBe(false);
  });
});

describe("the Collect bookmark on a listing's own page", () => {
  it("sends the page itself (up to 6,000 characters, with the miles cards leave out), read like any listing", async () => {
    const { collectSource, readCollectHash, cardToCar, COLLECT_PAGE_CHARS } = await import("./collect");
    expect(collectSource("https://vinverdict.vercel.app")).toContain("RE.test(location.href)");
    const page = `Marketplace\n2007 Toyota camry SE Sedan 4D\n$4,000\nListed 11 weeks ago in Brooklyn, NY\nAbout this vehicle\nDriven 148,000 miles\n${"x ".repeat(400)}`;
    const got = readCollectHash(`#collect=${encodeURIComponent(JSON.stringify({ from: "www.facebook.com", items: [{ u: "https://www.facebook.com/marketplace/item/1/", t: page, p: 1 }, { u: "https://www.facebook.com/marketplace/item/2/", t: page }] }))}`)!;
    expect(got.items[0]).toMatchObject({ page: true });
    expect(got.items[0].t.length).toBe(Math.min(page.length, COLLECT_PAGE_CHARS));
    expect(got.items[1].t.length).toBe(400);
    expect(cardToCar(got.items[0], "facebook.com")).toMatchObject({ year: 2007, price: 4_000, miles: 148_000, seller: "private" });
  });
});

describe("miles a year (Amogh: over 15,000 a year is heavy use)", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  it("dates a car's use from January 1 of its model year", async () => {
    const { carAgeYears, milesPerYear, milesCap } = await import("./insights");
    expect(carAgeYears(2023, now)).toBeCloseTo(3.93, 1);
    // The real CarGurus Camry Hybrid: 104,552 miles on a 2023 is about 26,600 a year.
    expect(milesPerYear(104_552, 2023, now)).toBe(26_600);
    expect(milesCap(2023, 15_000, now)).toBe(58_952);
    expect(carAgeYears(2027, now)).toBe(0.5);
  });
  it("ranks low-mileage cars by how far under a typical price for their own year and miles they are", async () => {
    const { byValue } = await import("./insights");
    const cars = [car(1, { year: 2023, miles: 40_000, price: 22_000 }), car(2, { year: 2023, miles: 20_000, price: 23_000 }), car(3, { year: 2024, miles: 30_000, price: 24_500 })];
    const ranked = byValue(cars, { middle: 20_000, miles: 100_000, year: 2023 }, { per10kMiles: -0.03, perYear: 0.08 });
    // Typical: 2023 at 40k ≈ 24,006 (2,006 under); at 20k ≈ 25,518 (2,518 under); 2024 at 30k ≈ 26,730 (2,230 under).
    expect(ranked.map((c) => c.id)).toEqual(["c2", "c3", "c1"]);
    expect(ranked[0].below).toBeGreaterThan(2_000);
    // No slopes: cheapest first.
    expect(byValue(cars, { middle: 20_000, miles: 100_000, year: 2023 }, { per10kMiles: null, perYear: null }).map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
  });
});

describe("price slopes measured on a wide set of cars", () => {
  it("finds about 5% per 10,000 miles and 8% per model year when the market moves that way", async () => {
    const { slopesFrom } = await import("./rank");
    const cars = Array.from({ length: 40 }, (_, i) => {
      const y = 2022 + (i % 3);
      const m = 20_000 + (i % 10) * 10_000;
      return car(200 + i, { year: y, miles: m, price: Math.round(25_000 * Math.pow(0.95, (m - 60_000) / 10_000) * Math.pow(1.08, y - 2023)) });
    });
    const s = slopesFrom(cars, { price: 20_000, miles: 60_000, year: 2023, hybrid: true, model: "Camry" });
    expect(s.per10kMiles!).toBeCloseTo(-0.05, 2);
    expect(s.perYear!).toBeCloseTo(0.08, 2);
  });
});

describe("the message to a private seller", () => {
  it("offers a price, paid at a bank after seeing the car and title; no buyer's order or add-ons", async () => {
    const { dealerMessage } = await import("./offer");
    const m = dealerMessage({ car: "2007 Toyota Camry", vinTail: null, offerOtd: 3_092, offerPrice: 2_800, evidence: [], addOns: [], days: null, dropped: null, privateSeller: true });
    expect(m).toContain("I can offer $2,800, paid at a bank");
    expect(m).not.toMatch(/buyer's order|add-ons|out the door/);
  });
});

describe("a feed's price on the ad's footing (before the dealer's fee), 2026-12-10", () => {
  const ad = { price: 7_995, fee: 699 };
  it("reads the feed's total as the same price", () => {
    expect(feedBase(8_694, ad)).toEqual({ base: 7_995, feeIncluded: true });
  });
  it("reads a drop in the total as a drop in the price", () => {
    expect(feedBase(8_494, ad)).toEqual({ base: 7_795, feeIncluded: true });
  });
  it("reads a feed that gives the price alone as given", () => {
    expect(feedBase(7_995, ad)).toEqual({ base: 7_995, feeIncluded: false });
    expect(feedBase(7_795, ad)).toEqual({ base: 7_795, feeIncluded: false });
  });
  it("with no fee known, the feed's price is the price", () => {
    expect(feedBase(8_694, { price: 7_995, fee: null })).toEqual({ base: 8_694, feeIncluded: false });
    expect(feedBase(8_694, { price: null, fee: 699 })).toEqual({ base: 8_694, feeIncluded: false });
  });
});
