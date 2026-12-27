/**
 * The same facts through the pasted check and through Auto Search (parity-cases.ts, labelled by hand first), on every
 * surface. A car recommended in one place and held in another is a defect. `KNOWN` lists the disagreements found on
 * 2026-12-26 that belong to code this audit may not change: each is an `it.fails`, so fixing it makes that test say so.
 * Its owner then takes the line out of KNOWN.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/nhtsa/client", () => import("./nhtsa-fake"));
vi.mock("@/lib/fuel/client", () => ({ findFuelEconomy: async () => null }));

import { table } from "./nhtsa-fake";
import { auto, AUTO_SURFACES, manual, type AutoSurface, type Said } from "./parity";
import { CASES, NOW, type Case } from "./parity-cases";

type Surface = AutoSurface | "pasted check";
const KNOWN: { surface: Surface; cases: string[]; why: string }[] = [];
/** Where the label is one honest reading and VinVerdict's is another, neither recommending the car, on every surface alike. */
const OTHER_WORD: Record<string, { said: Said; why: string }> = {
  "stale-listing": { said: "gone", why: "three days without a sighting is 'not confirmed lately', not 'waiting on a check'" },
  "no-miles": { said: "checking", why: "a car with no miles is kept, waiting for them, though the search has a miles limit" },
};
const known = (c: Case, s: Surface) => KNOWN.some((k) => k.surface === s && k.cases.includes(c.id));

/** Whether a surface's word agrees with the label. Only the board, the report and the search page must name the reason's class. */
function agrees(c: Case, s: AutoSurface, said: Said): boolean {
  const want = OTHER_WORD[c.id]?.said ?? c.is.car;
  if (want === "pick") return s === "held page" ? said === "absent" : said === "pick";
  if (said === want) return true;
  if (said === "pick") return false;
  if (s === "phone note" || s === "digest" || s === "held page" || s === "Excel") return said === "absent" || said === "held";
  return want === "out" && said === "absent";
}

beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterAll(() => void vi.useRealTimers());
beforeEach(() => table.clear());
const both = async (c: Case) => {
  if (c.vin && c.nhtsa) table.set(c.vin, c.nhtsa);
  return { a: await auto(c), m: await manual(c) };
};

it("covers every kind of case, 20 at least", () => {
  expect(CASES.length).toBeGreaterThanOrEqual(20);
  expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
  expect(new Set(CASES.map((c) => c.is.car))).toEqual(new Set(["pick", "checking", "review", "out", "gone"]));
});

describe.each(CASES)("$id: $is.car. $why", (c) => {
  it("every surface agrees with the label", async () => {
    const { a, m } = await both(c);
    const wrong: string[] = AUTO_SURFACES.filter((s) => !known(c, s) && !agrees(c, s, a.says[s])).map((s) => `${s} says ${a.says[s]}`);
    if (c.is.manual && !known(c, "pasted check") && m.says !== c.is.manual) wrong.push(`the pasted check says ${m.says}, not ${c.is.manual}`);
    // The worst kind: recommended in one place, stopped in the other.
    if (a.says.board === "pick" && m.says === "stop") wrong.push("a pick on the board, a stop when pasted");
    expect(wrong).toEqual([]);
  });

  it("both ways read the same price, miles and history", async () => {
    const { a, m } = await both(c);
    if (c.nhtsa !== null || c.vin) expect(m.a.listing.vin).toBe(c.vin);
    const l = m.a.listing;
    // A price with a condition is left open, never given as the cash price.
    if (l.advertised != null) expect(l.price).toBeNull();
    expect(l.price ?? l.advertised ?? null).toBe(c.is.price);
    expect(l.miles).toBe(c.is.miles);
    if (!c.report) {
      expect({ accident: l.accident, title: ["salvage", "rebuilt", "branded"].includes(l.titleStatus) ? "branded" : l.titleStatus }).toEqual({ accident: c.is.accident, title: c.id === "total-loss-in-report" ? "branded" : c.is.title });
    }
    if (!a.r) return;
    expect({ price: a.r.price, miles: a.r.car.miles }).toEqual({ price: c.is.price, miles: c.is.miles });
    const d = a.view.groups.every.find((x) => x.r === a.r)!.decision;
    if (c.is.accident === "reported") expect(["reported", "conflict"]).toContain(d.accident.state);
    if (c.is.accident === "unknown") expect(d.accident.state).not.toBe("none");
    if (c.is.title !== "clean") expect(["record", "summary"]).not.toContain(d.title.state);
  });

  for (const s of [...AUTO_SURFACES, "pasted check"] as Surface[]) {
    if (!known(c, s)) continue;
    // Another file's defect: this passes only once it's fixed (see KNOWN).
    it.fails(`KNOWN: ${s}: ${KNOWN.find((k) => k.surface === s && k.cases.includes(c.id))!.why}`, async () => {
      const { a, m } = await both(c);
      expect(s === "pasted check" ? m.says === c.is.manual : agrees(c, s, a.says[s])).toBe(true);
    });
  }
});
