/**
 * The nationwide profile's money (the owner's acceptance rows about fees, conditions and unknown costs), and the second
 * working-out that has to agree with it. Every car here is made up.
 */
import { describe, expect, it } from "vitest";
import { readPriceTerms } from "@/lib/deal/price-terms";
import { STATES, type StateCode } from "@/lib/geo/zip";
import { NO_PREFS, type PatientPrefs } from "@/lib/patient/prefs";
import { cashPrice } from "./cash";
import { moneyFor, pickRoute, sumLines, upkeepRate, type MoneyInput } from "./money";
import { recompute } from "./recompute";
import type { Route } from "./types";

const NOW = new Date("2026-12-27T17:00:00Z");
const input = (o: Partial<Omit<MoneyInput, "car" | "prefs">> & { car?: Partial<MoneyInput["car"]>; prefs?: Partial<PatientPrefs> } = {}): MoneyInput => ({
  price: 12_000, readAt: "2026-12-27T12:00:00Z", url: "https://dealer.example/1", state: "NJ", away: 40, mpg: 33, fuelPrice: 3, now: NOW, ...o,
  car: { year: 2016, seller: "dealer", fee: undefined, feesIncluded: true, state: "NJ", hybrid: false, miles: 60_000, ...o.car }, prefs: { ...NO_PREFS, ...o.prefs },
});
const agreed = (i: MoneyInput) => {
  const m = moneyFor(i)!;
  expect(recompute(i, m)).toEqual([]);
  return m;
};

describe("the cash price", () => {
  const read = (price: number | null, text: string) => cashPrice({ price, text, terms: readPriceTerms(text), now: NOW });
  it.each([
    [600, "2012 Corolla, $600 down, drive today", "down-payment"], [600, "Only $600 down payment", "down-payment"], [1_500, "Down payment: $1,500. Bad credit ok", "down-payment"], [199, "Yours for $199 a month", "monthly"],
    [2_000, "$2,000 trade-in allowance", "trade-in"], [500, "$500 off this week", "discount"], [500, "$500 cash back", "discount"], [600, "$600 cash down", "down-payment"],
  ])("$%d in \"%s\" is never the price", (price, text, kind) => {
    const c = read(price, text);
    expect(c.price).toBeNull();
    expect(c.kept).toContainEqual({ kind, amount: price });
    expect(moneyFor(input({ price, car: { adText: text } }))).toBeNull();
  });
  it("$600 cash is a price when the listing says so", () => {
    expect(read(600, "Runs, needs work. $600 cash")).toMatchObject({ price: { low: 600, high: 600 }, settled: true });
    expect(agreed(input({ price: 600, car: { adText: "$600 cash, title in hand", seller: "private" } })).cash).toEqual({ low: 600, high: 600 });
  });
  it("a down payment beside a price is kept apart from it", () => {
    expect(read(11_900, "$11,900. As low as $600 down, $210/mo")).toMatchObject({ price: { low: 11_900, high: 11_900 }, settled: true, kept: [{ kind: "down-payment", amount: 600 }, { kind: "monthly", amount: 210 }] });
    expect(read(9_000, "Price is $9,000 down from $9,500")).toMatchObject({ price: { low: 9_000, high: 9_000 }, settled: true, kept: [] });
  });
  it("a finance-only price has no top until the cash price is known, and gives way to a stated one", () => {
    expect(read(14_900, "Finance price $14,900")).toMatchObject({ price: { low: 14_900, high: null }, settled: false });
    expect(read(14_900, "Cash price $16,900. Finance price $14,900")).toMatchObject({ price: { low: 16_900, high: 16_900 }, settled: true });
    expect(read(14_900, "Price requires dealer financing.")).toMatchObject({ price: { low: 14_900, high: null }, settled: false });
  });
  it("a conditional discount isn't earned: the price before it stands", () => {
    const c = cashPrice({ price: 11_966, terms: { promo: { from: 13_966, off: 2_000, price: 11_966 }, condition: "dealer financing" }, now: NOW });
    expect(c).toMatchObject({ price: { low: 13_966, high: 13_966 }, settled: false });
    expect(cashPrice({ price: 11_966, terms: { promo: { from: 13_966, off: 2_000, price: 11_966 }, dates: [{ from: null, to: "2026-12-01" }] }, now: NOW })).toMatchObject({ price: { low: 11_966, high: 13_966 } });
  });
  it("two cash prices are both kept, and nothing is a price where there's none", () => {
    expect(read(12_000, "Cash price $11,000")).toMatchObject({ price: { low: 11_000, high: 12_000 }, settled: false });
    expect(read(null, "Call for price")).toMatchObject({ price: null });
  });
});

