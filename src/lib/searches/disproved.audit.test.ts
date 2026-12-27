/**
 * Ways a car could wrongly become a pick that turned out to be covered already (the hunt of Dec 26, 2026): kept so they stay
 * covered. The first test is the control. Made-up VINs.
 */
import { describe, expect, it } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import { decide } from "./eligibility";
import { deepLookup } from "./deep-lookup";
import type { DeepShown } from "./deep-result";
import { deepOk } from "./fixtures/deep-ok";
import type { Reviewed } from "./review";

const NOW = new Date("2026-12-26T18:00:00Z");
const vinAt = (n: number) => {
  const v = `4T1BD1FK0GU${400_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const car = (o: object = {}, c: object = {}): Reviewed =>
  ({
    id: 1, searchId: 1, url: "https://dealer1.example.com/car", vin: vinAt(1), price: 12_000, prices: [], cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good", listing: undefined,
    flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }], typical: 12_800, research: null, dealerReport: null, source: "cars.com", alsoOn: [], lastSeen: "2026-12-26T12:00:00Z", firstSeen: "2026-12-24T12:00:00Z", checkedAt: NOW.toISOString(), track: null, budget: 15_000,
    ...o,
    car: { vin: vinAt(1), year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", dealer: "Example Motors", history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section" }, ...c },
  }) as unknown as Reviewed;
const codeOf = (r: Reviewed, answers: DeepShown[] = [deepOk(r, NOW)], now = NOW) => decide(r, { now, deep: deepLookup(answers)(r) }).code;

it("control: a pick", () => expect(codeOf(car())).toBe("best"));

describe("covered already", () => {
  it("run reports read out of order: the newest check speaks, whichever comes first", () => {
    const [old, now] = [deepOk(car(), "2026-12-24T18:00:00Z", { done: undefined }), deepOk(car(), NOW)];
    for (const list of [[old, now], [now, old]]) expect(codeOf(car(), list)).toBe("best");
    const late = deepOk(car(), NOW, { decision: "skip" });
    for (const list of [[deepOk(car(), "2026-12-24T18:00:00Z"), late], [late, deepOk(car(), "2026-12-24T18:00:00Z")]]) expect(codeOf(car(), list)).toBe("deep-skip");
  });
  it("the address reused for another car: its deep check, by VIN or by miles, isn't this one's", () => {
    expect(codeOf(car(), [deepOk(car(), NOW, { vin: vinAt(2) })])).toBe("deep-needed");
    expect(codeOf(car(), [deepOk(car(), NOW, { vin: null, miles: 60_000 })])).toBe("deep-needed");
  });
  it("a deep check from before the AI and report rules, or one made at a lower price, doesn't finish the car", () => {
    expect(codeOf(car(), [deepOk(car(), NOW, { open: undefined })])).toBe("deep-incomplete");
    expect(codeOf(car(), [deepOk(car(), NOW, { price: 11_500 })])).toBe("deep-outdated");
  });
  it("time zones: a report dated today counts late in his evening (already tomorrow in UTC); one dated in the future never does", () => {
    const h = (asOf: string) => car({ lastSeen: "2026-12-27T03:00:00Z" }, { history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf, channel: "history-section" } });
    const evening = new Date("2026-12-27T03:30:00Z"); // 10:30 PM Dec 26 in New York
    expect(codeOf(h("2026-12-26"), undefined, evening)).toBe("best");
    expect(codeOf(h("2026-12-29"), undefined, evening)).toBe("history-stale");
  });
  it("a copy on another site seen today at another price doesn't confirm this offer", () => {
    const r = car({ lastSeen: "2026-12-20T12:00:00Z" });
    r.merged = [{ ...car({ url: "https://b.example.com/x", price: 11_950 }), merged: undefined }] as Reviewed[];
    expect(decide(r, { now: NOW, deep: deepOk(r, NOW) }).outcome).not.toBe("best");
  });
  it("a marked history check of another VIN's report never clears this car", () => {
    const track = { status: null, quote: null, note: "", at: "2026-12-24T12:00:00Z", reports: [{ facts: { accidents: 0, title: "clean", provider: "Carfax", asOf: "2026-12-20" }, at: "2026-12-24T12:00:00Z", label: "x", vin: vinAt(9) }] };
    expect(codeOf(car({ track }, { history: undefined }))).toBe("history-missing");
  });
});
