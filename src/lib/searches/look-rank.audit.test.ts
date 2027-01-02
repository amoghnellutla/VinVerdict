/** "Lower miles + good price" (./look-rank): the order, its limits, and the sentences that explain it. Made-up figures. */
import { describe, expect, it } from "vitest";
import { boardOf, NOW, ready, type Spec } from "./fixtures/look-cars";
import { clearlyBetter, flipAt, inLookOrder, mostCost, nextLike, orderWords, pairWords, rankAll, RANK_VERSION, SCALE, WEIGHT, type Ranked } from "./look-rank";
import { synthVin } from "./replay/harness";

const ranked = (specs: Spec[], home: (n: number) => number | null = () => null): { rank: Ranked }[] => {
  // The board sorts them its own way: back to the order the test names them in.
  const by = new Map(boardOf(specs, (r) => ready(r)).map((x) => [x.r.vin!, x]));
  const list = specs.map((s) => by.get(synthVin(s.n))!);
  return rankAll(list.map((x) => ({ x, key: x.r.vin!, name: `${x.r.car.year} ${x.r.car.model}`, home: home(x.r.car.miles ?? 0) })), NOW).map((rank) => ({ rank }));
};
const miles = (xs: { rank: Ranked }[]) => xs.map((x) => x.rank.miles);
/** The same shuffle every time. */
const shuffled = <T,>(xs: T[], seed: number): T[] => xs.map((x, k) => ({ x, o: Math.imul((k + 1) * 2_654_435_761 + seed * 97, 1_540_483_477) >>> 0 })).sort((a, b) => a.o - b.o).map((y) => y.x);

describe("the score", () => {
  it("40, 15, 30 and 15, all between 0 and 100", () => {
    expect(WEIGHT).toEqual({ miles: 40, yearly: 15, price: 30, cost: 15 });
    expect(Object.values(WEIGHT).reduce((a: number, b) => a + b, 0)).toBe(100);
    expect(RANK_VERSION).toMatch(/^\d{4}-\d\d-\d\d$/);
    for (const { rank } of ranked([{ n: 1, price: 2_000, miles: 5_000 }, { n: 2, price: 9_300, miles: 399_000 }])) {
      for (const p of Object.values(rank.parts!)) expect(p).toSatisfy((v: number) => v >= 0 && v <= 100);
      expect(rank.score).toSatisfy((v: number) => v >= 0 && v <= 100);
    }
  });
  it("a price far under the others earns no more than one 15% under", () => {
    const [a, b] = ranked([{ n: 1, price: 7_600, typical: 9_000 }, { n: 2, price: 4_000, typical: 9_000 }]);
    expect([a.rank.parts!.price, b.rank.parts!.price]).toEqual([100, 100]);
    expect(SCALE.price[0]).toBe(0.15);
  });
  it("a car's score is its own: it doesn't change with what else was found", () => {
    const one: Spec = { n: 1, price: 8_300 };
    expect(ranked([one])[0].rank.score).toBe(ranked([one, { n: 2, price: 3_000, miles: 20_000 }, { n: 3, price: 9_000, miles: 190_000 }])[0].rank.score);
  });
  it("a fee nobody stated counts as the most it may be, never as nothing", () => {
    const [stated, unknown] = ranked([{ n: 1, price: 8_300 }, { n: 2, price: 8_300, fee: null }]).map((x) => x.rank);
    expect(unknown.cost).toBeGreaterThan(stated.cost);
    expect([stated.exact, unknown.exact]).toEqual([true, false]);
    expect(unknown.score!).toBeLessThan(stated.score!);
  });
  it("two prices not settled between two sites: the higher one counts", () => {
    const [{ r, decision }] = boardOf([{ n: 1, price: 8_300 }]);
    expect(mostCost({ ...r, alsoOn: [{ url: "https://x.example/1", source: "x", price: 8_900 }] as never }, { ...decision.price, unsettled: true }).cost).toBe(8_900);
  });
  it("cost at home stands in for the price only when it's known for every car", () => {
    const specs: Spec[] = [{ n: 1, price: 8_300 }, { n: 2, price: 8_400, miles: 99_000 }];
    expect(ranked(specs, () => 10_000).every((x) => x.rank.home === 10_000)).toBe(true);
    expect(ranked(specs, (m) => (m === 99_000 ? null : 10_000)).every((x) => x.rank.home === null)).toBe(true);
  });
});

