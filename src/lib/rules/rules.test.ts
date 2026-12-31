import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, fitCheck, fitFacts, maxAskingFor, parsePriceLimits, parseRules, parseYearRanges, priceLimitsText, rulesFromQuestion, type BuyerRules } from "./rules";

// The 2015 Camry Hybrid XLE Amogh checked: the ad says no accidents; Auto.dev's listing data reports one.
const raleigh = fitFacts({
  year: 2015, make: "Toyota", model: "Camry", hybrid: true, price: 7_995, color: "silver",
  adTitle: "unknown", adAccident: "none", report: { damage: "unknown", title: "unknown" }, sellerSaysAccident: null,
  feed: { name: "Auto.dev", accidentCount: 1 },
});

describe("his rules", () => {
  it("start from his mission", () => {
    expect(DEFAULT_RULES).toMatchObject({ maxAsking: 15_000, cleanTitle: true, noAccidents: true, preferColor: "black" });
    expect(DEFAULT_RULES.models.map((m) => `${m.model} ${m.minYear}`)).toEqual(["Camry 2013", "Accord 2014"]);
  });

  it("the Raleigh Camry breaks the no-accident rule (Auto.dev reports one), whatever the ad says", () => {
    const f = fitCheck(DEFAULT_RULES, raleigh);
    expect(f.overall).toBe("unmet");
    expect(f.items.find((i) => i.id === "accidents")).toMatchObject({ status: "unmet", detail: "Accident reported (Auto.dev listing data: 1 reported)" });
    expect(f.items.find((i) => i.id === "price")!.status).toBe("met");
    expect(f.items.find((i) => i.id === "model")).toMatchObject({ status: "met", detail: "2015 Camry Hybrid" });
    expect(f.items.find((i) => i.id === "title")!.status).toBe("unknown");
    expect(f.pluses).toEqual(["A preferred year (2015–2017, 2021–2024)"]);
  });

  it("the price rule counts the dealer's fee, the same price the report shows (Dec 16 review: one price everywhere)", () => {
    const car = { year: 2016, make: "Toyota", model: "Camry", hybrid: true, color: null, adTitle: "clean", adAccident: "none", sellerSaysAccident: null, report: { damage: "unknown", title: "unknown" }, feed: null } as const;
    const over = fitCheck(DEFAULT_RULES, fitFacts({ ...car, price: 14_500, fee: 799 }));
    expect(over.items.find((i) => i.id === "price")).toMatchObject({ status: "unmet", detail: "Asking $15,299 with the $799 dealer fee, $299 over" });
    const camry = fitCheck(DEFAULT_RULES, fitFacts({ ...car, price: 14_876, fee: 122 }));
    expect(camry.items.find((i) => i.id === "price")).toMatchObject({ status: "met", detail: "Asking $14,998 with the $122 dealer fee" });
    const noFee = fitCheck(DEFAULT_RULES, fitFacts({ ...car, price: 14_500 }));
    expect(noFee.items.find((i) => i.id === "price")).toMatchObject({ status: "met", detail: "Asking $14,500" });
  });

  it("never clears accidents on the ad's word or a feed's zero; only a history report read on the page does", () => {
    const base = { year: 2016, make: "Toyota", model: "Camry", hybrid: true, price: 12_000, color: "black", adTitle: "clean", sellerSaysAccident: null } as const;
    const adOnly = fitCheck(DEFAULT_RULES, fitFacts({ ...base, adAccident: "none", report: { damage: "unknown", title: "unknown" }, feed: { name: "Auto.dev", accidentCount: 0 } }));
    expect(adOnly.items.find((i) => i.id === "accidents")).toMatchObject({ status: "unknown", detail: expect.stringMatching(/ad says no accidents, but no history report/) });
    expect(adOnly.overall).toBe("unknown");
    expect(adOnly.items.find((i) => i.id === "title")).toMatchObject({ status: "unknown", detail: "The ad says clean; not on record yet" });
    expect(adOnly.pluses).toContain("Black (your preferred color)");
    const read = fitCheck(DEFAULT_RULES, fitFacts({ ...base, adAccident: "none", report: { damage: "none", title: "clean" }, feed: null }));
    expect(read.overall).toBe("met");
  });

  it("a branded title, a gas car, an old year or another model breaks the rules", () => {
    const car = (o: Partial<Parameters<typeof fitFacts>[0]>) =>
      fitCheck(DEFAULT_RULES, fitFacts({ year: 2016, make: "Toyota", model: "Camry", hybrid: true, price: 12_000, color: null, adTitle: "unknown", adAccident: "unknown", report: { damage: "none", title: "clean" }, sellerSaysAccident: null, feed: null, ...o }));
    expect(car({ adTitle: "rebuilt", report: { damage: "none", title: "unknown" } }).items.find((i) => i.id === "title")!.status).toBe("unmet");
    expect(car({ hybrid: false }).items.find((i) => i.id === "model")!.detail).toBe("This Camry isn't a hybrid");
    expect(car({ year: 2012 }).items.find((i) => i.id === "model")!.detail).toMatch(/2012 is older than Camry Hybrid 2013\+/);
    expect(car({ make: "Honda", model: "Accord", year: 2013 }).overall).toBe("unmet");
    expect(car({ make: "Ford", model: "Fusion" }).items.find((i) => i.id === "model")!.status).toBe("unmet");
    expect(car({ price: 15_500 }).items.find((i) => i.id === "price")!.detail).toBe("Asking $15,500, $500 over");
    expect(car({ hybrid: null }).items.find((i) => i.id === "model")!.status).toBe("unknown");
  });

  it("adds the conditions a question states", () => {
    const none: BuyerRules = { maxAsking: null, cleanTitle: false, noAccidents: false, models: [], preferColor: null };
    expect(rulesFromQuestion("is it a good deal for a clean-title, no-accident buyer under $15k?", none)).toMatchObject({ maxAsking: 15_000, cleanTitle: true, noAccidents: true });
    expect(rulesFromQuestion("budget of 12,500", none).maxAsking).toBe(12_500);
    expect(rulesFromQuestion("what should I offer?", none)).toEqual(none);
    // The seller's floor isn't his budget.
    for (const q of ["dealer wont go under 9995, still worth it?", "they won't sell it below $9,995", "he can't come under 9,995"]) expect(rulesFromQuestion(q, none), q).toEqual(none);
  });

  it("checks rules field by field", () => {
    expect(parseRules(DEFAULT_RULES)).toEqual(DEFAULT_RULES);
    expect(parseRules({ ...DEFAULT_RULES, maxAsking: -5 })).toBeNull();
    expect(parseRules({ ...DEFAULT_RULES, models: [{ make: "<script>", model: "x", minYear: 2015 }] })).toBeNull();
    expect(parseRules({ ...DEFAULT_RULES, maxAsking: null })!.maxAsking).toBeNull();
    expect(parseRules("nope")).toBeNull();
    expect(parseYearRanges("2015-2017, 2021–2022")).toEqual([[2015, 2017], [2021, 2022]]);
    expect(parseYearRanges("2019")).toEqual([[2019, 2019]]);
    expect(parseYearRanges("soon")).toBeNull();
  });
});