describe("the seller's fees, once", () => {
  it("$14,876 + $85 + $37 is $14,998", () => {
    const priceTerms = { charges: [{ label: "doc processing", amount: 85 }, { label: "electronic filing fee", amount: 37 }] };
    expect(agreed(input({ price: 14_876, car: { feesIncluded: null, state: "CA", fee: { amount: 85, source: "ad" }, priceTerms } })).cash).toEqual({ low: 14_998, high: 14_998 });
    // The same amounts, with the fee only among the charges.
    expect(agreed(input({ price: 14_876, car: { feesIncluded: null, state: "CA", priceTerms } })).cash).toEqual({ low: 14_998, high: 14_998 });
  });
  it("$11,966 and a mandatory $999 is $12,965 before other costs, as a fee or as a charge", () => {
    expect(agreed(input({ price: 11_966, car: { feesIncluded: null, state: "VA", fee: { amount: 999, source: "ad" } } })).cash).toEqual({ low: 12_965, high: 12_965 });
    expect(agreed(input({ price: 11_966, car: { feesIncluded: null, state: "VA", priceTerms: { charges: [{ label: "dealer fee", amount: 999 }] } } })).cash).toEqual({ low: 12_965, high: 12_965 });
    // A required package besides an unstated dealer fee: at least that much, with no top.
    expect(agreed(input({ price: 11_966, car: { feesIncluded: null, state: "VA", priceTerms: { charges: [{ label: "protection package", amount: 999 }] } } })).cash).toEqual({ low: 12_965, high: null });
  });
  it("a fee already in the price is never added", () => {
    for (const car of [{ feesIncluded: true, fee: { amount: 999, source: "ad" as const } }, { feesIncluded: null, fee: { amount: 0, source: "included" as const } }]) {
      const m = agreed(input({ car }));
      expect(m.cash).toEqual({ low: 12_000, high: 12_000 });
      expect(m.lines.find((l) => l.id === "fee")).toMatchObject({ amount: { low: 0, high: 0 } });
    }
  });
  it("an unstated fee is a legal limit or unknown, never $0", () => {
    expect(agreed(input({ car: { feesIncluded: null, state: "NY" } })).cash).toEqual({ low: 12_000, high: 12_175 });
    const m = agreed(input({ car: { feesIncluded: null, state: "VA" } }));
    expect(m.cash).toEqual({ low: 12_000, high: null });
    expect(m.lines.find((l) => l.id === "fee")).toMatchObject({ amount: null, basis: "unknown" });
    expect(m.delivered.high).toBeNull();
  });
});

