/** The nationwide profile's comparison with other cars, reliability groups and order. Every car here is made up. */
import { describe, expect, it } from "vitest";
import type { Reviewed } from "@/lib/searches/review";
import { NO_PREFS, type PatientPrefs } from "@/lib/patient/prefs";
import { buildPool, compare, configKey, MIN_COMPS } from "./comps";
import { moneyContext, rankInputOf } from "./context";
import { NATIONWIDE_SEDAN, type RankKey } from "./policy";
import { lifeBand, promising, rankCars, type HeldInput, type RankInput } from "./rank";
import { GROUPS, lasting, reliabilityOf } from "./reliability";
import { fitSlopes } from "./slopes";
import type { Gate, GateId } from "./types";

const NOW = new Date("2026-12-27T17:00:00Z");
const ZIP = "07030";
const prefs = (o: Partial<PatientPrefs> = {}): PatientPrefs => ({ ...NO_PREFS, ...o });
let n = 0;
const car = (price: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed => {
  const id = ++n;
  return {
    id, searchId: 1, url: `https://dealer${id}.example/used/${id}`, vin: `TSTVN000000${String(id).padStart(6, "0")}`, price, cost: price, flags: [], stop: false, titleRisk: false, maybeSold: false, alsoOn: [], source: "dealer", research: null, track: null,
    lastSeen: "2026-12-27T12:00:00Z", firstSeen: "2026-12-20T12:00:00Z", prices: [], ...o,
    car: { year: 2016, make: "Toyota", model: "Corolla", hybrid: false, trim: "LE", miles: 80_000, seller: "dealer", feesIncluded: true, dealer: `Dealer ${id}`, accident: null, state: "NJ", lat: 40.7, lng: -74.2, ...(o.car ?? {}) },
  } as unknown as Reviewed;
};
const ctx = (rows: Reviewed[], o: { zip?: string | null; prefs?: PatientPrefs } = {}) => moneyContext({ rows, prefs: o.prefs ?? prefs(), zip: o.zip === undefined ? ZIP : o.zip, fuelPrice: 3, now: NOW });
const compsOf = (r: Reviewed, others: Reviewed[], o: Parameters<typeof ctx>[1] = {}) => ctx([r, ...others], o).of(r, { mpg: 32 }).money!.comps;
const five = (price = 12_000, o: Parameters<typeof car>[1] = {}) => Array.from({ length: 6 }, (_, k) => car(price + k * 200, o));

describe("cars like it", () => {
  it("asking too much is held to the most they could cost: with fees nobody states there's no upper quarter to be over", () => {
    expect(compsOf(car(15_000), five()).q3).toBeGreaterThan(12_000);
    expect(compsOf(car(15_000), five(12_000, { car: { feesIncluded: null, fee: null } }))).not.toHaveProperty("q3");
  });
  it("five or more and its highest cost under their lower quarter: a saving, with its count, range and date", () => {
    const c = compsOf(car(8_000), five());
    expect(c).toMatchObject({ n: 6, strong: true, basis: "asks", on: "delivered" });
    expect(c.under).toBeGreaterThan(0);
    expect(c.text).toMatch(/6 like it ask \$[\d,]+ to \$[\d,]+ once home, read since Dec 27/);
    expect(c.asOf).toBe("2026-12-27T12:00:00Z");
    // A price only just under them isn't one: the doubt about its own costs is held against it.
    expect(compsOf(car(12_240), five())).toMatchObject({ strong: false });
  });
  it("four are not enough to say, with no figure and no reason to drop it", () => {
    const c = compsOf(car(5_000), five().slice(0, MIN_COMPS - 1));
    expect(c).toMatchObject({ n: 4, strong: false, q1: null, median: null, range: null });
    expect(c.text).toMatch(/^Not enough to say/);
    expect(compsOf(car(5_000, { car: { make: "Scion", model: "iA" } }), five()).text).toMatch(/^Not enough to say: no other/);
  });
  it("each VIN once: mirrors of four cars never make five, nor does its own VIN on another site", () => {
    const four = five().slice(0, 4);
    const mirrors = four.map((r, k) => car(r.price, { vin: r.vin, url: `https://mirror.example/${k}` }));
    expect(compsOf(car(8_000), [...four, ...mirrors])).toMatchObject({ n: 4, strong: false });
    const me = car(8_000);
    expect(compsOf(me, [...four, car(12_500, { vin: me.vin })])).toMatchObject({ n: 4 });
    const twin = car(12_500);
    expect(compsOf({ ...me, alsoOn: [{ source: "x", url: twin.url, price: 1 }] }, [...four, twin])).toMatchObject({ n: 4 });
  });
  it.each([
    ["a branded title", { car: { titleBranded: true } }], ["a branded title in its history", { car: { history: { title: "branded" } } }], ["a reported accident", { car: { accident: "reported" } }], ["priced like a branded car", { titleRisk: true }], ["a stop finding", { stop: true }],
    ["a price that needs financing", { car: { priceTerms: { condition: "dealer financing" } } }], ["a down payment", { price: 1_500, car: { adText: "$1,500 down" } }], ["no VIN", { vin: null }], ["another powertrain", { car: { hybrid: true } }], ["an unknown powertrain", { car: { hybrid: null } }],
    ["another body", { car: { trim: "Hatchback LE" } }], ["another model year, no generation on file", { car: { year: 2017 } }], ["far more miles", { car: { miles: 130_000 } }], ["a private seller", { car: { seller: "private" } }], ["last read two months ago", { lastSeen: "2026-10-20T12:00:00Z" }], ["bait", { price: 2_000 }],
  ])("never counts %s", (_, o) => {
    expect(compsOf(car(8_000), [...five().slice(0, 4), car(12_400, o as object)])).toMatchObject({ n: 4, strong: false });
  });
  it("bad news on one listing of a VIN takes it out on all of them", () => {
    const bad = car(12_400);
    expect(compsOf(car(8_000), [...five().slice(0, 4), bad, car(12_400, { vin: bad.vin, car: { accident: "reported" } })])).toMatchObject({ n: 4 });
  });
  it("one seller with most of them isn't the market", () => {
    expect(compsOf(car(8_000), five(12_000, { car: { dealer: "One Lot" } }))).toMatchObject({ n: 6, strong: false });
  });
  it("another car's missing fee never helps this one, and its own missing fee leaves nothing to claim", () => {
    const plain = compsOf(car(8_000), five(12_000, { car: { feesIncluded: null, state: "VA" } }));
    expect(plain.q1).toBe(compsOf(car(8_000), five()).q1);
    expect(compsOf(car(8_000, { car: { feesIncluded: null, state: "VA" } }), five())).toMatchObject({ strong: false, under: null });
  });
  it("far away costs more to get home, and that counts on both sides", () => {
    const far = { lat: 34.05, lng: -118.2, state: "CA" };
    expect(compsOf(car(11_000), five())).toMatchObject({ strong: true });
    expect(compsOf(car(11_000, { car: far }), five())).toMatchObject({ strong: false });
    expect(compsOf(car(11_000, { car: far }), five(12_000, { car: far }))).toMatchObject({ strong: true });
    // The others' vaguer trip isn't his saving: at home it's set against the least theirs could cost.
    const [near, away] = [compsOf(car(11_000), five()), compsOf(car(11_000), five(12_000, { car: far }))];
    expect(away.q1! - near.q1!).toBeLessThan(1_500);
  });
  it("without a ZIP it compares prices only and claims nothing", () => {
    expect(compsOf(car(6_000), five(), { zip: null })).toMatchObject({ on: "price", n: 6, strong: false, q1: 12_250 });
  });
  it("the work it needs now comes out of the saving", () => {
    const r = car(9_500);
    const c = ctx([r, ...five()]);
    const work = (high: number) => c.of(r, { mpg: 32, work: [{ id: "w", label: "Work", amount: { low: high, high }, source: null }] }).money!.comps.strong;
    expect([work(1_100), work(4_000)]).toEqual([true, false]);
  });
  it("many models in one pool don't mix, in any order, and a mark-up on miles is measured, not assumed", () => {
    const mixed = [...five(), ...five(20_000, { car: { model: "Camry", hybrid: true, year: 2019 } }), ...five(9_000, { car: { make: "Honda", model: "Civic" } })];
    const r = car(8_000);
    expect(compsOf(r, mixed)).toEqual(compsOf(r, five().map((x, k) => ({ ...x, id: k }))));
    expect(compsOf(r, [...mixed].reverse())).toEqual(compsOf(r, mixed));
    const line = Array.from({ length: 12 }, (_, k) => ({ cost: 15_000 * Math.exp(-0.000004 * k * 5_000), miles: 40_000 + k * 5_000, year: 2016 }));
    expect(fitSlopes(line).mile).toBeCloseTo(-0.000004, 8);
    expect(fitSlopes(line.slice(0, 5))).toEqual({ mile: 0, year: 0 });
    expect(fitSlopes(line.map((x) => ({ ...x, cost: 1 / x.cost })))).toEqual({ mile: 0, year: 0 });
  });
  it("a configuration is known or it isn't compared", () => {
    expect(configKey(car(1, { car: { model: "Camry Hybrid", hybrid: true, year: 2014 } }))).toBe("toyota|camry|hybrid|gen2012");
    expect(configKey(car(1, { car: { make: "Honda", model: "Accord Plug-in Hybrid", hybrid: true, year: 2014 } }))).not.toBe(configKey(car(1, { car: { make: "Honda", model: "Accord Hybrid", hybrid: true, year: 2014 } })));
    expect(configKey(car(1, { car: { hybrid: null } }))).toBeNull();
    const pool = buildPool(five(), { state: "NJ", zip: ZIP, prefs: prefs(), fuelPrice: 3, now: NOW });
    expect(compare(car(8_000, { car: { miles: 0 } }), { cash: { low: 1, high: 1 }, delivered: { low: 1, high: 1 } }, pool)).toMatchObject({ n: 0, strong: false });
  });
  it("a listing with no cash price has no money, and can't be trusted", () => {
    const r = car(600, { car: { adText: "$600 down" } });
    expect(ctx([r]).of(r, { mpg: 32 })).toEqual({ money: null, mismatches: [], trusted: false });
    const ok = car(9_000);
    expect(ctx([ok]).of(ok, { mpg: 32 })).toMatchObject({ mismatches: [], trusted: true });
  });
});

describe("reliability groups", () => {
  const gate = (id: GateId, state: Gate["state"] = "pass", evidence = ["e1"]) => ({ id, state, text: `${id}: ${state}`, evidence });
  const all = (o: Partial<Record<GateId, Gate["state"]>> = {}) => (["service", "battery", "recalls", "mechanical"] as const).map((id) => gate(id, o[id] ?? "pass"));
  const of = (model: string, hybrid: boolean, gates = all(), make = "Honda") => reliabilityOf({ car: { make, model, hybrid }, gates });
  it("its own records first, then what's published, each with its evidence", () => {
    const r = of("Accord Hybrid", true);
    expect(r.group).toBe("well-supported");
    expect(r.support.filter((s) => s.about === "condition").every((s) => s.evidence.length)).toBe(true);
    expect(r.support.find((s) => s.about === "powertrain")).toMatchObject({ source: { href: expect.stringContaining("iseecars.com") } });
    expect(of("Sonata Hybrid", true, all(), "Hyundai").group).toBe("mixed");
    expect(of("Corolla", false, all({ battery: "na" }), "Toyota").group).toBe("supported");
  });
  it("no evidence is its own group, whatever the badge says", () => {
    expect(of("Accord Hybrid", true, []).group).toBe("not-enough");
    expect(of("Accord Hybrid", true, all({ battery: "pending" })).group).toBe("not-enough");
    expect(of("Accord Hybrid", true, [gate("service", "pass", []), ...all().slice(1)]).group).toBe("not-enough");
    expect(of("Accord Hybrid", true, all({ service: "na", battery: "na", recalls: "na", mechanical: "na" })).group).toBe("not-enough");
    expect(of("Accord Hybrid", true, all({ service: "pending", mechanical: "conflict" })).group).toBe("against");
  });
  it("a figure is never borrowed from another version", () => {
    expect(lasting({ make: "Honda", model: "Accord", hybrid: null })).toBeNull();
    expect(lasting({ make: "Honda", model: "Accord Plug-in", hybrid: true })).toBeNull();
    expect(lasting({ make: "Toyota", model: "Corolla", hybrid: true })).toBeNull();
    expect(lasting({ make: "Honda", model: "Civic Hatchback", hybrid: false })).toBeNull();
    expect(lasting({ make: "Lexus", model: "ES 300h", hybrid: true })).toBe(5.1);
    expect(lasting({ make: "Scion", model: "iA", hybrid: false })).toBeNull();
  });
});

const entry = (id: string, o: Partial<RankInput> = {}): RankInput => ({ id, name: `Car ${id}`, reliability: "supported", mpg: 35, cash: { low: 12_000, high: 12_000 }, life: "inside", miles: 60_000, fiveYear: { low: 20_000, high: 24_000 }, ...o });
const ids = (xs: RankInput[]) => rankCars(xs, NATIONWIDE_SEDAN).order.map((c) => c.id).join("");

describe("the order", () => {
  it.each<[RankKey, Partial<RankInput>, Partial<RankInput>]>([
    ["reliability", { reliability: "well-supported", mpg: 30 }, { mpg: 50 }], ["combined_mpg", { mpg: 36, cash: { low: 20_000, high: 20_000 } }, { cash: { low: 5_000, high: 5_000 } }], ["cash_price", { cash: { low: 9_000, high: 9_500 }, life: "past" }, {}],
    ["remaining_life", { life: "inside", miles: 90_000 }, { life: "passes" }], ["odometer", { miles: 50_000, fiveYear: { low: 90_000, high: 95_000 } }, {}], ["five_year_cost", { fiveYear: { low: 10_000, high: 12_000 } }, {}],
  ])("%s decides when everything before it is level", (key, better, worse) => {
    const cars = [entry("a", worse), entry("b", better)];
    const r = rankCars(cars, NATIONWIDE_SEDAN);
    expect(r.order.map((c) => c.id)).toEqual(["b", "a"]);
    expect(r.decidedBy).toBe(key);
    expect(r.reverse[0].length).toBeGreaterThan(20);
    expect(rankCars([...cars].reverse(), NATIONWIDE_SEDAN).order).toEqual(r.order);
  });
  it("overlapping ranges are level and the next key decides; not known comes last; a true tie goes to the offer's id", () => {
    expect(ids([entry("a", { cash: { low: 11_000, high: 12_500 }, miles: 70_000 }), entry("b", { cash: { low: 12_400, high: 13_000 } })])).toBe("ba");
    expect(ids([entry("a", { mpg: null }), entry("b", { mpg: 30 })])).toBe("ba");
    expect(ids([entry("b"), entry("c"), entry("a")])).toBe("abc");
    expect(rankCars([entry("b"), entry("a")], NATIONWIDE_SEDAN)).toMatchObject({ decidedBy: null, reverse: [expect.stringMatching(/^Nothing measured separates/)] });
    // An open top is level with everything above its low end, never cheaper for being unknown.
    expect(ids([entry("a", { cash: { low: 11_000, high: null }, miles: 90_000 }), entry("b")])).toBe("ba");
  });
  it("is one total order for any cars in any order, and never puts a certain loser first", () => {
    let s = 7;
    const rnd = () => ((s = (s * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const range = (base: number, step: number) => { const low = base + Math.floor(rnd() * 8) * step; return { low, high: rnd() < 0.1 ? null : low + Math.floor(rnd() * 4) * step }; };
    for (let k = 0; k < 400; k++) {
      const cars = Array.from({ length: 2 + Math.floor(rnd() * 9) }, (_, j) => entry(String.fromCharCode(97 + j), { reliability: pick(GROUPS.slice(0, 2)), mpg: pick([33, 35, null]), cash: rnd() < 0.05 ? null : range(9_000, 500), life: pick(["inside", "passes", "past", null] as const), miles: pick([50_000, 70_000, null]), fiveYear: rnd() < 0.1 ? null : range(20_000, 1_000) }));
      const order = rankCars(cars, NATIONWIDE_SEDAN).order;
      expect(new Set(order).size).toBe(cars.length);
      const shuffled = cars.map((c) => ({ c, x: rnd() })).sort((a, b) => a.x - b.x).map((y) => y.c);
      expect(rankCars(shuffled, NATIONWIDE_SEDAN).order.map((c) => c.id)).toEqual(order.map((c) => c.id));
      // Among cars level on reliability and MPG, one certainly cheaper is always above.
      for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
        const [a, b] = [order[i], order[j]];
        const g = GROUPS.indexOf(a.reliability) - GROUPS.indexOf(b.reliability);
        expect(g).toBeLessThanOrEqual(0);
        if (g === 0) expect(a.mpg ?? 0).toBeGreaterThanOrEqual(b.mpg ?? 0);
        if (g === 0 && a.mpg === b.mpg && a.cash && b.cash && b.cash.high != null) expect(b.cash.high).toBeGreaterThanOrEqual(a.cash.low);
      }
    }
  });
  it("shows the lowest five-year cost beside a different winner, and what could change the choice", () => {
    const r = rankCars([entry("a", { mpg: 45, fiveYear: { low: 26_000, high: 29_000 } }), entry("b", { fiveYear: { low: 18_000, high: 20_000 } }), entry("c", { fiveYear: { low: 1, high: null } })], NATIONWIDE_SEDAN);
    expect(r.order[0].id).toBe("a");
    expect(r.cheapest).toMatchObject({ car: { id: "b" }, text: "Car b costs less over five years: $18,000 to $20,000 against $26,000 to $29,000, before insurance." });
    expect(rankCars([entry("a", { mpg: 45 }), entry("b", { fiveYear: { low: 19_000, high: 23_000 } })], NATIONWIDE_SEDAN).cheapest!.text).toMatch(/overlap/);
    expect(rankCars([entry("a")], NATIONWIDE_SEDAN)).toMatchObject({ cheapest: null, decidedBy: null });
    expect(rankCars([], NATIONWIDE_SEDAN)).toEqual({ order: [], decidedBy: null, cheapest: null, reverse: [] });
  });
  it("a life band needs miles nobody disputes", () => {
    expect([lifeBand(60_000, null), lifeBand(120_000, null), lifeBand(120_000, 5_000), lifeBand(190_000, null), lifeBand(null, null), lifeBand(60_000, null, true)]).toEqual(["inside", "passes", "inside", "past", null, null]);
    expect(rankInputOf({ id: "x", name: "x", r: car(9_000, { car: { miles: 0 } }), money: null, mpg: 35, reliability: "supported", prefs: prefs() })).toMatchObject({ miles: null, life: null, cash: null });
  });
  it("held cars are lined up for checking, never one that failed, and never called good", () => {
    const held = (id: string, o: Partial<HeldInput>): HeldInput => ({ ...entry(id), open: ["service records"], failed: false, saving: false, ...o });
    const p = promising([held("a", {}), held("b", { saving: true, open: ["title", "service records"] }), held("c", { failed: true, saving: true }), held("d", { open: [] })], NATIONWIDE_SEDAN);
    expect(p.map((x) => x.car.id)).toEqual(["b", "d", "a"]);
    expect(p[0].why).toBe("Still checking: title, service records. Its price holds up against cars like it.");
    expect(p.map((x) => x.why).join()).not.toMatch(/\b(?:best|good|great|recommend|buy)\b/i);
  });
});
