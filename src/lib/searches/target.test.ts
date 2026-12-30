/**
 * The price target: whatever it says is checked here against the same review and cost worked out again from nothing, at
 * the target and a dollar above. Made-up cars and VINs.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { built, DOCUMENTED } from "@/lib/profile/fixtures/raw-car";
import { NO_PREFS } from "@/lib/patient/prefs";
import { profileSearchInput } from "@/lib/profile/policy";
import { withWorth } from "@/lib/profile/worth";
import type { DeepShown } from "./deep-result";
import { decide } from "./eligibility";
import { trainPriceModels } from "./price-model";
import { REFERENCE, SEARCHES, synthVin } from "./replay/harness";
import { reviewFound, type Reviewed } from "./review";
import type { FoundListing } from "./store";
import { boardTargets, MAX_RUNS, PAGE_CARS, PAGE_MS, priceTarget, profileRule, repriced, searchRule, type Target, type ValueRule, type Verdict } from "./target";

vi.mock("@/lib/fuel/client", () => ({ getFuelPrices: async () => ({ regular: 3.1 }) }));

const NOW = new Date("2026-12-27T18:00:00Z");
const SEEN = "2026-12-27T15:00:00Z";
const X = 1;
type More = Partial<Omit<MarketCar, "source" | "url">> & { source?: string; url?: string };
function row(n: number, price: number, { source = "dealer", url, ...car }: More = {}): FoundListing {
  const at = url ?? `https://dealer${n}.example.com/car/${n}`;
  const full = { id: `${n}`, source: "marketcheck", vin: synthVin(n), year: 2020, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles: 60_000 + n * 137, feesIncluded: true, dealer: `Dealer ${n}`, city: "Trenton", state: "NJ", lat: 40.35, lng: -74.66, url: at, cleanTitle: true, accident: null, daysListed: 10, seller: "dealer", ...car } as MarketCar;
  return { id: n, searchId: 1, url: at, source, car: full, price, vin: full.vin, prices: [{ p: price, at: SEEN }], firstSeen: SEEN, lastSeen: SEEN, track: null };
}
const decoded = (rows: FoundListing[], year = 2020) => Object.fromEntries(rows.flatMap((r) => (r.vin ? [[r.vin, { valid: true, status: "decoded" as const, year, make: "Toyota", model: "Camry" }]] : [])));
const ok = (x: ReturnType<typeof priceTarget>): Target => { expect(x).toHaveProperty("price"); return x as Target; };
const code = (x: ReturnType<typeof priceTarget>) => ("code" in x ? x.code : `target ${x.price}`);

// --- The older searches: Fair or better among its generation ---
const SEARCH = { ...SEARCHES.A, maxPrice: 40_000 };
const OTHERS = Array.from({ length: 20 }, (_, k) => row(k + 10, 14_000 + k * 200));
function older(rows: FoundListing[], training?: FoundListing[], typical = 16_000) {
  const model = { ...REFERENCE, coef: [Math.log(typical), ...REFERENCE.coef.slice(1)] };
  const options = { vins: decoded(rows), sightings: [], now: NOW, model, askModel: model };
  const review = (found: FoundListing[], learned = training) => reviewFound(found, SEARCH, { ...options, ...(learned ? trainPriceModels(learned, NOW) : {}) });
  const r = review(rows).find((y) => y.id === X)!;
  const rule = searchRule({ found: rows, search: SEARCH, options, training });
  /** Its tier with the stored price changed by hand and everything reviewed again. */
  const tierAt = (price: number, car: Partial<MarketCar> = {}) => {
    const edit = (rs: FoundListing[]) => rs.map((y) => (y.id === X ? { ...y, price, car: { ...y.car, ...car, price } } : y));
    return review(edit(rows), training && edit(training)).find((y) => y.id === X)!;
  };
  return { r, rule, tierAt, target: (deep?: DeepShown) => priceTarget({ r, decision: decide(r, { now: NOW }), deep }, rule) };
}