describe("getting it home", () => {
  it("taxes it where he registers it, with the dealer's fee in", () => {
    const tax = agreed(input({ price: 10_000, car: { feesIncluded: null, state: "PA", fee: { amount: 400, source: "ad" } } })).lines.find((l) => l.id === "tax")!;
    // 6.625% of $10,400, a $60 title and $46.50 registration; $25 more over 3,500 lb.
    expect(tax).toMatchObject({ amount: { low: 796, high: 821 }, basis: "law" });
    const pa = agreed(input({ state: "PA" }));
    expect(pa.lines.find((l) => l.id === "registration")).toMatchObject({ amount: null });
    expect(pa.delivered.high).toBeNull();
  });
  it("without a ZIP the ranges stay open and say so", () => {
    const m = agreed(input({ state: null, away: null }));
    expect(m.cheaper).toBeNull();
    expect(m.delivered).toEqual({ low: 12_100, high: null });
    expect(m.routes).toHaveLength(2);
    expect(m.routes.flatMap((x) => x.lines).filter((l) => l.note.includes("Set your ZIP"))).not.toHaveLength(0);
    expect(m.routes.every((x) => x.walkAway.high === null)).toBe(true);
  });
  it("both ways include the visit, the inspection and the way back; only driving has a permit, fuel and a spare day", () => {
    const m = agreed(input({ away: 900, car: { state: "FL" } }));
    const [drive, ship] = m.routes;
    expect(drive.lines.map((l) => l.id)).toEqual(["visit", "tolls", "lodging", "inspection", "permit", "fuel", "contingency"]);
    expect(ship.lines.map((l) => l.id)).toEqual(["visit", "lodging", "inspection", "transport"]);
    expect(ship.lines[0]).toMatchObject({ label: "Flying to see it and back", amount: { low: 396, high: 616 } });
    for (const x of m.routes) {
      expect(sumLines(x.lines)).toEqual(x.total);
      expect(x.lines.every((l) => l.basis === "estimate" && /read 2026|MPG at|Usual price|federal rate/.test(l.note))).toBe(true);
      // Walking away still costs the trip both ways and, at the most, the inspection.
      expect(x.walkAway.low).toBeGreaterThanOrEqual(396);
      expect(x.walkAway.high).toBeGreaterThan(x.walkAway.low);
    }
    expect(m.cheaper).toBe("drive");
    expect(m.safety).toMatch(/hours at the wheel/);
    expect(m.delivered.high).toBe(m.cash.high! + m.lines.find((l) => l.id === "tax")!.amount!.high! + drive.total.high!);
  });
  it("a car that can't be driven is shipped, and one near home is fetched", () => {
    const m = agreed(input({ away: 900, unsafe: "An open recall says not to drive it" }));
    expect(m.routes.map((x) => x.kind)).toEqual(["ship"]);
    expect(m).toMatchObject({ cheaper: "ship", safety: "An open recall says not to drive it" });
    const near = agreed(input({ away: 20 }));
    expect(near.cheaper).toBe("drive");
    expect(near.routes[0].lines[0].label).toBe("Someone drives you there and goes home");
  });
  it("across the sea nothing is guessed", () => {
    const m = agreed(input({ away: 2_400, state: "CA", car: { state: "HI" } }));
    expect(m.routes.map((x) => x.kind)).toEqual(["ship"]);
    expect(m.routes[0].lines.find((l) => l.id === "transport")).toMatchObject({ amount: null, basis: "unknown" });
  });
  it("his own numbers and a carrier's quote replace the estimates, and say which they are", () => {
    const shipLine = (o: Parameters<typeof input>[0]) => agreed(input({ away: 1_000, ...o })).routes.find((x) => x.kind === "ship")!.lines.find((l) => l.id === "transport")!;
    expect(shipLine({})).toMatchObject({ amount: { low: 700, high: 1_500 }, basis: "estimate" });
    expect(shipLine({ prefs: { perMile: { low: 60, high: 90 } } })).toMatchObject({ amount: { low: 600, high: 1_170 }, basis: "stated" });
    expect(shipLine({ shipQuote: { amount: 875, from: "Carrier's written quote", at: "2026-12-26T00:00:00Z" } })).toMatchObject({ amount: { low: 875, high: 875 }, basis: "quote" });
    const fixed = agreed(input({ away: 1_000, prefs: { tripFixed: { low: 300, high: 450 } } })).routes[0];
    expect(fixed.lines.map((l) => l.id)).toEqual(["visit", "inspection", "permit", "fuel", "contingency"]);
  });
  it("an open top never beats a known one", () => {
    const way = (kind: Route["kind"], low: number, high: number | null): Route => ({ kind, total: { low, high }, lines: [], walkAway: { low: 0, high: 0 } });
    expect(pickRoute([way("drive", 100, null), way("ship", 900, 1_500)])!.kind).toBe("ship");
    expect(pickRoute([way("drive", 100, 1_600), way("ship", 900, 1_500)])!.kind).toBe("ship");
    expect(pickRoute([way("drive", 100, null), way("ship", 900, null)])).toBeNull();
  });
});

