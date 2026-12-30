/** Attempts to disprove a saving the nationwide profile claims. Every car here is made up; random ones come from a saved seed. */
import { describe, expect, it } from "vitest";
import { feeMoved } from "@/lib/deal/offers";
import { readPriceTerms } from "@/lib/deal/price-terms";
import { NO_PREFS } from "@/lib/patient/prefs";
import { knownCar, type KnownRow } from "@/lib/searches/known";
import type { Reviewed } from "@/lib/searches/review";
import { cashPrice } from "./cash";
import { moneyContext } from "./context";
import { moneyFor, sumLines, type MoneyInput } from "./money";
import { recheckClaim, recompute } from "./recompute";
import { referenceCost, referenceSaving } from "./reference";

const NOW = new Date("2026-12-27T17:00:00Z");
const SEED = 20_261_230;
type Over = Partial<Omit<Reviewed, "car">> & { car?: object };
const car = (id: number, price: number, o: Over = {}): Reviewed => ({
  id, searchId: 1, url: `https://dealer${id}.example/used/${id}`, vin: `TSTVN000000${String(id).padStart(6, "0")}`, price, cost: price, flags: [], stop: false, titleRisk: false, maybeSold: false, alsoOn: [], source: "dealer", research: null, track: null,
  lastSeen: "2026-12-27T12:00:00Z", firstSeen: "2026-12-20T12:00:00Z", prices: [], ...o,
  car: { year: 2016, make: "Toyota", model: "Corolla", hybrid: false, trim: "LE", miles: 80_000, seller: "dealer", feesIncluded: true, dealer: `Dealer ${id}`, accident: null, state: "NJ", lat: 40.7, lng: -74.2, ...(o.car ?? {}) },
}) as unknown as Reviewed;
const moneyOf = (r: Reviewed, others: Reviewed[]) => moneyContext({ rows: [r, ...others], prefs: NO_PREFS, zip: "07030", fuelPrice: 3, now: NOW }).of(r, { mpg: 32 });
const compsOf = (r: Reviewed, others: Reviewed[]) => moneyOf(r, others).money!.comps;
const market = (n = 6, o: Over = {}) => Array.from({ length: n }, (_, k) => car(100 + k, 12_000 + k * 200, o));

