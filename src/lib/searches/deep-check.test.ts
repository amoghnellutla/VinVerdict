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
import { onSite } from "@/lib/host";

const car = { url: "https://www.autotrader.com/cars-for-sale/vehicle/7", price: 9_900, vin: "4T1C11AK3MU436772", car: { year: 2021, make: "Toyota", model: "Camry", trim: "LE", miles: 183_086, vin: "4T1C11AK3MU436772", adText: "2021 Toyota Camry LE" } } as unknown as Reviewed;
const opts = (ms: number) => ({ search: { maxPrice: 20_000 }, zip: "08540", claim: async () => null, untilMs: Date.now() + ms, now: new Date("2026-12-11T12:00:00Z") });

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

  it("says what it really did: every part false without a page, true only for what ran and agreed", async () => {
    const page = { url: car.url, text: "2021 Toyota Camry LE\nPrice $9,900\nVIN 4T1C11AK3MU436772", links: [], photos: [], error: null };
    const bare = (await deepCheck(car, opts(50_000))).result;
    expect(bare).toMatchObject({ vin: "4T1C11AK3MU436772", done: { priced: true, pageRead: false, pageAgrees: false, vinDecoded: true, milesAgree: false, photos: false } });
    const full = (await deepCheck(car, { ...opts(50_000), page: { ...page, photosFound: 0 }, copies: [] })).result;
    // Everything ran but the free AI, which was busy.
    expect(full.done).toEqual({ priced: true, pageRead: true, pageAgrees: true, vinDecoded: true, milesAgree: true, photos: true, ai: false });
    // Photos sent, the photo AI busy: not looked at. Another listing of the VIN with other miles: not settled.
    const busy = (await deepCheck(car, { ...opts(50_000), page: { ...page, photos: [Buffer.from("x")] }, copies: [{ url: "https://b.example.com/1", price: 9_900, miles: 120_000, seller: null }] })).result;
    expect(busy.done).toMatchObject({ photos: false, milesAgree: false, pageAgrees: true });
    st.price = { status: "error", message: "used up" };
    expect((await deepCheck(car, { ...opts(50_000), page })).result.done).toMatchObject({ priced: false, pageRead: true });
    const other = (await deepCheck(car, { ...opts(50_000), page: { ...page, text: "2019 Toyota Camry Price $9,900 VIN 4T1G11AK1LU000017", photosFound: 0 } })).result;
    expect(other.done).toMatchObject({ pageRead: false, pageAgrees: false, photos: false });
  });

  it("uses the AI's answer when it passes the checks", async () => {
    st.ai = { ok: true, provider: "glm", data: { decision: "skip", headline: "Skip it: a reported accident.", reasons: [{ text: "Auto.dev reports an accident.", cites: [] }], answer: null, changeMind: [], by: "ai", corrected: null, dropped: 0 } };
    const { result: r } = await deepCheck(car, opts(50_000));
    expect(r.by).toBe("ai");
    expect(r.headline).toBe("Skip it: a reported accident.");
    expect(r.done!.ai).toBe(true);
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

  // Audit Deep Check risk 1: NHTSA down twice, a VIN with a valid check digit. The car's year/make/model then come
  // from the listing; the report must say so and never "decodes to" (a check digit authenticates nothing).
  it("with the VIN decoder unavailable, says what the listing says and that the decode is unavailable", async () => {
    const d = await loadExample("camry");
    st.analyses = [{ ...d.analysis, decoded: null }];
    const { report } = await deepCheck(car, opts(50_000));
    const vinLines = report.car.map((l) => l.text).join("\n");
    expect(report.vin).toBe("4T1C11AK3MU436772");
    expect(vinLines).not.toMatch(/decodes to/);
    expect(vinLines).toMatch(/VIN decode unavailable/);
    expect(vinLines).toMatch(/Listing says: 2021 Toyota Camry/);
    expect(vinLines).not.toMatch(/check digit is valid\./);
    // The listing's words are the seller's, not a record.
    expect(report.car.find((l) => /Listing says/.test(l.text))?.tag).toBe("seller");
    expect(report.gaps.join(" ")).toMatch(/VIN decode/);
    expect(report.call).not.toBe("buy");
  });

  // Audit Deep Check risk 3 through the real path: the AI says Strong, the price check was refused, no page was read.
  it("a Strong verdict with no price, no page and the ad's own title word is never Buy", async () => {
    const d = await loadExample("accord");
    st.analyses = [d.analysis];
    st.price = { status: "error", message: "This month's free MarketCheck lookups are used up." };
    st.ai = { ok: true, provider: "glm", data: { decision: "strong", headline: "A strong candidate.", reasons: [{ text: "Fair price and a clean-looking ad.", cites: [] }], answer: null, changeMind: [], by: "ai", corrected: null, dropped: 0 } };
    const accordCar = { url: "https://example.org/listing/accord-1", price: d.analysis.listing.price ?? 15_000, vin: d.analysis.listing.vin, car: { year: d.analysis.listing.year, make: d.analysis.listing.make, model: d.analysis.listing.model, miles: d.analysis.listing.miles, vin: d.analysis.listing.vin, adText: d.analysis.text } } as unknown as Reviewed;
    const { result, report } = await deepCheck(accordCar, opts(50_000));
    expect(result.decision).toBe("strong");
    expect(report.call).not.toBe("buy");
    expect(report.conditions.join(" ")).toMatch(/price check/i);
    expect(report.evidence).toMatchObject({ priced: false, pageRead: false });
  });

  // Audit Deep Check risk 4 through the real path (synthetic pages): the page read for the card's listing.
  const pageOf = (text: string) => ({ url: car.url, text, links: ["https://www.carfax.com/VehicleHistory/p/Report.cfx?vin=X"], photos: [], error: null });
  it("same VIN, the page now asks more: the conflict leads the report, the card's price stays, and it's never Buy", async () => {
    const page = pageOf(`2021 Toyota Camry LE\nPrice $11,900\nVIN 4T1C11AK3MU436772\nClean CARFAX. Documentation fee $499\nSimilar vehicles\n2019 Toyota Camry SE $8,999`);
    const { report } = await deepCheck(car, { ...opts(50_000), page });
    expect(report.price).toBe(9_900);
    expect(report.pagePrice).toBe(11_900);
    expect(report.why[0]).toMatch(/page now asks \$11,900; the search card said \$9,900/);
    expect(report.evidence?.pageAgrees).toBe(false);
    expect(report.call).not.toBe("buy");
    expect(JSON.stringify(report)).not.toMatch(/8,999/);
  });
  it("the page is another car's (its VIN, not the card's): none of its words, links or fees are used", async () => {
    const page = pageOf(`2019 Toyota Camry SE\nInternet Price: $8,999\nVIN 4T1G11AK1LU000017\nClean CARFAX, one owner, no accidents. Documentation fee $299. Call (555) 010-0199`);
    const { report } = await deepCheck(car, { ...opts(50_000), page });
    expect(report.why[0]).toMatch(/showed a different car \(VIN 4T1G11AK1LU000017\)/);
    expect(report.seller.map((l) => l.text).join(" ")).not.toMatch(/CARFAX|one owner/i);
    expect(report.phone).toBeNull();
    expect(report.money.otd.lines.find((l) => /Dealer fee/.test(l.label))?.amount ?? null).toBeNull();
    expect(report.steps.some((s) => onSite(s.href, "carfax.com"))).toBe(false);
    expect(report.price).toBe(9_900);
    expect(report.evidence).toMatchObject({ pageRead: false, pageAgrees: false });
  });
  it("the page agrees with the card (control): read as before, no conflict", async () => {
    const page = pageOf(`2021 Toyota Camry LE\nPrice $9,900\nVIN 4T1C11AK3MU436772\nDocumentation fee $499\nYou may also like: 2018 Toyota Camry $7,999`);
    const { report } = await deepCheck(car, { ...opts(50_000), page });
    expect(report.pagePrice).toBeUndefined();
    expect(report.evidence).toMatchObject({ pageRead: true, pageAgrees: true, feesKnown: true });
    expect(report.why.join(" ")).not.toMatch(/page now asks|different car/);
  });
  it("the same VIN at another listing reaches the report's seller section with its own miles (R15)", async () => {
    const copies = [{ url: "https://www.lot-b.example/used/77", price: 9_400, miles: 31_000, seller: "Lot B" }];
    const { report } = await deepCheck(car, { ...opts(50_000), copies });
    expect(report.seller.map((l) => l.text).join(" ")).toMatch(/also listed by Lot B on lot-b\.example for \$9,400 \(\$500 less than here\)/);
    expect(report.seller.map((l) => l.text).join(" ")).toMatch(/with 31,000 mi \(this ad says 183,086 mi\)/);
    expect(report.evidence?.milesAgree).toBe(false);
    expect(report.call).not.toBe("buy");
  });

  it("with the decode back, the VIN line is NHTSA's record (control)", async () => {
    const { report } = await deepCheck(car, opts(50_000));
    const first = report.car[0];
    expect(first.text).toMatch(/^VIN 4T1C11AK3MU436772 decodes to a 2021 Toyota Camry/);
    expect(first.tag).toBe("record");
    expect(report.car.map((l) => l.text).join("\n")).not.toMatch(/VIN decode unavailable|Listing says/);
  });
});
