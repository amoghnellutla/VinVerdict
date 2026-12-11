import { describe, expect, it } from "vitest";
import { loadExample } from "@/lib/demo/examples";
import { DEFAULT_RULES, type BuyerRules, type FitCar } from "@/lib/rules/rules";
import { codeVerdict } from "@/lib/verdict/analyst";
import type { Fact } from "@/lib/verdict/evidence";
import { fullCheck } from "@/lib/verdict/full-check";
import { cleanRun } from "./collector-run";
import { cleanDeep, deepFrom, deepLine, deepSummary, placeOf, withRules, type DeepResult } from "./deep-result";

const fact = (f: Partial<Fact>): Fact => ({ id: "x", text: "t", trust: "ad", weight: "info", topic: "car", source: "The ad", ...f });

describe("confirmed or an assumption", () => {
  it("official records, records and finds confirmed online are confirmed", () => {
    expect(placeOf(fact({ trust: "official", source: "NHTSA" }))).toBe("confirmed");
    expect(placeOf(fact({ trust: "record" }))).toBe("confirmed");
    expect(placeOf(fact({ trust: "web" }))).toBe("confirmed");
  });
  it("the ad's clean title is an assumption, never confirmed", () => {
    expect(placeOf(fact({ trust: "ad", text: "The ad says the title is clean", weight: "good" }))).toBe("assumption");
  });
  it("a feed's bad news counts; its good news never clears a car", () => {
    expect(placeOf(fact({ trust: "feed", weight: "bad", text: "History shows 1 accident" }))).toBe("confirmed");
    expect(placeOf(fact({ trust: "feed", weight: "good", text: "0 accidents reported" }))).toBe("assumption");
  });
  it("estimates and one-site finds are assumptions; open checks are still to do; his rules are applied on the page", () => {
    expect(placeOf(fact({ trust: "computed" }))).toBe("assumption");
    expect(placeOf(fact({ trust: "outside" }))).toBe("assumption");
    expect(placeOf(fact({ trust: "computed", source: "Not checked yet" }))).toBe("todo");
    expect(placeOf(fact({ topic: "rules", trust: "computed" }))).toBeNull();
  });
});

async function camryResult(): Promise<DeepResult> {
  const d = await loadExample("camry");
  const fc = fullCheck({ a: d.analysis, done: d.price, web: null, dealerWeb: null, rules: { ...DEFAULT_RULES, models: [] }, zip: null });
  return deepFrom({ key: "autotrader.com/x", url: "https://www.autotrader.com/x", name: "2021 Toyota Camry LE", price: 9_900, at: "2026-12-11T12:00:00.000Z", verdict: codeVerdict(fc.facts), facts: fc.facts, answer: fc.answer, fit: fc.fitCar, priced: true, note: null });
}

describe("the deep check's answer, from the recorded 2021 Camry", () => {
  it("skips the car with a reported accident, the accident confirmed (listing data), the ad's words assumed", async () => {
    const r = await camryResult();
    expect(r.decision).toBe("skip");
    expect(r.confirmed.some((x) => /accident/i.test(x.text))).toBe(true);
    expect(r.assumptions.every((x) => x.why.length > 0)).toBe(true);
    expect(r.money).not.toBeNull();
    expect(r.money!.low).toBeLessThanOrEqual(r.money!.high);
  });

  it("keeps what would change the answer apart from the to-dos (live audit: an outcome was listed as a task)", async () => {
    const r = await camryResult();
    const v = { ...codeVerdict([]), changeMind: ["Full accident report shows minor damage only"] };
    const d = deepFrom({ ...r, verdict: v, facts: [fact({ id: "hist", source: "Not checked yet", text: "Run a full history report" })], answer: null, fit: r.fit, priced: false, note: null });
    expect(d.todo).toEqual(["Run a full history report"]);
    expect(d.changeMind).toEqual(["Full accident report shows minor damage only"]);
    expect(cleanDeep(JSON.parse(JSON.stringify(d)))!.changeMind).toEqual(d.changeMind);
    // A report from before the split still reads (no changeMind: none shown).
    const { changeMind: _old, ...before } = d;
    void _old;
    expect(cleanDeep(before)!.changeMind).toEqual([]);
  });

  it("survives the trip through the run report unchanged", async () => {
    const r = await camryResult();
    expect(cleanDeep(JSON.parse(JSON.stringify(r)))).toEqual(r);
    const run = cleanRun({ pages: [{ where: "Facebook nyc", read: 3 }], fits: [], deep: [r, { junk: true }] });
    expect(run?.deep).toEqual([r]);
  });
});