describe("an older search's car", () => {
  it("passes at the target and not a dollar above, on the real review", () => {
    const c = older([row(X, 19_000), ...OTHERS]);
    expect(c.r.tier).toBe("overpay");
    const t = ok(c.target());
    expect([c.tierAt(t.price).tier, c.tierAt(t.price + 1).tier]).toEqual(["fair", "overpay"]);
    expect(t.drop).toBe(19_000 - t.price);
    expect(t.text).toBe(`Its asking price would need to fall by $${t.drop.toLocaleString("en-US")}, to $${t.price.toLocaleString("en-US")}, and that would settle only its price, not its other checks.`);
  });
  it("counts its dealer's fee once", () => {
    const [bare, fee] = [older([row(X, 19_000), ...OTHERS]), older([row(X, 19_000, { feesIncluded: null, fee: { amount: 85, source: "ad" } }), ...OTHERS])].map((c) => ok(c.target()));
    expect(bare.price - fee.price).toBe(85);
  });
  it("works a legal fee limit out again at each price: Rhode Island allows none under $10,000", () => {
    const cheap = Array.from({ length: 20 }, (_, k) => row(k + 10, 8_460 + k * 126));
    const c = older([row(X, 11_000, { feesIncluded: null, state: "RI", fee: { amount: 400, source: "cap" } }), ...cheap], undefined, 10_000);
    // The line is $10,350: with a $400 fee that would be $9,950, but at $9,999 there's no fee.
    expect(c.r.cuts!.at(-1)).toBe(10_350);
    expect(ok(c.target()).price).toBe(9_999);
  });
  it("counts what its own price does to the prices it's compared with", () => {
    const training = [row(X, 17_500), ...Array.from({ length: 50 }, (_, k) => row(k + 10, 13_000 + ((k * 7) % 25) * 180, { year: 2019 + (k % 3), miles: 40_000 + ((k * 13) % 50) * 1_510 }))];
    const c = older(training, training);
    expect(c.r.tier).toBe("overpay");
    const t = ok(c.target());
    expect([c.tierAt(t.price).tier, c.tierAt(t.price + 1).tier]).toEqual(["fair", "overpay"]);
    expect(c.tierAt(t.price).typical).not.toBe(c.r.typical);
  });
  it("another seller's listing of the VIN keeps its own price; the same seller's copy moves too", () => {
    const [mine, copy, other] = [row(X, 19_000), row(2, 19_000, { vin: synthVin(X), dealer: "Dealer 1" }), row(3, 19_000, { vin: synthVin(X), dealer: "Someone Else" })];
    const at = repriced({ ...mine, alsoOn: [] } as unknown as Reviewed, 17_000);
    expect(at([mine, copy, other]).map((y) => y.price)).toEqual([17_000, 17_000, 19_000]);
  });
  it.each<[string, Partial<MarketCar>, number, string]>([
    ["no miles", { miles: null }, 19_000, "missing"], ["no model year", { year: null }, 19_000, "missing"], ["an unstated dealer fee", { feesIncluded: null, fee: { amount: null, source: "unknown" } }, 19_000, "fees"],
    ["a required package with no price", { feesIncluded: null, fee: { amount: 85, source: "ad" }, adText: "A mandatory protection package is added to every vehicle." }, 19_000, "fees"],
    ["a price that needs financing", { priceTerms: { condition: "dealer financing" } }, 19_000, "disputed"], ["a price that already passes", {}, 15_500, "passes"],
  ])("withholds it with %s", (_, more, price, why) => {
    const c = older([row(X, price), ...OTHERS]);
    const r = { ...c.r, car: { ...c.r.car, ...more } };
    expect(code(priceTarget({ r, decision: decide(r, { now: NOW }) }, c.rule))).toBe(why);
  });
  it("withholds it with too few cars like it, or a deep check that found it asks too much", () => {
    expect(code(older([row(X, 19_000), ...OTHERS.slice(0, 3)]).target())).toBe("thin");
    expect(code(older([row(X, 19_000), ...OTHERS]).target({ report: { call: "not-as-listed", because: "price" } } as DeepShown))).toBe("deep");
  });
});