describe("price limits by model year (Amogh 2026-12-10)", () => {
  const car = (year: number, price: number) => fitFacts({ year, make: "Toyota", model: "Camry", hybrid: true, price, color: null, adTitle: "clean", adAccident: "none", report: { damage: "none", title: "clean" }, sellerSaysAccident: null, feed: null });
  it("a 2022 Camry Hybrid at $19,500 fits; a 2016 at $16,000 or a 2019 at $16,000 doesn't", () => {
    expect(fitCheck(DEFAULT_RULES, car(2022, 19_500)).items.find((i) => i.id === "price")).toMatchObject({ status: "met", rule: "Asking $20,000 or less for a 2021+ Camry" });
    expect(fitCheck(DEFAULT_RULES, car(2016, 16_000)).items.find((i) => i.id === "price")).toMatchObject({ status: "unmet", rule: "Asking $15,000 or less for a 2015–2017 Camry" });
    expect(fitCheck(DEFAULT_RULES, car(2019, 16_000)).items.find((i) => i.id === "price")).toMatchObject({ status: "unmet", rule: "Asking $15,000 or less" });
    expect(maxAskingFor(DEFAULT_RULES, { make: "Honda", model: "Accord", year: 2022 }).max).toBe(15_000);
  });
  it("reads and writes them, refusing overlaps", () => {
    expect(parsePriceLimits("2021+: $20,000; 2015–2017: $15k")).toEqual([{ from: 2015, to: 2017, max: 15_000 }, { from: 2021, to: null, max: 20_000 }]);
    expect(parsePriceLimits("2021 and newer up to 20000")).toEqual([{ from: 2021, to: null, max: 20_000 }]);
    expect(parsePriceLimits("2015-2018: 15000; 2017: 12000")).toBeNull();
    expect(parsePriceLimits("cheap please")).toBeNull();
    expect(priceLimitsText(DEFAULT_RULES.models[0].limits!)).toBe("2015–2017: $15,000; 2021+: $20,000");
    expect(parseRules(JSON.parse(JSON.stringify(DEFAULT_RULES)))).toEqual(DEFAULT_RULES);
    expect(parseRules({ ...DEFAULT_RULES, models: [{ ...DEFAULT_RULES.models[0], limits: [{ from: 2021, to: 2019, max: 1 }] }] })).toBeNull();
  });
  it("a price the question states replaces every limit for that answer", () => {
    const r = rulesFromQuestion("good deal under $15k?", DEFAULT_RULES);
    expect(maxAskingFor(r, { make: "Toyota", model: "Camry", year: 2022 }).max).toBe(15_000);
  });
});

describe("a conditional price still answers the price rule when every reading is over (Dec 17 owner check)", () => {
  // The Civic: $16,995 is the balance after a required $2,995 down, $799 doc fee, a required $1,495 package.
  const base = { year: 2020, make: "Honda", model: "Civic", hybrid: false, price: null, fee: null, color: null, adTitle: "unknown", adAccident: "unknown" as const, report: { damage: "unknown", title: "unknown" }, sellerSaysAccident: null, feed: null };
  const terms = { advertised: 16_995, down: 2_995, fee: 799, addons: [{ label: "protection package", amount: 1_495, status: "required" as const }], was: null };
  const rules: BuyerRules = { ...DEFAULT_RULES, maxAsking: 15_000, models: [] };
  it("is over the cap by the ad's own numbers: unmet, with the total and how far over", () => {
    const item = fitCheck(rules, fitFacts({ ...base, terms })).items.find((x) => x.id === "price")!;
    expect(item.status).toBe("unmet");
    expect(item.detail).toBe("$22,284 before tax and registration by the ad's own numbers, $7,284 over");
  });
  it("a seller-reported lower total that fits keeps it not known (the ad and the seller disagree)", () => {
    const item = fitCheck({ ...rules, maxAsking: 21_000 }, fitFacts({ ...base, terms: { ...terms, removed: [1_495] } })).items.find((x) => x.id === "price")!;
    expect(item.status).toBe("unknown");
  });
  it("negative control: no terms and no price stays not known", () => {
    const item = fitCheck(rules, fitFacts(base)).items.find((x) => x.id === "price")!;
    expect(item).toMatchObject({ status: "unknown", detail: "The ad's price isn't known" });
  });
});
