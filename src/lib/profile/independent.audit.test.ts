/**
 * The nightly audit's own check (./independent) against `decide()` on the same generated cars. A car the site recommends
 * and the check doesn't stops the profile, so the two may only differ where a real mistake was made.
 */
import { describe, expect, it } from "vitest";
import { decide } from "@/lib/searches/eligibility";
import type { Reviewed } from "@/lib/searches/review";
import { evidenceOf } from "./evidence";
import { built, but, DOCUMENTED, NOW, report, TEST_VIN } from "./fixtures/raw-car";
import { independentCheck } from "./independent";
import { NATIONWIDE_SEDAN as P } from "./policy";
import type { RawCar, RawReport } from "./reference";

/** Both answers. The reports are on the stored car, as his attached ones are, and each names its VIN. */
function both(c: RawCar) {
  const { r, ctx } = built(c);
  const row = { ...r, track: { status: "new", note: null, at: r.lastSeen, reports: (ctx.reports ?? []).map((x, k) => ({ id: String(k), vin: TEST_VIN, ...x })) } } as unknown as Reviewed;
  const site = decide(r, ctx);
  const own = independentCheck(evidenceOf(row, { now: NOW, deep: ctx.deep, decision: site }).observations, P, { vin: TEST_VIN, now: NOW });
  return { site: site.outcome, own: own.outcome, why: [...own.against, ...own.split, ...own.missing][0]?.text ?? "" };
}
const random = (seed: number) => () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };

describe("the audit's own check", () => {
  it("recommends the documented car too", () => expect(both(DOCUMENTED)).toEqual({ site: "best", own: "best", why: "" }));

  it("never calls a car the site rightly recommends wrong, and never misses a recorded reason to leave one out", () => {
    const CAR: { [K in keyof RawCar]?: RawCar[K][] } = { body: ["hatchback", "unknown"], gearbox: ["manual", "unknown"], mpg: [[30, 30], [29, 29], [29, 32], null], hybrid: [false], miles: [null], seller: ["private"], hoursSinceSeen: [25], feesKnown: [false], deepCheck: [false] };
    const REPORT: { [K in keyof RawReport]?: RawReport[K][] } = {
      days: [45, 120, null], title: [undefined, "branded"], loan: ["owed", "released", undefined], accidents: [undefined, 1], damageFree: [false], previousOwners: [3, 4, undefined], totalOwners: [3, 4, 5], use: ["rental", "fleet", "rideshare", "government", "taxi", "commercial", undefined], whole: [false], auction: ["listed", "sold"],
      battery: [undefined, { result: "excellent", days: 10, proven: false }, { result: "good", days: 9, proven: true }, { result: "poor", days: 60, proven: true }], openRecalls: [undefined, 1],
    };
    const next = random(41), of = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
    const one = (base: object, pool: object) => { const [k, vs] = of(Object.entries(pool)); return { ...base, [k]: of(vs as unknown[]) }; };
    const wrong: string[] = [], seen: Record<string, number> = {};
    for (let i = 0; i < 600; i++) {
      const c = but(i % 3 === 0 ? (one({}, CAR) as Partial<RawCar>) : {});
      const first = i % 3 === 1 ? one(DOCUMENTED.reports[0], REPORT) : i % 3 === 2 ? one(one(DOCUMENTED.reports[0], REPORT), REPORT) : report({});
      c.reports = next() < 0.4 ? [first as RawReport, one({ days: 2 }, REPORT) as RawReport] : [first as RawReport];
      if (next() < 0.5) c.reports.reverse();
      const x = both(c);
      seen[x.site] = (seen[x.site] ?? 0) + 1;
      if (x.site === "best" && x.own !== "best") wrong.push(`the site says best, the check ${x.own} (${x.why}): ${JSON.stringify(c)}`);
      if (x.site === "excluded" && x.own === "best") wrong.push(`the site says excluded, the check best: ${JSON.stringify(c)}`);
      if (x.own === "excluded" && x.site === "best") wrong.push(`bad news missed: ${JSON.stringify(c)}`);
    }
    expect(wrong.slice(0, 6)).toEqual([]);
    for (const k of ["best", "excluded", "checking"]) expect(seen[k], k).toBeGreaterThan(20);
  }, 30_000);
});
