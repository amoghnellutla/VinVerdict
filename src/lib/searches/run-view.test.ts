import { describe, expect, it, vi } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import { backed, deepCandidates, listingKey, runCarText, runFunnel, runView, worthSummary } from "./run-view";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";
import type { RunFit } from "./collector-run";
import { allDeep } from "./fixtures/deep-ok";

/** A real-looking VIN: 17 characters with the right check digit (the 9th). */
const realVin = (serial: number) => {
  const v = `4T1BD1FK0FU${String(100000 + serial)}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const MATCH = { level: "good" as const, text: VIN_MATCH_TEXT };
const FIRST = "2026-12-10T08:00:00Z";

const car = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed => {
  const vin = o.vin === undefined ? realVin(id) : o.vin;
  return {
    id, searchId: 1, url: `https://www.facebook.com/marketplace/item/${id}/`, vin, price: 12_900, cost: 13_600, below: 1_500, perYear: 10_000, stop: false, titleRisk: false, maybeSold: false,
    tier: "good", flags: [MATCH], research: null, track: null, source: "facebook", alsoOn: [], firstSeen: FIRST, lastSeen: FIRST,
    ...o,
    car: { year: 2016, make: "Toyota", model: "Camry", hybrid: true, trim: "XLE", vin, miles: 88_000, city: "Raleigh", state: "NC", cleanTitle: true, accident: null, miss: undefined, ...(o.car ?? {}) },
  } as unknown as Reviewed;
};
const fit = (id: number, query = ""): RunFit => ({ url: `https://www.facebook.com/marketplace/item/${id}/${query}`, label: "$1,000", where: "Facebook raleigh", search: "Camry Hybrid" });

describe("the collector run, sorted", () => {
  it("only a car with a confirmed VIN, no accident, a believable price and a clean title is worth a look", () => {
    const reviewed = [
      car(1),
      car(2, { stop: true, flags: [{ level: "stop", text: "Under half of what the cheapest similar cars ask: too cheap to trust (bait or a down payment shown as the price)" }], price: 1_000 }),
      car(3, { vin: null, flags: [] }),
      car(4, { flags: [MATCH, { level: "check", text: "The listing mentions an accident" }] }),
      car(5, { car: { accident: "reported" } }),
      car(6, { flags: [] }), // NHTSA didn't confirm the VIN
      car(7, { vin: "4T1BD1FK5FU100007" }), // wrong check digit
      car(8, { car: { cleanTitle: null } }), // passes, but the title isn't stated
      car(9, { car: { miss: "price" } }),
      car(10, { tier: "overpay" }),
      car(11, { titleRisk: true }),
    ];
    const v = runView([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => fit(i)), reviewed);
    expect(v.worth.map((c) => c.r!.id)).toEqual([1]);
    expect(v.askTitle.map((c) => c.r!.id)).toEqual([8]);
    const why = Object.fromEntries(v.left.map((g) => [g.reason, g.cars.map((c) => c.r?.id ?? c.fit.url)]));
    expect(why).toEqual({
      cheap: [2],
      accident: [4, 5],
      "title-risk": [11],
      "bad-vin": [7],
      "no-vin": [3],
      "vin-unconfirmed": [6],
      outside: [9],
      overpay: [10],
      unchecked: ["https://www.facebook.com/marketplace/item/12/"],
    });
  });

  it("the day's paid deep check goes only to a Great or Good deal worth a look, best first; a fair or unpriced car waits", () => {
    const reviewed = [car(30, { tier: "fair", cost: 9_000 }), car(31, { tier: null }), car(32, { tier: "good", cost: 12_000 }), car(33, { tier: "great", cost: 13_000 }), car(34, { tier: "good", car: { cleanTitle: null } })];
    const v = runView([30, 31, 32, 33, 34].map((i) => fit(i)), reviewed);
    expect(v.worth.map((c) => c.r!.id)).toEqual([33, 32, 30, 31]);
    expect(deepCandidates(v).map((c) => c.r!.id)).toEqual([33, 32]);
    expect(deepCandidates(runView([fit(30)], [reviewed[0]]))).toEqual([]);
  });

  it("each car once: the same listing on several search pages, another address for it, or the same VIN on another site", () => {
    const same = car(20, { alsoOn: [{ source: "craigslist", url: "https://raleigh.craigslist.org/cto/d/raleigh-camry/20.html", price: 12_900 }] });
    const twin = car(21, { url: "https://www.cars.com/vehicledetail/21/", vin: same.vin, car: { vin: same.vin } });
    const fits = [fit(20), fit(20, "?ref=search"), { ...fit(0), url: "https://m.facebook.com/marketplace/item/20" }, { ...fit(0), url: "https://raleigh.craigslist.org/cto/d/raleigh-camry/20.html" }, { ...fit(0), url: "https://www.cars.com/vehicledetail/21" }];
    const v = runView(fits, [same, twin]);
    expect(v.worth).toHaveLength(1);
    expect(v.repeats).toBe(4);
    expect(v.left).toEqual([]);
  });

  it("names a car by what it is, never by the card's price text", () => {
    const v = runView([fit(1)], [car(1)]);
    expect(runCarText(v.worth[0])).toBe("2016 Toyota Camry Hybrid XLE, $12,900, 88,000 mi, Raleigh, NC");
  });

  it("the phone note: only new cars worth a look, else nothing", () => {
    vi.useFakeTimers({ now: new Date("2026-12-10T10:00:00Z") });
    // What a pick needs: its fees, a typical price, and a current "no accidents, clean title" from a named source.
    const ok = { typical: 14_000, car: { feesIncluded: true, history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: "2026-12-05", channel: "history-section", vin: realVin(1), seenAt: FIRST } } } as never;
    const v = runView([fit(1), fit(2), fit(3)], [car(1, ok), car(2, { firstSeen: "2026-12-01T00:00:00Z" }), car(3, { vin: null, flags: [] })], undefined, allDeep(FIRST));
    // Passing the free checks isn't enough: the same car with no accident history on record is held, and said nowhere.
    const bare = runView([fit(1)], [car(1, { typical: 14_000, car: { feesIncluded: true } } as never)], undefined, allDeep(FIRST));
    vi.useRealTimers();
    expect(bare.worth).toHaveLength(1);
    expect(backed(bare)).toEqual([]);
    expect(bare.held.get(car(1).url)).toMatch(/histor/i);
    expect(worthSummary(bare, "2026-12-10T07:00:00Z")).toBeNull();
    expect(backed(v).map((c) => c.r!.id)).toEqual([1]);
    expect(worthSummary(v, "2026-12-10T07:00:00Z")).toBe("1 new car worth a look: 2016 Toyota Camry Hybrid XLE, $12,900, 88,000 mi, Raleigh, NC");
    expect(worthSummary(v, "2026-12-10T09:00:00Z")).toBeNull();
  });

  it("a listing's key ignores tracking, www/m. and trailing slashes", () => {
    expect(listingKey("https://m.facebook.com/marketplace/item/123/?ref=x")).toBe("facebook:123");
    expect(listingKey("https://www.cars.com/vehicledetail/9/?a=1")).toBe("cars.com/vehicledetail/9");
    // A very long address: 300 characters, as the PC's lists keep it, so a finished check is found again under its key.
    expect(listingKey(`https://dealer.example/${"a".repeat(400)}`)).toHaveLength(300);
  });
});

