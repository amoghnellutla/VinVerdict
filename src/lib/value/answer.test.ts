import { describe, expect, it } from "vitest";
import { priceAnswer, type Cohort } from "./answer";
import type { Valuation } from "./estimate";

const valuation = (o: Partial<Valuation> = {}): Valuation => ({
  fair: 8_400, low: 7_200, high: 9_800, sources: [], adjustments: [], pctUnder: (8_400 - 7_995) / 8_400, label: "fair",
  offer: { open: 7_700, max: 7_995, reasons: [] }, confidence: "medium", confidenceWhy: "2 sources agree within 12%",
  assumesClean: false, unpriced: null, ...o,
});

// The 2015 Camry Hybrid XLE Amogh checked (Raleigh, $7,995 + $699, 175,865 miles): the similar cars for sale in the US
// had a middle asking price of $10,897 and the cheapest cost $5,300 with its fee (the Deal finder offered $4,601).
const national: Cohort = { n: 58, national: true, milesAdjusted: false, rule: "2014–2016, 160,865 to 190,865 miles", cheapest: 5_300 - 699, p25: 9_400, middle: 10_897, p75: 12_400 };
const camry = { price: 7_995, privateSeller: false };

describe("one price answer", () => {
  it("rests on the VIN price check, keeps its offer, and names the similar cars that disagree", () => {
    const a = priceAnswer({ ...camry, valuation: valuation(), cohort: national })!;
    expect(a).toMatchObject({ basis: "price-check", likely: 8_400, low: 7_200, high: 9_800, label: "fair", labelText: "Fair price", open: 7_700, walkAway: 7_995 });
    // The cheapest similar car is leverage, never the offer.
    expect(a.leverage).toBe(4_600);
    expect(a.open! / camry.price).toBeGreaterThanOrEqual(0.89);
    expect(a.disagree).toMatchObject({ name: "Similar cars for sale", likely: 10_900 });
    expect(a.disagree!.why).toMatch(/not adjusted to this car's miles/);
  });

  it("names what the number rests on: never 'VIN' without one, and a quoted guide as the buyer's own (Dec 16 review, S14)", () => {
    const vin = priceAnswer({ ...camry, valuation: valuation(), cohort: null, checkBasis: "similar cars" })!;
    expect(vin.sourceName).toBe("VIN price check");
    expect(vin.basisText).toMatch(/^the VIN price check \(similar cars: /);
    const noVin = priceAnswer({ ...camry, valuation: valuation(), cohort: null, checkBasis: "similar cars", checkName: "the price check by year, model and miles" })!;
    expect(noVin.sourceName).toBe("Price check (no VIN)");
    expect(noVin.basisText).not.toMatch(/VIN price check/);
    const kbb = priceAnswer({ ...camry, valuation: valuation(), cohort: null, checkName: "the KBB value you quoted" })!;
    expect(kbb.sourceName).toBe("KBB value you quoted");
    expect(kbb.basisText).toMatch(/^the KBB value you quoted \(/);
    expect(kbb.basisText).not.toMatch(/VIN/);
  });

  it("never opens far under a fairly priced car: the floor is 89% of asking inside the fair range", () => {
    // No price check: the similar cars alone. Their cheapest ($4,601 before the fee) would be a 42%-under offer.
    const a = priceAnswer({ ...camry, valuation: null, cohort: national })!;
    expect(a.basis).toBe("similar-cars");
    expect(a.open).toBe(7_100);
    expect(a.open! / camry.price).toBeGreaterThan(0.88);
    expect(a.openWhy).toMatch(/4–11%/);
    expect(a.walkAway).toBe(7_995);
    expect(a.leverage).toBe(4_600);
  });

  it("lets an overpriced car open under the floor, at the fair range", () => {
    const v = valuation({ fair: 10_000, low: 9_000, high: 11_000, pctUnder: -0.2, label: "over", offer: { open: 9_700, max: 11_000, reasons: [] } });
    const a = priceAnswer({ price: 12_000, privateSeller: false, valuation: v, cohort: null })!;
    expect(a.open).toBe(9_700);
    expect(a.labelText).toBe("Overpriced");
  });

  it("prefers 20+ similar cars over a low-confidence price check, and says why", () => {
    const v = valuation({ confidence: "low", confidenceWhy: "only one source answered", fair: 9_000 });
    const a = priceAnswer({ ...camry, valuation: v, cohort: national })!;
    expect(a.basis).toBe("similar-cars");
    expect(a.likely).toBe(10_900);
    expect(a.disagree?.why).toMatch(/only one source answered/);
  });

  it("takes this car's own history off the similar cars, which are mostly clean", () => {
    const v = valuation({ confidence: "low", confidenceWhy: "few comparable cars have miles like this one", adjustments: [{ label: "Reported damage", pct: -0.075 }, { label: "Former fleet car", pct: -0.05 }] });
    const a = priceAnswer({ ...camry, valuation: v, cohort: national })!;
    expect(a.basis).toBe("similar-cars");
    expect(a.likely).toBe(9_600); // 10,897 × 0.925 × 0.95
    expect(a.basisText).toMatch(/less 8% for reported damage and 5% for former fleet car/);
    // With no price check, the similar cars say they're priced as a clean car.
    expect(priceAnswer({ ...camry, valuation: null, cohort: national })!.basisText).toMatch(/priced as a clean car/);
  });

  it("keeps a low-confidence price check when there are too few similar cars", () => {
    const v = valuation({ confidence: "low", confidenceWhy: "only one source answered" });
    expect(priceAnswer({ ...camry, valuation: v, cohort: { ...national, n: 6 } })).toMatchObject({ basis: "price-check", confidence: "low" });
  });

  it("gives no answer rather than a guess", () => {
    expect(priceAnswer({ ...camry, valuation: null, cohort: null })).toBeNull();
    expect(priceAnswer({ ...camry, valuation: null, cohort: { ...national, n: 5 } })).toBeNull();
    // Severe damage: the price check won't price it, and clean similar cars can't either.
    expect(priceAnswer({ ...camry, valuation: valuation({ unpriced: "Severe damage" }), cohort: national })).toBeNull();
  });

  it("holds a private seller to the similar cars' middle less the private-sale discount", () => {
    const a = priceAnswer({ price: 8_000, privateSeller: true, valuation: null, cohort: { ...national, middle: 10_000, p25: 9_000, p75: 11_000, cheapest: 7_000 } })!;
    expect(a.likely).toBe(8_800);
  });

  it("calls a price far under the answer too cheap to trust, never a great deal", () => {
    const a = priceAnswer({ price: 6_000, privateSeller: false, valuation: null, cohort: { ...national, middle: 10_000, p25: 9_000, p75: 11_000, cheapest: 6_000 } })!;
    expect(a.labelText).toBe("Too cheap to trust");
  });
});
