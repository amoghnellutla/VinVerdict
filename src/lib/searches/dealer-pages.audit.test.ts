import { beforeEach, describe, expect, it, vi } from "vitest";
import { pageCar } from "@/lib/evidence/page-car";
import { parseListing } from "@/lib/listing/parse";

const pages = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: pages.get }));
import { carReport } from "./car-report";
import { decide } from "./eligibility";
import { AT_ONCE, DEALER_PAGES, PER_SITE, dealerFindings, dealerUrls, withPageFees } from "./dealer-pages";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";

const V = (id: number) => `TSTVN000000000${String(id).padStart(3, "0")}`;
const now = new Date().toISOString();
/** A car that lacks only its history. */
const car = (id: number, o: object = {}): Reviewed =>
  ({
    id, searchId: 1, url: `https://d${id}.example.com/car`, vin: V(id), price: 12_000, cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 12_800, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: now, firstSeen: now, checkedAt: now, track: null,
    car: { vin: V(id), year: 2015, make: "Toyota", model: "Camry", miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer" }, ...o,
  }) as unknown as Reviewed;
const S = { id: 1, name: "s" };
const CARFAX = "https://www.carfax.com/vehiclehistory/ar20/abc";
const page = (o: object) => ({ carfax: null, autocheck: null, title: null, vins: [], fee: null, prices: [], ...o });
beforeEach(() => {
  pages.get.mockReset();
});

describe("the dealer's own page of a car that lacks its history", () => {
  it("gives the free report's link and the title words, by car", async () => {
    pages.get.mockImplementation(async (u: string) => (u.includes("d1.") ? page({ carfax: CARFAX, vins: [V(1)] }) : page({ title: { quote: "NY rebuilt", level: "stop" }, vins: [V(2)] })));
    const f = await dealerFindings(S, [car(1), car(2)]);
    expect(f.get(1)).toMatchObject({ report: { url: CARFAX, label: "Carfax" }, title: null });
    expect(f.get(2)).toMatchObject({ report: null, title: { level: "stop" } });
  });
  it("a page without this car's VIN, unread, or failing says nothing", async () => {
    pages.get.mockImplementation(async (u: string) => {
      if (u.includes("d1.")) return page({ carfax: CARFAX, vins: [V(9)] });
      if (u.includes("d2.")) return null;
      throw new Error("down");
    });
    expect((await dealerFindings(S, [car(1), car(2), car(3)])).size).toBe(0);
  });
  it("asks only sellers' own sites, only for cars a history would settle, and a bounded number", async () => {
    pages.get.mockResolvedValue(null);
    expect(dealerUrls({ url: "https://www.truecar.com/x", alsoOn: [{ url: "https://m.facebook.com/x" }, { url: "http://plain.example.com/x" }, { url: "https://lot.example.com/x" }] } as never)).toEqual(["https://lot.example.com/x"]);
    await dealerFindings(S, [car(1, { url: "https://www.cargurus.com/x" }), car(2, { flags: [] }), car(3, { stop: true })]);
    expect(pages.get).not.toHaveBeenCalled();
    await dealerFindings(S, Array.from({ length: DEALER_PAGES + 10 }, (_, i) => car(i + 1)));
    expect(pages.get).toHaveBeenCalledTimes(DEALER_PAGES);
    pages.get.mockClear();
    await dealerFindings(S, Array.from({ length: 12 }, (_, i) => car(i + 1, { url: `https://lot.example.com/${i}` })));
    expect(pages.get).toHaveBeenCalledTimes(PER_SITE);
  });
  it("reads past the 80th page, never more than that at once: a rebuilt title on the 157th is found", async () => {
    let now = 0, most = 0;
    pages.get.mockImplementation(async (u: string) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return u.includes("d157.") ? page({ title: { quote: "rebuilt", level: "stop" }, vins: [V(157)] }) : null;
    });
    const f = await dealerFindings(S, Array.from({ length: 157 }, (_, i) => car(i + 1)));
    expect(f.get(157)).toMatchObject({ title: { level: "stop" } });
    expect(most).toBe(AT_ONCE);
  });
  it("a page that never answers holds up neither the others nor the board", async () => {
    vi.useFakeTimers();
    pages.get.mockImplementation((u: string) => (u.includes("d1.") ? new Promise(() => {}) : Promise.resolve(page({ carfax: CARFAX, vins: [V(2)] }))));
    const got = dealerFindings(S, [car(1), car(2)]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect([...(await got).keys()]).toEqual([2]);
    vi.useRealTimers();
  });
});

describe("the fee that page states", () => {
  const fee = { amount: 999, byState: {}, included: false, quote: "" };
  it("is read with the page, only for this car's VIN, also when the fee is all that's missing", async () => {
    pages.get.mockImplementation(async (u: string) => page({ fee, vins: [u.includes("d1.") ? V(1) : V(9)] }));
    const f = await dealerFindings(S, [car(1), car(2)]);
    expect(f.get(1)?.fee).toEqual({ amount: 999 });
    expect(f.has(2)).toBe(false);
  });
  it("fills an unknown fee or replaces a legal maximum, never what the listing says", () => {
    const row = (id: number, c: object) => ({ id, car: { seller: "dealer", feesIncluded: null, ...c } }) as never as { id: number; car: Reviewed["car"] };
    const rows = [row(1, {}), row(2, { fee: { amount: 800, source: "cap" } }), row(3, { fee: { amount: 299, source: "ad" } }), row(4, { feesIncluded: true }), row(5, { seller: "private" }), row(6, {}), row(7, {})];
    const out = withPageFees(rows, new Map<number, { amount: number } | { included: true }>([[1, { amount: 999 }], [2, { amount: 999 }], [3, { amount: 999 }], [4, { amount: 999 }], [5, { amount: 999 }], [6, { included: true }]]));
    expect(out.slice(0, 2).map((x) => x.car.fee)).toEqual([{ amount: 999, source: "dealer" }, { amount: 999, source: "dealer" }]);
    for (const i of [2, 3, 4, 6]) expect(out[i]).toBe(rows[i]);
    expect(out[5].car).toMatchObject({ feesIncluded: true, fee: { amount: 0, source: "included" } });
  });
});

it("a page's VINs: 17 characters with a digit, never a longer code or a word", () => {
  expect(pageCar({ text: "VIN: 4t1bd1fk2eu110362 4T1BD1FK2EU110362 A4T1BD1FK2EU1103629 ABCDEFGHJKLMNPRST" }).vins).toEqual(["4T1BD1FK2EU110362"]);
});

it("the car's report says the fee its budget adds (seen on screen: \"none are added\" beside a total with it)", () => {
  const r = (c: object) => { const x = car(1, { listings: [], notes: [], reasons: [] }); return { ...x, car: { ...x.car, feesIncluded: null, ...c } } as Reviewed; };
  const words = (c: object) => JSON.stringify(carReport({ r: r(c), decision: decide(r(c)), otd: { state: "NJ", lines: [], total: 13_000 } }).topics);
  const known = words({ fee: { amount: 999, source: "dealer" } });
  expect(known).toContain("Includes a $999 dealer fee (this dealer's fee, read from its own website)");
  expect(known).toContain("plus a $999 dealer fee");
  expect(known).not.toContain("none are added");
  expect(known).toContain("above this price with its dealer fee");
  expect(words({ fee: { amount: 800, source: "cap" } })).toContain("up to $800");
  expect(words({ fee: { amount: null, source: "unknown" } })).toContain("none are added");
});

describe("the price a dealer's own page gives", () => {
  const sum = (above = "", title = "$75.00") =>
    `2013 Toyota Camry Hybrid\n152,230 mi\n$8,500\n${above}Vehicle price\n$8,500.00\nTitle fee\n${title}\nSales tax\n$510.00\nOut-the-door price $9,085.00`;
  it("is the car's price, not the out-the-door total, and only when the sum adds up and no other price is given", () => {
    expect(parseListing(sum()).price).toBe(8_500);
    expect(parseListing(sum("", "$95.00")).price).toBeNull();
    expect(parseListing(sum("Sale price $9,100\n")).price).toBeNull();
  });
  it("is today's, not the old one crossed out before it, unless today's has a condition", () => {
    const ad = (after: string) => parseListing(`2017 Honda Accord Hybrid\nPrice\n$9,995\nVehicle Price $10,995 $9,995${after}\n192,910 miles`).price;
    expect(ad("")).toBe(9_995);
    expect(ad(" with financing")).not.toBe(9_995);
  });
});