describe("a saving that isn't one", () => {
  it.each<[string, Over, RegExp]>([
    ["a branded title", { car: { titleBranded: true } }, /branded title/],
    ["a branded title in its history", { car: { history: { title: "branded" } } }, /branded title/],
    ["a reported accident", { car: { accident: "reported" } }, /accident or damage/],
    ["damage in its history", { car: { history: { accidents: 0, damageReported: true } } }, /accident or damage/],
    ["nothing settling its title", { titleRisk: true }, /settles its title/],
    ["a stop finding", { stop: true }, /doesn't add up/],
  ])("condition: %s explains the price, and its figures still show", (_, o, why) => {
    const c = compsOf(car(1, 8_000, o), market());
    expect(c).toMatchObject({ n: 6, strong: false, room: null });
    expect(c.under).toBeGreaterThan(0);
    expect(c.text).toMatch(why);
  });
  it("bad news on another listing of its VIN counts against it too", () => {
    const r = car(1, 8_000);
    expect(compsOf(r, [...market(), car(2, 8_100, { vin: r.vin, car: { accident: "reported" } })])).toMatchObject({ strong: false });
  });
  it("one car copied under other VINs is one car, and never this car's own copy", () => {
    const four = market(4);
    const copies = [1, 2, 3].map((k) => car(200 + k, 12_000 + k * 50, { car: { miles: 84_312 } }));
    expect(compsOf(car(1, 8_000), [...four, ...copies])).toMatchObject({ n: 5 });
    expect(compsOf(car(1, 8_000), [...four.slice(0, 3), ...copies])).toMatchObject({ n: 4, strong: false });
    expect(compsOf(car(1, 8_000, { car: { miles: 84_312 } }), [...four, copies[0]])).toMatchObject({ n: 4, strong: false });
  });
  it.each([["no date", "not a date"], ["a date still to come", "2027-03-01T00:00:00Z"]])("a price with %s isn't today's market", (_, lastSeen) => {
    expect(compsOf(car(1, 8_000), [...market(4), car(300, 12_500, { lastSeen })])).toMatchObject({ n: 4, strong: false });
  });
  it("the same drive home costs the others no more than it costs this car", () => {
    const far = { lat: 34.05, lng: -118.2, state: "CA" };
    // The same ask, the same town: whatever is claimed, it can't be the fuel.
    const c = compsOf(car(1, 12_000, { car: far }), Array.from({ length: 5 }, (_, k) => car(100 + k, 12_000, { car: { ...far, miles: 80_000 } })));
    expect(c.under).toBeLessThanOrEqual(0);
    expect(c.strong).toBe(false);
  });
  it("a lower trim isn't cheap for costing less than a better one", () => {
    expect(compsOf(car(1, 8_000, { car: { trim: "L" } }), market())).toMatchObject({ n: 0, strong: false });
  });
  it("cars whose trim nobody named aren't its trim when the only named one is another, with or without its own VIN or a likely price", () => {
    const unnamed = Array.from({ length: 5 }, (_, k) => car(100 + k, 15_000 + k, { car: { trim: null } }));
    const xse = car(50, 15_500, { car: { trim: "XSE" } });
    for (const r of [car(1, 6_000), car(1, 9_000, { vin: null })]) expect(compsOf(r, [xse, ...unnamed])).toMatchObject({ n: 0, strong: false });
    expect(compsOf(car(1, 9_000), unnamed)).toMatchObject({ n: 5, strong: true });
  });
  it("a car whose ad and VIN disagree on the fuel is compared with neither kind, and is nobody's comparison", () => {
    const record = (hybrid: string) => ({ buyer: { vin: { year: 2016, clean: true, note: "" }, spec: { hybrid, mpg: null, body: { kind: "sedan" } } } }) as unknown as Over;
    const hybrids = market(6, { car: { hybrid: true } });
    expect(compsOf(car(1, 8_000, { ...record("hybrid"), car: { hybrid: true } }), hybrids)).toMatchObject({ n: 6, strong: true });
    expect(compsOf(car(1, 8_000, { ...record("none"), car: { hybrid: true } }), hybrids)).toMatchObject({ n: 0, strong: false });
    expect(compsOf(car(1, 8_000, { ...record("plugin"), car: { hybrid: true } }), hybrids)).toMatchObject({ n: 0, strong: false });
    const mislabelled = market(6, record("hybrid"));
    expect(compsOf(car(1, 8_000), mislabelled)).toMatchObject({ n: 0, strong: false });
    // The second working-out says so on its own.
    const r = car(1, 8_000);
    const m = moneyOf(r, market()).money!;
    expect(recheckClaim(r, [r, ...mislabelled], m, NOW)).toContainEqual({ field: "cars like it", said: 6, again: 0 });
  });
  it("one VIN on two sites at one price, read together: the same one speaks for it whatever their order", () => {
    const [a, b] = [car(200, 12_000), car(201, 12_000, { car: { trim: null } })];
    const twin = { ...b, vin: a.vin } as Reviewed;
    const rest = [...market(4), car(50, 13_000, { car: { trim: "XSE" } })];
    expect(compsOf(car(1, 8_000), [...rest, twin, a])).toEqual(compsOf(car(1, 8_000), [...rest, a, twin]));
  });
  it("with few cars the claim says so; far under them all it doesn't", () => {
    const near = compsOf(car(1, 12_150), market(5));
    expect(near).toMatchObject({ strong: true });
    expect(near.text).toMatch(/5 cars are too few to be sure of that/);
    expect(compsOf(car(1, 8_000), market(5)).text).not.toMatch(/too few/);
  });
});

describe(`what may never help a claim (seed ${SEED})`, () => {
  let s = SEED;
  const rnd = () => ((s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0) / 4_294_967_296);
  const boards = Array.from({ length: 150 }, (_, b) => {
    const others = Array.from({ length: 5 + Math.floor(rnd() * 9) }, (_, k) => car(1_000 * b + 10 + k, Math.round(10_500 + rnd() * 4_000)));
    return { r: car(1_000 * b + 1, Math.round(9_500 + rnd() * 3_000), { car: { feesIncluded: null, fee: { amount: 0, source: "ad" } } }), others };
  });
  it("taking away a car that costs more than it, or copying any, never adds to its saving", () => {
    let claims = 0;
    for (const { r, others } of boards) {
      const c = compsOf(r, others);
      if (c.strong) claims++;
      const dearest = [...others].sort((a, b) => b.price - a.price)[0];
      const less = compsOf(r, others.filter((x) => x !== dearest));
      expect(less.strong && !c.strong).toBe(false);
      const copied = others.flatMap((x, k) => [x, { ...x, id: 900_000 + k, url: `https://mirror.example/${x.id}` }]);
      expect(compsOf(r, copied)).toMatchObject({ n: c.n, q1: c.q1, strong: c.strong, sellers: c.sellers });
    }
    expect(claims).toBeGreaterThan(20);
    expect(claims).toBeLessThan(130);
  });
  it("a required fee, stated either way, only ever takes from it", () => {
    for (const { r, others } of boards) {
      const c = compsOf(r, others);
      const fee = Math.round(50 + rnd() * 1_500);
      for (const more of [{ fee: { amount: fee, source: "ad" } }, { priceTerms: { charges: [{ label: "protection package", amount: fee }] } }]) {
        const d = compsOf({ ...r, car: { ...r.car, ...more } } as Reviewed, others);
        expect(d.under!).toBeLessThanOrEqual(c.under! - fee);
        expect(d.strong && !c.strong).toBe(false);
      }
    }
  });
  it("the order of the cars changes nothing", () => {
    for (const { r, others } of boards.slice(0, 40)) {
      const mixed = others.map((x) => ({ ...x, car: { ...x.car, miles: 70_000 + Math.floor(rnd() * 20_000) } }) as Reviewed);
      const shuffled = [...mixed].map((x) => [rnd(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      expect(compsOf(r, shuffled)).toEqual(compsOf(r, mixed));
    }
  });
});

describe("facts that aren't an asking price", () => {
  it.each([[4_500, "Current bid: $4,500. Ends Friday."], [4_500, "Bidding starts at $4,500"], [5_200, "Winning bid $5,200"], [14_200, "Dealer invoice: $14,200"], [9_000, "Sold for $9,000 on December 1"]])("%i in \"%s\"", (price, text) => {
    expect(cashPrice({ price, text, now: NOW })).toMatchObject({ price: null, settled: false });
    const r = car(1, price, { car: { adText: text } });
    expect(moneyOf(r, market())).toEqual({ money: null, mismatches: [], trusted: false });
    expect(compsOf(car(1, 8_000), [...market(4), car(300, 12_500, { car: { adText: text.replace(/\$[\d,]+/, "$12,500") } })])).toMatchObject({ n: 4, strong: false });
  });
  it.each([[9_500, "Priced at invoice $9,500"], [9_500, "Below dealer invoice $9,500!"], [9_500, "Asking $9,500. A similar one sold for $11,000."], [9_500, "No bidding. $9,500."], [9_500, "This car is being sold for $9,500 cash."], [9_500, "Must be sold at $9,500 this week"], [9_500, "Below factory invoice $9,500"]])("%i in \"%s\" still is one", (price, text) => {
    expect(cashPrice({ price, text, now: NOW })).toMatchObject({ price: { low: price, high: price }, settled: true });
  });
});

describe("a package the price doesn't show", () => {
  const ad = (text: string, o: object = {}) => car(1, 11_000, { car: { adText: text, priceTerms: readPriceTerms(text), ...o } });
  it.each(["A mandatory protection package is added to every vehicle.", "Dealer add-ons are mandatory and not included in the price.", "Nitrogen and tint are not optional."])("no amount given (%s): no top, no saving, both workings-out agree", (text) => {
    const m = moneyOf(ad(text), market());
    expect(m).toMatchObject({ trusted: true, money: { cash: { low: 11_000, high: null }, comps: { strong: false } } });
  });
  it("a package with no price beside a fee that has one: both workings-out leave the top open", () => {
    const r = ad("A mandatory protection package is added to every vehicle.", { feesIncluded: null, priceTerms: { charges: [{ label: "processing fee", amount: 399 }] } });
    expect(moneyOf(r, market())).toMatchObject({ trusted: true, money: { cash: { low: 11_399, high: null }, comps: { strong: false } } });
  });
  it.each(["An optional protection package is available for $995.", "Nitrogen may be required on some vehicles.", "No mandatory add-ons!", "Tint included in our price, never added.", "Factory tint, premium package, all required service done at 60k."])("nothing hidden in \"%s\"", (text) => {
    expect(moneyOf(ad(text), market())).toMatchObject({ trusted: true, money: { cash: { low: 11_000, high: 11_000 }, comps: { strong: true } } });
  });
  it("\"all fees included\" and a required package on top: in the top, until the dealer says which", () => {
    const m = moneyOf(ad("Price includes all dealer fees. A mandatory $1,495 protection package will be added."), market());
    expect(m).toMatchObject({ trusted: true, money: { cash: { low: 11_000, high: 12_495 }, comps: { strong: false } } });
  });
  it("a charge that's \"not included in the price\" is on top; one that is, isn't", () => {
    expect(readPriceTerms("A mandatory $499 protection package is not included in the price.")?.charges).toMatchObject([{ amount: 499 }]);
    expect(readPriceTerms("The mandatory $499 protection package is included in the price.")?.charges).toBeUndefined();
  });
  it("accessories the ad leaves out of its price, with their amount, are added", () => {
    expect(readPriceTerms("Price excludes dealer installed accessories of $1,995 on every vehicle.")?.charges).toEqual([{ label: "required charge", amount: 1_995 }]);
  });
});

describe("a fee moved out of the price is no price drop", () => {
  const moved = { price: 11_966, prices: [{ p: 12_965, at: "2026-12-20T12:00:00Z" }, { p: 11_966, at: "2026-12-26T12:00:00Z" }], car: { feesIncluded: null } };
  it("by the fee, a charge, or all of them; any other difference is a drop", () => {
    const on = (o: object) => ({ seller: "dealer", fee: undefined, feesIncluded: null, priceTerms: null, ...o }) as unknown as Parameters<typeof feeMoved>[0];
    expect(feeMoved(on({ fee: { amount: 999, source: "ad" } }), 12_965, 11_966)).toBe(true);
    expect(feeMoved(on({ fee: { amount: 700, source: "dealer" }, priceTerms: { charges: [{ label: "etch", amount: 299 }] } }), 12_965, 11_966)).toBe(true);
    for (const [o, was] of [[{ fee: { amount: 999, source: "ad" } }, 13_465], [{ fee: { amount: 999, source: "cap" } }, 12_965], [{ feesIncluded: true, fee: { amount: 0, source: "included" } }, 12_965], [{ fee: { amount: 999, source: "ad" } }, 11_000]] as const) expect(feeMoved(on(o), was, 11_966)).toBe(false);
  });
  it("nor in the history of its listings", () => {
    const row = (fee: object | undefined): KnownRow => ({ url: "https://dealer.example/1", source: "dealer", price: 11_966, prices: moved.prices, first_seen: "2026-12-20T12:00:00Z", last_seen: "2026-12-26T12:00:00Z", car: { ...car(1, 11_966).car, feesIncluded: null, fee } as KnownRow["car"] });
    expect([row({ amount: 999, source: "ad" }), row(undefined)].map((r) => knownCar([r])?.dropped)).toEqual([null, 999]);
  });
});

describe(`against a reference in whole cents that shares no code or rate (seed ${SEED})`, () => {
  let s = SEED;
  const rnd = (lo: number, hi: number) => { s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0; return Math.round(lo + (s / 4_294_967_296) * (hi - lo)); };
  const input = (o: object = {}): MoneyInput => ({ price: 11_966, readAt: "2026-12-27T12:00:00Z", url: "https://dealer.example/1", state: "NJ", away: 700, mpg: 33, fuelPrice: 3, now: NOW, prefs: NO_PREFS, ...o, car: { year: 2016, seller: "dealer", fee: { amount: 999, source: "ad" }, feesIncluded: null, state: "OH", hybrid: false, miles: 60_000, priceTerms: null } }) as unknown as MoneyInput;
  it("worked by hand: $11,966 and a $999 fee is $12,965, $858.93 of tax, $13,930.43 with title and plates", () => {
    expect(referenceCost({ ask: 11_966_00, fee: 999_00, extras: [] })).toEqual({ cash: 12_965_00, low: 13_930_43, high: 13_955_43 });
  });
  it("the cost before the trip is within 50 cents a line of it, at both ends", () => {
    for (let k = 0; k < 500; k++) {
      const [ask, fee, extras] = [rnd(3_000, 40_000), rnd(1, 1_200), Array.from({ length: rnd(0, 2) }, () => rnd(20, 1_500))];
      const i = input({ price: ask });
      i.car = { ...i.car, fee: { amount: fee, source: "ad" }, priceTerms: { charges: extras.map((amount, n) => ({ label: `package ${n}`, amount })) } };
      const m = moneyFor(i)!;
      const own = sumLines(m.lines);
      const ref = referenceCost({ ask: ask * 100, fee: fee * 100, extras: extras.map((x) => x * 100) });
      expect(m.cash).toEqual({ low: ref.cash / 100, high: ref.cash / 100 });
      for (const e of ["low", "high"] as const) expect(Math.abs(own[e]! * 100 - ref[e])).toBeLessThanOrEqual(50 * m.lines.length);
    }
  });
  it("claims a saving exactly when the reference does, a few dollars of rounding aside", () => {
    let [yes, no] = [0, 0];
    for (let k = 0; k < 300; k++) {
      const asks = Array.from({ length: rnd(4, 14) }, () => rnd(10_000, 15_000));
      const ask = rnd(9_000, 13_000);
      const c = compsOf(car(1, ask), asks.map((x, n) => car(10 + n, x)));
      const ref = referenceSaving(ask * 100, asks.map((x) => x * 100));
      if (ref == null) { expect(c).toMatchObject({ strong: false, under: null }); continue; }
      expect(Math.abs(c.under! * 100 - ref)).toBeLessThanOrEqual(5_00);
      if (Math.abs(ref) > 5_00) expect(c.strong).toBe(ref > 0);
      if (ref > 0) yes++; else no++;
    }
    expect(Math.min(yes, no)).toBeGreaterThan(50);
  });
  it("the second working-out catches any one wrong amount, a total's or a line's", () => {
    const i = input({ work: [{ id: "tires", label: "Tires", amount: { low: 400, high: 600 }, source: null }] });
    const m = moneyFor(i)!;
    expect(recompute(i, m)).toEqual([]);
    const missed: string[] = [];
    let tried = 0;
    const walk = (o: Record<string, unknown>, path: string) => {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === "number") { o[k] = v + 37; tried++; if (!recompute(i, m).length) missed.push(path + k); o[k] = v; }
        else if (v && typeof v === "object" && k !== "comps") walk(v as Record<string, unknown>, `${path}${k}.`);
      }
    };
    walk(m as unknown as Record<string, unknown>, "");
    expect(tried).toBeGreaterThan(80);
    expect(missed).toEqual([]);
    expect(recompute({ ...i, car: { ...i.car, priceTerms: { condition: "dealer financing" } } }, m)).toContainEqual(expect.objectContaining({ field: "price" }));
  });
  it("and a saving claimed from too few cars, for a car with bad news, or against its own arithmetic", () => {
    const r = car(1, 8_000);
    const rows = [r, ...market()];
    const m = moneyOf(r, market()).money!;
    expect(m.comps.strong).toBe(true);
    expect(recheckClaim(r, rows, m, NOW)).toEqual([]);
    const claim = (o: object) => ({ ...m, comps: { ...m.comps, ...o } });
    expect(recheckClaim(r, rows.slice(0, 5), claim({ n: 4 }), NOW)).not.toEqual([]);
    expect(recheckClaim(r, rows, claim({ n: 9 }), NOW)).not.toEqual([]);
    expect(recheckClaim(r, rows, claim({ q1: m.delivered.high! }), NOW)).not.toEqual([]);
    expect(recheckClaim(r, rows, claim({ room: 9_999 }), NOW)).not.toEqual([]);
    expect(recheckClaim(r, rows, { ...m, delivered: { ...m.delivered, high: null } }, NOW)).not.toEqual([]);
    expect(recheckClaim(r, [...rows, car(2, 8_100, { vin: r.vin, car: { history: { accidents: 2 } } })], m, NOW)).toContainEqual(expect.objectContaining({ field: "saving" }));
    expect(recheckClaim(r, rows, claim({ strong: false, n: 0 }), NOW)).toEqual([]);
  });
});