describe("the order", () => {
  const many: Spec[] = Array.from({ length: 24 }, (_, k) => ({ n: 100 + k, price: 6_500 + ((k * 617) % 3_200), miles: 62_000 + ((k * 23_711) % 170_000), year: 2013 + (k % 6), typical: k % 7 === 0 ? null : 9_000, fee: k % 5 === 0 ? null : undefined }));
  it("is the same however the cars come in", () => {
    const want = inLookOrder(ranked(many)).map((x) => x.rank.key);
    for (const seed of [1, 2, 3, 4]) expect(inLookOrder(ranked(shuffled(many, seed))).map((x) => x.rank.key)).toEqual(want);
  });
  it("two cars that tie in everything keep one order, by their key", () => {
    const twins: Spec[] = [1, 2, 3].map((n) => ({ n, price: 8_300 }));
    const want = twins.map((s) => synthVin(s.n)).sort();
    for (const xs of [twins, [...twins].reverse()]) expect(inLookOrder(ranked(xs)).map((x) => x.rank.key)).toEqual(want);
  });
  it("never puts a car under one it clearly beats", () => {
    const out = inLookOrder(ranked(many)).map((x) => x.rank);
    for (let a = 0; a < out.length; a++) for (let b = a + 1; b < out.length; b++) if (out[a].tier === out[b].tier) expect(clearlyBetter(out[b], out[a]), `${out[b].key} over ${out[a].key}`).toBe(false);
  });
  it("200,000 miles or more, and miles nobody stated, come after the rest and never as zero", () => {
    expect(miles(inLookOrder(ranked([{ n: 1, price: 4_000, miles: 215_000 }, { n: 2, price: 3_000, miles: null }, { n: 3, price: 9_400, miles: 199_000 }])))).toEqual([199_000, 215_000, null]);
  });
  it("a fair price before a dear one with fewer miles", () => {
    expect(miles(inLookOrder(ranked([{ n: 1, price: 11_500, miles: 70_000 }, { n: 2, price: 9_000, miles: 120_000 }])))).toEqual([120_000, 70_000]);
  });
  it("cars with too few others to compare get no score: after the scored ones, by 25,000-mile steps, then cost", () => {
    const out = inLookOrder(ranked([{ n: 1, price: 8_000, miles: 74_000, typical: null }, { n: 2, price: 7_000, miles: 60_000, typical: null, year: 2014 }, { n: 3, price: 5_000, miles: 90_000, typical: null }, { n: 4, price: 4_500, miles: 150_000, typical: 5_000 }]));
    expect(miles(out)).toEqual([150_000, 60_000, 74_000, 90_000]);
    expect(out.slice(1).every((x) => x.rank.score === null)).toBe(true);
    expect(orderWords(out, 1)).toContain("Too few similar cars to score its price");
  });
  it("under his nationwide policy the same rule orders them: against what cars like it cost at home, and with no score when those are too few", () => {
    const specs: Spec[] = [{ n: 1, price: 8_300, miles: 110_000 }, { n: 2, price: 8_400, miles: 92_000 }, { n: 3, price: 8_000, miles: 88_000 }];
    const by = new Map(boardOf(specs, (r) => ready(r)).map((x) => [x.r.vin!, x]));
    const rows = specs.map((s) => {
      const x = by.get(synthVin(s.n))!;
      const home = s.price + 1_500;
      return { x: { ...x, r: { ...x.r, tier: null, typical: null, below: null, buyer: { spec: { mpg: null }, money: { delivered: { low: home, high: home }, comps: { strong: s.n !== 3, median: 11_000, q1: 9_500 } } } as never } }, key: synthVin(s.n), name: "Car", home };
    });
    const out = inLookOrder(rankAll(rows, NOW).map((rank) => ({ rank })));
    expect(miles(out)).toEqual([88_000, 92_000, 110_000]);
    expect(out[0].rank.score).toBeNull();
    expect(out[1].rank.share).toBeCloseTo((11_000 - 9_900) / 11_000);
    expect(orderWords(out, 1)).toContain("cost at home (15%)");
  });
  it("a better documented car isn't beaten for being a little dearer: it isn't clearly worse", () => {
    const [clean, bare] = ranked([{ n: 1, price: 8_400 }, { n: 2, price: 8_300, history: null }]).map((x) => x.rank);
    expect(clearlyBetter(bare, clean)).toBe(false);
  });
});

