/** `decide()` under the buyer policy against a second, separately written answer (./reference.ts), over generated cars. */
import { describe, expect, it } from "vitest";
import { decide } from "@/lib/searches/eligibility";
import { built, but, DOCUMENTED, report } from "./fixtures/raw-car";
import { referenceOutcome, type RawCar, type RawReport } from "./reference";

/** The owner's own words, typed in and not read from the policy: a slip in its file is a difference too. */
const LIMITS = { firstYear: 2010, mpg: 30, previousOwners: 3 };
const outcome = (c: RawCar) => { const { r, ctx } = built(c); return decide(r, ctx).outcome; };
/** Small and repeatable (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const shuffled = <T,>(xs: T[], next: () => number) => xs.map((x) => ({ x, k: next() })).sort((a, b) => a.k - b.k).map((y) => y.x);

const CAR: { [K in keyof RawCar]?: RawCar[K][] } = {
  year: [2009, 2010, 2015], body: ["sedan", "sedan", "hatchback", "unknown"], gearbox: ["automatic", "automatic", "manual", "unknown"], mpg: [[30, 30], [41, 41], [29, 29], [29, 32], null], hybrid: [true, false, "unknown"],
  miles: [45_000, null, 0], adSays: [[], [], ["manual"], ["damage"], ["accident"]], seller: ["dealer", "dealer", "private"], hoursSinceSeen: [3, 3, 25], feesKnown: [true, true, false], value: ["saves", "costs-more", "too-few", null], deepCheck: [true, false],
};
const REPORT: { [K in keyof RawReport]?: RawReport[K][] } = {
  days: [5, 45, 120, null], title: ["clean", undefined, "branded"], loan: ["none", "owed", "released", undefined], accidents: [0, undefined, 1], damageFree: [true, false], previousOwners: [1, 3, 4, undefined], totalOwners: [undefined, 3, 4, 5],
  use: ["personal", "rental", "fleet", "rideshare", "government", "taxi", "commercial", undefined], whole: [true, false], auction: [undefined, "listed", "sold"], service: ["every-item", "some", "declined", undefined],
  battery: [undefined, { result: "excellent", days: 10, proven: true }, { result: "excellent", days: 10, proven: false }, { result: "good", days: 9, proven: true }, { result: "poor", days: 60, proven: true }, { result: "poor", days: 4, proven: true }], openRecalls: [0, 1, undefined],
};

describe("both answers agree", () => {
  it("on the documented car, and it's a pick", () => {
    expect(referenceOutcome(DOCUMENTED, LIMITS)).toBe("best");
    expect(outcome(DOCUMENTED)).toBe("best");
  });
  it("with any one fact changed", () => {
    const cases = [
      ...Object.entries(CAR).flatMap(([k, vs]) => (vs as unknown[]).map((v) => ({ name: `${k}=${JSON.stringify(v)}`, c: but({ [k]: v, ...(k === "year" ? { vinYear: v } : {}) } as Partial<RawCar>) }))),
      ...Object.entries(REPORT).flatMap(([k, vs]) => (vs as unknown[]).map((v) => ({ name: `report ${k}=${JSON.stringify(v)}`, c: but({ reports: [report({ [k]: v } as Partial<RawReport>)] }) }))),
    ];
    expect(cases.filter(({ c }) => outcome(c) !== referenceOutcome(c, LIMITS)).map(({ name, c }) => `${name}: ${outcome(c)}, the reference says ${referenceOutcome(c, LIMITS)}`)).toEqual([]);
  });
  it("with every pair of facts in each state, and a second report in either order", () => {
    const next = random(20261227);
    const of = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
    const wrong: string[] = [];
    const seen: Record<string, number> = {};
    for (let i = 0; i < 1_000; i++) {
      // Mostly the documented car with one to four things changed, so every outcome really comes up.
      const change = <O extends object>(base: O, pool: object, n: number): O => ({ ...base, ...Object.fromEntries(shuffled(Object.entries(pool), next).slice(0, n).map(([k, vs]) => [k, of(vs as unknown[])])) });
      const c = change(DOCUMENTED, CAR, Math.floor(next() * 3));
      c.vinYear = next() < 0.05 ? c.year + 1 : c.year;
      const first = change(DOCUMENTED.reports[0], REPORT, Math.floor(next() * 3));
      // A second one, often a blank newer read.
      const second = next() < 0.5 ? { days: 1 } : change({ days: 1 } as RawReport, REPORT, 2);
      c.reports = shuffled(next() < 0.5 ? [first] : [first, second], next);
      const [got, want] = [outcome(c), referenceOutcome(c, LIMITS)];
      seen[want] = (seen[want] ?? 0) + 1;
      if (got !== want) wrong.push(`${got}, the reference says ${want}: ${JSON.stringify(c)}`);
      if (outcome({ ...c, reports: [...c.reports].reverse() }) !== got) wrong.push(`the order changed it: ${JSON.stringify(c)}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    for (const x of ["best", "excluded", "review", "checking"]) expect(seen[x], x).toBeGreaterThan(20);
  }, 30_000);
});

/** Each good word a report can give, and the report without it. */
const GOOD: ((r: RawReport) => RawReport | null)[] = [
  (r) => (r.title === "clean" ? { ...r, title: undefined } : null), (r) => (r.loan === "none" || r.loan === "released" ? { ...r, loan: undefined } : null), (r) => (r.accidents === 0 ? { ...r, accidents: undefined, damageFree: false } : null), (r) => (r.damageFree ? { ...r, damageFree: false } : null),
  (r) => ((r.previousOwners ?? 9) <= 3 ? { ...r, previousOwners: undefined } : null), (r) => (r.use === "personal" ? { ...r, use: undefined } : null), (r) => (r.whole ? { ...r, whole: false } : null), (r) => (r.service === "every-item" ? { ...r, service: undefined } : null),
  (r) => (r.battery?.result === "excellent" ? { ...r, battery: undefined } : null), (r) => (r.openRecalls === 0 ? { ...r, openRecalls: undefined } : null),
];
it("losing a good word never makes a pick or lets an excluded car back, and a report read twice changes nothing (seed 20261230)", () => {
  const next = random(20261230);
  const of = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
  const wrong: string[] = [];
  let lost = 0;
  for (let i = 0; i < 400; i++) {
    const two = (n: number): RawReport => ({ ...DOCUMENTED.reports[0], ...Object.fromEntries(shuffled(Object.entries(REPORT), next).slice(0, n).map(([k, vs]) => [k, of(vs as unknown[])])) });
    const c = but({ hybrid: of([true, false]), adSays: of(CAR.adSays!), reports: next() < 0.5 ? [two(1)] : [two(1), two(2)] });
    const was = outcome(c);
    const twice = outcome({ ...c, reports: [...c.reports, ...c.reports] });
    if (twice !== was) wrong.push(`copied: ${was} to ${twice}: ${JSON.stringify(c)}`);
    for (const without of GOOD) {
      const less = c.reports.map((r) => without(r) ?? r);
      if (less.every((r, k) => r === c.reports[k])) continue;
      lost++;
      const now = outcome({ ...c, reports: less });
      if ((now === "best" && was !== "best") || (was === "excluded" && now !== "excluded")) wrong.push(`${was} to ${now} without ${JSON.stringify(c.reports)}`);
    }
  }
  expect(lost).toBeGreaterThan(1_000);
  expect(wrong.slice(0, 3)).toEqual([]);
}, 30_000);