// --- The nationwide profile: the value gate ---
const MARKER = { ...profileSearchInput("08540"), id: 1, active: true } as Parameters<typeof reviewFound>[1] & ReturnType<typeof profileSearchInput>;
const buyer = built(DOCUMENTED).r.buyer!;
const LIKE = [14_000, 14_300, 14_600, 14_900, 15_200, 15_500, 15_800].map((p, k) => row(k + 20, p, { year: 2015, state: "NJ" }));
async function nationwide(rows: FoundListing[]) {
  const options = { vins: decoded(rows, 2015), sightings: [], now: NOW, strict: true, buyer: () => ({ ...buyer, money: undefined }) };
  const whole = (found: FoundListing[]) => withWorth(reviewFound(found, MARKER, options), { zip: "08540", now: NOW, fuelPrice: null });
  const reviewed = await whole(rows);
  const r = reviewed.find((y) => y.id === X)!;
  const at = async (price: number) => {
    const y = (await whole(rows.map((f) => (f.id === X ? { ...f, price } : f)))).find((z) => z.id === X)!;
    return { money: y.buyer!.money!, gate: decide(y, { now: NOW }).gates!.find((g) => g.id === "value")!.state };
  };
  const rule = profileRule({ found: rows, search: MARKER, options, reviewed, prefs: NO_PREFS, zip: "08540", fuelPrice: null });
  return { r, at, target: priceTarget({ r, decision: decide(r, { now: NOW }) }, rule) };
}

describe("a car under the nationwide profile", () => {
  const FEES: More = { year: 2015, feesIncluded: null, fee: { amount: 85, source: "ad" }, priceTerms: { charges: [{ label: "doc processing", amount: 85 }, { label: "electronic filing fee", amount: 37 }] } };
  it("$14,876 + $85 + $37 is $14,998, and the fees and the tax are in the target once", async () => {
    const c = await nationwide([row(X, 14_876, FEES), ...LIKE]);
    expect(c.r.buyer!.money!.cash).toEqual({ low: 14_998, high: 14_998 });
    const t = ok(c.target);
    const [there, over] = [await c.at(t.price), await c.at(t.price + 1)];
    expect([there.gate, over.gate === "pass"]).toEqual(["pass", false]);
    expect(there.money.cash.high).toBe(t.price + 122);
    // The tax falls with the price: the cost at home comes down by more than the price does.
    expect(c.r.buyer!.money!.delivered.high! - there.money.delivered.high!).toBeGreaterThan(t.drop * 1.06);
  });
  it("withholds it when a price that low would put its title in question", async () => {
    // From Los Angeles the trip costs so much more that it would have to ask far under a typical price.
    const c = await nationwide([row(X, 14_500, { year: 2015, state: "CA", lat: 34.05, lng: -118.24, cleanTitle: null }), ...LIKE]);
    expect(c.target).toMatchObject({ code: "blocked", withheld: expect.stringContaining("branded title") });
  });
  it("withholds it with under five cars like it, an unstated fee, or a price that passes", async () => {
    expect(code((await nationwide([row(X, 14_876, FEES), ...LIKE.slice(0, 4)])).target)).toBe("thin");
    expect(code((await nationwide([row(X, 14_876, { year: 2015, state: "VA", feesIncluded: null }), ...LIKE])).target)).toBe("fees");
    expect(code((await nationwide([row(X, 12_500, { year: 2015 }), ...LIKE])).target)).toBe("passes");
  });
});