describe("cleaning what the collector sends back", () => {
  const ok = { key: "k", url: "https://x.com/1", name: "Car", price: 12_000, at: "2026-12-11T00:00:00Z", decision: "strong", fit: { title: {}, accident: {} } };
  it("keeps known fields only, and only https links", () => {
    const d = cleanDeep({ ...ok, extra: "<script>", confirmed: [{ text: "Recalls: 2", source: "NHTSA", href: "javascript:alert(1)" }, { text: "Rated", source: "NHTSA", href: "https://www.nhtsa.gov/x" }] })!;
    expect(d).not.toHaveProperty("extra");
    expect(d.confirmed.map((x) => x.href)).toEqual([null, "https://www.nhtsa.gov/x"]);
  });
  it("refuses an answer without a decision, a price or a link", () => {
    expect(cleanDeep({ ...ok, decision: "buy it" })).toBeNull();
    expect(cleanDeep({ ...ok, price: -5 })).toBeNull();
    expect(cleanDeep({ ...ok, url: "ftp://x" })).toBeNull();
  });
  it("drops a price range that doesn't hold together", () => {
    expect(cleanDeep({ ...ok, money: { low: 14_000, likely: 12_000, high: 13_000 } })!.money).toBeNull();
  });
  it("caps text and lists", () => {
    const d = cleanDeep({ ...ok, headline: "a".repeat(5_000), reasons: Array(20).fill("r"), todo: Array(20).fill("t") })!;
    expect(d.headline.length).toBe(400);
    expect(d.reasons.length).toBe(7);
    expect(d.todo.length).toBe(8);
  });
});

describe("his saved rules, applied again on the page", () => {
  const fit: FitCar = { year: 2022, make: "Toyota", model: "Camry", hybrid: true, price: 19_500, color: "black", title: { status: "clean", from: "the ad says so" }, accident: { status: "unknown", from: null } };
  const strong: DeepResult = { key: "k", url: "https://x.com/1", name: "2022 Toyota Camry Hybrid", price: 19_500, at: "2026-12-11T00:00:00.000Z", decision: "strong", headline: "", by: "code", reasons: ["Good price"], confirmed: [], assumptions: [], money: null, todo: [], changeMind: [], fit, priced: true, note: null };
  const rules: BuyerRules = { ...DEFAULT_RULES, maxAsking: 15_000, models: [{ make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, prefer: [], limits: [{ from: 2021, to: null, max: 20_000 }] }] };

  it("a car inside its generation's limit isn't broken, but no accidents isn't confirmed: never Strong", () => {
    const d = withRules(strong, rules);
    expect(d.decision).toBe("closer-look");
    expect(d.headline).toBe("One of your rules isn't confirmed yet.");
    expect(d.corrected).toBe("The deep check said Strong candidate; your saved rules change it.");
  });
  it("a broken rule makes it Skip, with the rule first", () => {
    const d = withRules({ ...strong, fit: { ...fit, price: 21_000 } }, rules);
    expect(d.decision).toBe("skip");
    expect(d.reasons[0]).toMatch(/Doesn't meet your rule "Asking \$20,000 or less for a 2021\+ Camry": Asking \$21,000, \$1,000 over/);
  });
  it("never makes a decision better", () => {
    expect(withRules({ ...strong, decision: "skip" }, { ...rules, noAccidents: false, cleanTitle: false }).decision).toBe("skip");
  });
});

describe("the phone note", () => {
  const base = { key: "k", url: "https://x.com/1", at: "", headline: "", by: "code" as const, reasons: [], confirmed: [], assumptions: [], todo: [], changeMind: [], fit: {} as FitCar, priced: true, note: null };
  it("names the answer, the car, the price and the fair range", () => {
    expect(deepLine({ ...base, name: "2016 Toyota Camry Hybrid XLE", price: 12_900, decision: "closer-look", money: { low: 12_400, high: 13_600, likely: 13_000, label: null, open: null, walkAway: null, basis: "", confidence: "high" } })).toBe(
      "Worth a closer look: 2016 Toyota Camry Hybrid XLE, $12,900 (fair $12.4k–$13.6k)",
    );
  });
  it("leads with the best answer and leaves out a Skip", () => {
    const s = deepSummary([
      { ...base, name: "A", price: 1, decision: "skip", money: null },
      { ...base, name: "B", price: 2, decision: "closer-look", money: null },
      { ...base, name: "C", price: 3, decision: "strong", money: null },
    ]);
    expect(s).toBe("Strong candidate: C, $3; Worth a closer look: B, $2");
    expect(deepSummary([{ ...base, name: "A", price: 1, decision: "skip", money: null }])).toBeNull();
  });
});

describe("the headline under the decision", () => {
  it("doesn't repeat the decision's own words", async () => {
    const { headlineBody } = await import("./deep-result");
    expect(headlineBody({ headline: "Worth a closer look: 1 thing to settle before you go further." })).toBe("1 thing to settle before you go further.");
    expect(headlineBody({ headline: "A strong candidate: it meets your rules." })).toBe("It meets your rules.");
    expect(headlineBody({ headline: "Skip it - a reported accident." })).toBe("A reported accident.");
    expect(headlineBody({ headline: "The price is fair, the title isn't known." })).toBe("The price is fair, the title isn't known.");
  });
});
