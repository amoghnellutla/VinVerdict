/** The two-price card where the owner reads it: the held page and the car's own report, drawn whole. Same case as lib/searches/offers.audit. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { heldLists } from "@/app/searches/held/lists";
import { CarReportView } from "@/components/reports/CarReportView";
import type { MarketCar } from "@/lib/deal/market";
import { boardView, type BoardItem } from "@/lib/searches/board-view";
import { carReport } from "@/lib/searches/car-report";
import { decide } from "@/lib/searches/eligibility";
import { allDeep, deepOk } from "@/lib/searches/fixtures/deep-ok";
import { VIN_MATCH_TEXT, type Reviewed } from "@/lib/searches/review";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { HeldBoard } = await import("./HeldBoard");

const NOW = new Date("2026-12-26T15:00:00Z");
const VIN = "JHMCR6F57HC009392";
const at = NOW.toISOString();
const row = (id: number, url: string, price: number, car: Partial<MarketCar>): Reviewed =>
  ({
    id, searchId: 1, url, vin: VIN, price, prices: [{ p: price, at }], cost: price, below: 900, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good", flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 14_500,
    research: null, dealerReport: null, source: "web", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: at, track: null, budget: 12_900,
    car: { vin: VIN, year: 2017, make: "Honda", model: "Accord", trim: "EX-L", hybrid: true, miles: 121_221, seller: "dealer", dealer: "Harbor Motors", state: "VA", history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section", vin: VIN }, ...car },
  }) as unknown as Reviewed;
const reviewed = [
  row(1, "https://harbor-motors.example.com/vd/650932", 11_966, { fee: { amount: 999, source: "ad" }, priceTerms: { condition: "a printed copy of the page", promo: { from: 13_966, off: 2_000, price: 11_966, label: "internet discount" }, feeByState: { VA: 999, MD: 500 } } }),
  row(2, `https://www.truecar.com/used-cars-for-sale/listing/${VIN}/`, 12_861, { feesIncluded: true }),
];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const WORDS = "Confirm the cash price before traveling. Dealer estimate $12,965 before tax and registration. TrueCar shows $12,861 with dealer fees included. The internet discount has conditions. The two prices differ by $104. Ask for a written quote.";

it("the held page shows it once, with its sources to open, and no rating", () => {
  const items = [{ search: { id: 1, name: "Accord Hybrid" }, zip: "08540", reviewed }] as unknown as BoardItem[];
  const view = boardView({ items, searches: [{ id: 1, active: true }], deepOf: allDeep(NOW), deepRead: true, rules: null, now: NOW } as unknown as Parameters<typeof boardView>[0]);
  const lists = heldLists({ items, deep: new Map(), deepOf: allDeep(NOW), view, notes: [], now: NOW });
  const html = renderToStaticMarkup(createElement(HeldBoard, { view, lists }));
  expect(view.picks).toEqual([]);
  expect(text(html)).toContain(`${WORDS} Compare sources`);
  expect(text(html)).toContain("+ $999 Virginia dealer fee = $12,965");
  expect(text(html)).not.toMatch(/Good deal|under a typical|\$895/);
});

it("the car's report shows it above the sources", () => {
  const r = reviewed[0];
  const decision = decide(r, { now: NOW, twins: reviewed, deep: deepOk(r, NOW) });
  const t = text(renderToStaticMarkup(createElement(CarReportView, { rep: carReport({ r, decision, twins: reviewed, now: NOW }), listing: { url: r.url, deepLink: null, place: null } })));
  expect(t).toContain(WORDS);
  expect(t.indexOf(WORDS)).toBeLessThan(t.indexOf("Fee not used"));
  expect(t).toContain("Clean title reported");
});