describe("the search for the price", () => {
  const { r } = older([row(X, 19_000), ...OTHERS]);
  const run = (at: (p: number) => Verdict) => {
    let runs = 0;
    const rule: ValueRule = { for: () => ({ n: 20, at: (p) => { runs++; return at(p); } }) };
    return { out: priceTarget({ r, decision: decide(r, { now: NOW }) }, rule), runs };
  };
  it("finds the same line without being told how far it is, in a bounded number of prices", () => {
    for (const line of [2, 5_000, 16_383, 17_777, 18_998]) for (const told of [true, false]) {
      const { out, runs } = run((p) => ({ ok: p <= line, room: told ? (line - p) * 1.07 : null }));
      expect(ok(out).price).toBe(line);
      expect(runs).toBeLessThanOrEqual(MAX_RUNS + 4);
    }
  });
  it("withholds it when a higher price passes too, or a slightly lower one doesn't", () => {
    expect(code(run((p) => ({ ok: p <= 17_000 || (p > 17_900 && p < 18_100), room: 17_000 - p })).out)).toBe("unsteady");
    expect(code(run((p) => ({ ok: p <= 17_000 && p > 16_900, room: 17_000 - p })).out)).toBe("unsteady");
  });
  it("withholds it when no price passes, or the car can't be judged again as it was", () => {
    expect(code(run(() => ({ ok: false, room: null })).out)).toBe("none");
    expect(code(priceTarget({ r, decision: decide(r, { now: NOW }) }, { for: () => null }))).toBe("unsteady");
  });
});

describe("a page's targets", () => {
  const { r } = older([row(X, 19_000), ...OTHERS]);
  const cars = (n: number, more: Partial<Reviewed> = {}) => Array.from({ length: n }, (_, k) => { const x = { ...r, url: `${r.url}/${k}`, ...more }; return { r: x, decision: decide(x, { now: NOW }) }; });
  const line = (p: number): Verdict => ({ ok: p <= 17_000, room: 17_000 - p });
  const said = (xs: ReturnType<ReturnType<typeof boardTargets>>[]) => xs.map((t) => (t ? code(t) : t));

  it("stops at its number of cars; the rest say so and get no price", () => {
    const made = vi.fn((): ValueRule => ({ for: () => ({ n: 20, at: line }) }));
    const of = boardTargets(made, () => 0);
    const all = cars(PAGE_CARS + 2);
    expect(said(all.map(of))).toEqual([...Array(PAGE_CARS).fill("target 17000"), "later", "later"]);
    // Asked again, each keeps its answer and nothing is worked out twice.
    expect(said(all.map(of)).slice(-3)).toEqual(["target 17000", "later", "later"]);
    expect(made).toHaveBeenCalledTimes(PAGE_CARS);
  });
  it("stops at its time, in the middle of a car too", () => {
    let t = 0;
    const of = boardTargets(() => ({ for: () => ({ n: 20, at: (p) => { t += PAGE_MS / 6; return line(p); } }) }), () => t);
    expect(said(cars(3).map(of))).toEqual(["target 17000", "later", "later"]);
    expect(t).toBeLessThanOrEqual(PAGE_MS * 1.2);
  });
  it("a car whose price can't be worked out from what's known costs nothing; one that fails doesn't take the page down", () => {
    const made = vi.fn(() => null);
    const of = boardTargets(made);
    expect(said(cars(20, { car: { ...r.car, miles: null } }).map(of))).toEqual(Array(20).fill("missing"));
    expect(made).not.toHaveBeenCalled();
    expect(said(cars(1).map(boardTargets(made)))).toEqual([null]);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(said(cars(1).map(boardTargets(() => { throw new Error("no"); })))).toEqual(["error"]);
    quiet.mockRestore();
  });
  it("every reason reads on from what the page prints before it", () => {
    const reasons = [...readFileSync("src/lib/searches/target.ts", "utf8").matchAll(/no\("[a-z]+", ["`]([^"`]+)/g)].map((m) => m[1]);
    expect(reasons.length).toBeGreaterThan(9);
    for (const t of reasons) expect(t).toMatch(/^(?!no target)[a-z].*[^.]$/);
  });
});