describe("the sentences", () => {
  const two = (a: Partial<Spec>, b: Partial<Spec>) => ranked([{ n: 1, price: 8_300, ...a }, { n: 2, price: 8_300, ...b }]).map((x) => x.rank) as [Ranked, Ranked];
  const say = (a: Partial<Spec>, b: Partial<Spec>) => pairWords(...two(a, b));
  it.each([
    [{ miles: 92_000, price: 8_750 }, { miles: 124_000 }, "32,000 fewer miles for $450 more than the next comparable option."],
    [{ miles: 92_000, price: 8_000 }, { miles: 124_000 }, "32,000 fewer miles and $300 less than the next comparable option."],
    [{ miles: 124_000, price: 7_000 }, { miles: 92_000 }, "$1,300 less than the next comparable option, for 32,000 more miles."],
    [{ miles: 92_000 }, { miles: 124_000 }, "32,000 fewer miles at about the same price as the next comparable option."],
    [{ price: 8_000 }, {}, "$300 less than the next comparable option, with about the same miles."],
    [{ year: 2016, miles: 95_000, price: 8_700 }, { miles: 92_000 }, "1 year newer than the next comparable option, with 3,000 more miles, for $400 more."],
  ])("%j against %j", (a, b, want) => expect(say(a, b)).toBe(want));
  it("says nothing when the two barely differ, or when the figures speak for the other car", () => {
    expect(say({}, { miles: 92_200, price: 8_310 })).toBeNull();
    expect(say({ miles: 99_000, price: 8_900 }, { miles: 92_000 })).toBeNull();
    expect(say({ price: 8_900 }, {})).toBeNull();
  });
  it("sets a car only beside a real one of the same kind, of about its age, with every charge stated, in the same part of the list", () => {
    const pick = (b: Partial<Spec>) => { const xs = ranked([{ n: 1, price: 8_300 }, { n: 2, price: 9_000, miles: 110_000, ...b }]); return nextLike(xs, 0); };
    expect(pick({})).not.toBeNull();
    for (const b of [{ year: 2011 }, { model: "Corolla", hybrid: false }, { fee: null }, { miles: null }, { miles: 250_000 }, { typical: null }] as Partial<Spec>[]) expect(pick(b), JSON.stringify(b)).toBeNull();
  });
  it("what would change the order is true: at that price the other one does come first", () => {
    const [a, b] = two({ miles: 92_000 }, { miles: 110_000, price: 8_400 });
    const more = flipAt(a, b)!;
    expect(more).toBeGreaterThan(0);
    const order = (price: number) => miles(inLookOrder(ranked([{ n: 1, price, miles: 92_000 }, { n: 2, price: 8_400, miles: 110_000 }])));
    expect(order(8_300)).toEqual([92_000, 110_000]);
    expect(order(8_300 + more)).toEqual([110_000, 92_000]);
    expect(order(8_300 + more - 50)).toEqual([92_000, 110_000]);
    expect(orderWords([{ rank: a }, { rank: b }], 0)).toContain("Ordered by miles (40%), price against cars like it (30%), miles a year (15%) and total price (15%).");
  });
});