describe("five years", () => {
  it("fuel is yearly miles × 5 ÷ MPG × the price, and insurance stays apart", () => {
    const m = agreed(input({ prefs: { milesPerYear: 11_000 } }));
    expect(m.years!.base.find((l) => l.id === "fuel")!.amount).toEqual({ low: 5_000, high: 5_000 });
    expect(m.fiveYear!.unresolved[0]).toMatch(/insurance/);
    expect(JSON.stringify(m.years)).not.toMatch(/insurance|loan|principal/i);
    expect(m.fiveYear!.low.high!).toBeLessThan(m.fiveYear!.base.low);
    expect(m.fiveYear!.base.high!).toBeLessThan(m.fiveYear!.high.low);
  });
  it("one job is paid for once, whatever lists it; a job with no price leaves the top open", () => {
    const tires = { id: "tires", label: "Four tires", amount: { low: 500, high: 700 }, source: null };
    const [none, once, twice] = [[], [tires], [tires, { ...tires, label: "Overdue: tires" }]].map((work) => agreed(input({ work })));
    expect(once.fiveYear!.base.low - none.fiveYear!.base.low).toBe(500);
    expect(twice.fiveYear).toEqual(once.fiveYear);
    expect(once.delivered).toEqual(none.delivered);
    expect(agreed(input({ work: [{ ...tires, amount: null }] })).fiveYear!.base.high).toBeNull();
  });
  it("with five years in doubt the high case buys a second car, and no miles left are named", () => {
    const [sure, old] = [agreed(input({ car: { miles: 60_000 } })), agreed(input({ car: { miles: 140_000 } }))];
    expect(sure.years!.high.some((l) => l.id === "replacement")).toBe(false);
    expect(old.years!.high.some((l) => l.id === "replacement")).toBe(true);
    expect(old.years!.base).toEqual(sure.years!.base);
    expect(old.fiveYear!.high.low).toBeGreaterThan(sure.fiveYear!.high.low);
    expect(JSON.stringify(old)).not.toMatch(/miles (?:left|remaining)/i);
    expect(agreed(input({ car: { miles: null } })).years!.high.some((l) => l.id === "replacement")).toBe(true);
  });
  it("isn't worked out without a confirmed MPG", () => {
    const m = agreed(input({ mpg: null }));
    expect(m.fiveYear).toBeNull();
    expect(m.notes[0]).toMatch(/MPG isn't confirmed/);
  });
  it("upkeep never falls with age, and the cases stay in order", () => {
    for (let age = 1; age < 25; age++) for (const hybrid of [true, false]) {
      const at = (s: "low" | "base" | "high", y = age) => upkeepRate(s, y, hybrid, 25_000);
      expect(at("low")).toBeLessThan(at("base"));
      expect(at("base")).toBeLessThanOrEqual(at("high"));
      expect(at("base", age + 1)).toBeGreaterThanOrEqual(at("base"));
    }
  });
});

// ---------- the second working-out ----------

function random(seed: number) {
  let s = seed;
  return () => ((s = (s * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
}
function anyInput(rnd: () => number): MoneyInput {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const n = (lo: number, hi: number) => Math.round(lo + rnd() * (hi - lo));
  const maybe = <T,>(p: number, x: () => T) => (rnd() < p ? x() : null);
  const codes = Object.keys(STATES) as StateCode[];
  const price = n(900, 34_000);
  const range = (lo: number, hi: number) => { const a = n(lo, hi); return { low: a, high: a + n(0, hi) }; };
  const charges = Array.from({ length: n(0, 3) }, () => ({ label: pick(["electronic filing fee", "doc fee", "protection package", "dealer fee", "nitrogen"]), amount: n(20, 1_500) }));
  const off = n(100, 2_500);
  return {
    price, readAt: "2026-12-26T10:00:00Z", url: "https://dealer.example/x", state: maybe(0.9, () => (rnd() < 0.5 ? "NJ" : pick(codes))), away: maybe(0.9, () => rnd() * (rnd() < 0.4 ? 200 : 2_700)), mpg: maybe(0.9, () => n(30, 57)),
    fuelPrice: maybe(0.8, () => 2 + rnd() * 3), now: NOW, newPrice: maybe(0.3, () => n(15_000, 45_000)), unsafe: maybe(0.1, () => "Don't drive it"), doubts: rnd() < 0.1 ? ["The engine smokes"] : [],
    shipQuote: maybe(0.15, () => ({ amount: n(300, 2_500), from: "Quote", at: "2026-12-26" })),
    work: Array.from({ length: n(0, 3) }, () => ({ id: pick(["tires", "brakes", "battery"]), label: "Work", amount: maybe(0.85, () => (rnd() < 0.1 ? { low: n(50, 900), high: null } : range(50, 1_800))), source: null })),
    car: {
      year: maybe(0.95, () => n(2010, 2027)), seller: pick(["dealer", "dealer", "private", null] as const), feesIncluded: pick([true, null, null, false]), state: maybe(0.9, () => pick(codes)), hybrid: pick([true, false, null]), miles: maybe(0.95, () => n(500, 260_000)),
      fee: pick([undefined, { amount: null, source: "unknown" as const }, { amount: n(0, 1_200), source: "ad" as const }, { amount: 175, source: "cap" as const }, { amount: 0, source: "included" as const }]),
      priceTerms: { charges, ...(rnd() < 0.15 ? { promo: { from: price + off, off, price } } : {}), ...(rnd() < 0.1 ? { condition: pick(["dealer financing", "a trade-in", "a printed copy of the page"] as const) } : {}) },
    },
    prefs: { ...NO_PREFS, milesPerYear: maybe(0.5, () => n(3_000, 25_000)), perMile: maybe(0.2, () => range(40, 120)), tripFixed: maybe(0.2, () => range(50, 600)), inspection: maybe(0.2, () => range(80, 300)), localMiles: maybe(0.2, () => n(20, 400)) },
  };
}

describe("worked out twice", () => {
  it("agrees on 4,000 made-up cars, ranges the right way round, lines adding up to their totals", () => {
    const rnd = random(20_261_227);
    for (let k = 0; k < 4_000; k++) {
      const i = anyInput(rnd);
      const m = moneyFor(i)!;
      const diff = recompute(i, m);
      if (diff.length) throw new Error(`case ${k}: ${JSON.stringify(diff.slice(0, 3))} from ${JSON.stringify(i)}`);
      for (const x of [m.cash, m.delivered, ...m.routes.flatMap((y) => [y.total, y.walkAway]), ...(m.fiveYear ? [m.fiveYear.low, m.fiveYear.base, m.fiveYear.high] : [])]) if (x.high != null && x.high < x.low) throw new Error(`case ${k}: ${x.low} over ${x.high}`);
      const way = m.routes.find((y) => y.kind === m.cheaper);
      if (way && sumLines([...m.lines, ...way.lines]).low !== m.delivered.low) throw new Error(`case ${k}: lines don't add up`);
    }
  });
  it("catches each wrong total, and a wrong choice of route", () => {
    const i = input({ away: 700, car: { state: "OH" }, work: [{ id: "tires", label: "Tires", amount: { low: 400, high: 600 }, source: null }] });
    const m = moneyFor(i)!;
    expect(recompute(i, m)).toEqual([]);
    const up = (x: { low: number; high: number | null }) => ({ ...x, high: x.high! + 37 });
    const wrong = [
      { ...m, cash: up(m.cash) }, { ...m, delivered: up(m.delivered) }, { ...m, delivered: { ...m.delivered, high: null } }, { ...m, delivered: { low: Number.NaN, high: m.delivered.high } }, { ...m, cheaper: "ship" as const }, { ...m, routes: m.routes.slice(1) },
      { ...m, routes: m.routes.map((x) => ({ ...x, walkAway: up(x.walkAway) })) }, { ...m, fiveYear: { ...m.fiveYear!, base: up(m.fiveYear!.base) } }, { ...m, fiveYear: null }, { ...m, asked: { ...m.asked, price: { low: 11_000, high: 11_000 } } },
    ];
    for (const x of wrong) expect(recompute(i, x)).not.toEqual([]);
  });
});