describe("the full check on the picks", () => {
  it("a serious finding in the listing moves a pick out, with what was found", () => {
    const v = runView([fit(1), fit(2)], [car(1), car(2)], new Map([[car(2).url, ["Asks for a wire transfer or gift cards"]]]));
    expect(v.worth.map((c) => c.r!.id)).toEqual([1]);
    expect(v.left).toEqual([{ reason: "warning", cars: [expect.objectContaining({ why: "VinVerdict's check of the listing: Asks for a wire transfer or gift cards" })] }]);
  });
});

describe("the believable-price floor the collector searches from", () => {
  it("half the cheapest tenth of similar cars, rounded down to $500, never under $1,000; none without the national picture", async () => {
    const { baitFloor } = await import("./review");
    const market = (p10: number, n = 1_312) => ({ market: { n, p10, p25: p10, median: p10, at: "2026-12-10" } });
    expect(baitFloor(market(18_030))).toBe(9_000);
    expect(baitFloor(market(1_500))).toBe(1_000);
    expect(baitFloor(market(18_030, 4))).toBeNull();
    expect(baitFloor({ market: null })).toBeNull();
  });

  it("the collector opens fitting, believable cards, cheapest against the most he'll pay first", async () => {
    const { openOrder } = await import("./review");
    const s = { maxPrice: 15_000, market: { n: 1_312, p10: 18_030, p25: 18_030, median: 18_030, at: "2026-12-10" } };
    const row = (url: string, price: number, miss?: string) => ({ url, price, car: miss ? { miss } : {} });
    const got = openOrder([row("a", 14_500), row("bait", 3_000), row("b", 9_900), row("over", 16_000, "price"), row("c", 12_000)], s);
    expect(got).toEqual([
      { u: "b", score: 0.66 },
      { u: "c", score: 0.8 },
      { u: "a", score: 0.967 },
    ]);
    // No most-he'll-pay: by price; no national picture: no floor.
    expect(openOrder([row("a", 8_000), row("b", 2_000)], { maxPrice: null, market: null }).map((o) => o.u)).toEqual(["b", "a"]);
  });
});

describe("not interested", () => {
  it("a car marked not interested is never a pick, a phone alert or best for you", async () => {
    const { phoneWorthy } = await import("./review");
    const { bestAcross } = await import("./best");
    const passed = car(1, { track: { status: "passed", quote: null, note: "", at: FIRST } });
    const v = runView([fit(1)], [passed]);
    expect(v.worth).toEqual([]);
    expect(v.left[0].reason).toBe("passed");
    expect(phoneWorthy(passed)).toBe(false);
    expect(bestAcross([{ search: { id: 1, name: "s" }, reviewed: [passed] }])).toEqual([]);
  });
});

describe("the run as a funnel, and the closest calls", () => {
  it("each stage keeps what passed every check before it; a car missing only its VIN is a closest call", () => {
    const reviewed = [
      car(1),
      car(2, { stop: true, flags: [{ level: "stop", text: "Under half of what the cheapest similar cars ask: too cheap to trust" }], price: 1_000 }),
      car(3, { vin: null, flags: [] }),
      car(4, { vin: null, flags: [], car: { miss: "price" } }),
      car(5, { car: { accident: "reported" } }),
      car(6, { car: { cleanTitle: null } }),
    ];
    const v = runView([1, 2, 3, 4, 5, 6].map((i) => fit(i)), reviewed);
    expect(runFunnel(v, 885).map((s) => s.n)).toEqual([885, 6, 5, 4, 2, 2, 1, 0]);
    expect(v.closest.map((c) => c.r!.id)).toEqual([3]);
  });
});
