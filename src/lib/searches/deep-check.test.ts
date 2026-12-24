import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadExample } from "@/lib/demo/examples";
import type { Analysis } from "@/lib/analyze";
import type { Reviewed } from "./review";

// No real calls: the listing check, the price check and the AI are stubs, set per test.
const st = vi.hoisted(() => ({
  analyses: [] as Analysis[],
  analyzed: 0,
  price: null as unknown,
  ai: null as unknown,
  aiAsked: 0,
}));
vi.mock("@/lib/analyze", () => ({
  analyzeListing: async () => st.analyses[Math.min(st.analyzed++, st.analyses.length - 1)],
}));
vi.mock("@/lib/value/price-run", () => ({ serverPriceCheck: async () => st.price }));
vi.mock("@/lib/ai/client", () => ({
  aiJson: async () => {
    st.aiAsked++;
    return st.ai;
  },
}));

import { deepCheck, searchRules } from "./deep-check";

const car = { url: "https://www.autotrader.com/cars-for-sale/vehicle/7", price: 9_900, vin: "4T1C11AK3MU436772", car: { year: 2021, make: "Toyota", model: "Camry", trim: "LE", miles: 183_086, vin: "4T1C11AK3MU436772", adText: "2021 Toyota Camry LE" } } as unknown as Reviewed;
const opts = (ms: number) => ({ search: { maxPrice: 20_000 }, zip: "08540", record: async () => {}, untilMs: Date.now() + ms, now: new Date("2026-12-11T12:00:00Z") });

describe("the deep check of one car", () => {
  beforeEach(async () => {
    const d = await loadExample("camry");
    st.analyses = [d.analysis];
    st.analyzed = 0;
    st.price = { ...d.price, notes: [] };
    st.ai = { ok: false, reason: "busy" };
    st.aiAsked = 0;
  });

  it("checks against the search's limit, clean title and no accidents", () => {
    expect(searchRules({ maxPrice: 15_000 })).toEqual({ maxAsking: 15_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null });
  });

  it("falls back to the code's verdict when the free AI is busy", async () => {
    const { result: r } = await deepCheck(car, opts(50_000));
    expect(st.aiAsked).toBe(1);
    expect(r.by).toBe("code");
    expect(r.decision).toBe("skip"); // the reported accident
    expect(r.priced).toBe(true);
    expect(r.key).toBe("autotrader.com/cars-for-sale/vehicle/7");
    expect(r.at).toBe("2026-12-11T12:00:00.000Z");
  });

  it("makes the buyer's report with it: a Skip stays Skip, with the rules, the steps and the dealer message", async () => {
    const { result: r, report } = await deepCheck(car, opts(50_000));
    expect(report.call).toBe("skip");
    expect(r.report).toEqual({ call: "skip" });
    expect(report.key).toBe(r.key);
    expect(report.rules.length).toBeGreaterThan(0);
    expect(report.steps.length).toBeGreaterThan(0);
    expect(report.message).toMatch(/^Hi, I'm interested in the /);
    // No page from the collector: said, not guessed.
    expect(report.gaps.join(" ")).toMatch(/page wasn't read/);
  });

  it("uses the AI's answer when it passes the checks", async () => {
    st.ai = { ok: true, provider: "glm", data: { decision: "skip", headline: "Skip it: a reported accident.", reasons: [{ text: "Auto.dev reports an accident.", cites: [] }], answer: null, changeMind: [], by: "ai", corrected: null, dropped: 0 } };
    const { result: r } = await deepCheck(car, opts(50_000));
    expect(r.by).toBe("ai");
    expect(r.headline).toBe("Skip it: a reported accident.");
  });

  it("doesn't ask the AI without time left inside the server's limit", async () => {
    const { result: r } = await deepCheck(car, opts(1_000));
    expect(st.aiAsked).toBe(0);
    expect(r.by).toBe("code");
  });

  it("says why when the price check was refused, and still answers from the free checks", async () => {
    st.price = { status: "error", message: "This month's free MarketCheck lookups are used up (480 of 500). They reset on the 1st." };
    const { result: r } = await deepCheck(car, opts(50_000));
    expect(r.priced).toBe(false);
    expect(r.money).toBeNull();
    expect(r.note).toMatch(/used up/);
  });

  it("tries NHTSA's decode a second time before calling the VIN unconfirmed", async () => {
    const d = await loadExample("camry");
    st.analyses = [{ ...d.analysis, decoded: null }, d.analysis];
    await deepCheck(car, opts(50_000));
    expect(st.analyzed).toBe(2);
  });
});
