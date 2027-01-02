/** have-a-look-audit.md (./look-report): what it says about made-up boards, what it fails for, and what it must never carry. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AskedCar } from "@/lib/assistant/cars";
import { boardOf, CLEAN, decideOn, noHome, NOW, reviewed, TITLED, type Spec } from "./fixtures/look-cars";
import type { LookView } from "./look-types";
import { at, synthVin } from "./replay/harness";
import type { Reviewed } from "./review";

// Each surface can be made to lie, to prove the audit notices: nothing but the audit is tested with it on.
const lie = vi.hoisted(() => ({ asked: null as ((xs: AskedCar[]) => AskedCar[]) | null, board: null as ((v: LookView) => LookView) | null }));
vi.mock("@/lib/assistant/cars-from", async (own) => { const m = await own<typeof import("@/lib/assistant/cars-from")>(); return { ...m, askedCars: (...a: Parameters<typeof m.askedCars>) => { const xs = m.askedCars(...a); return lie.asked ? lie.asked(xs) : xs; } }; });
vi.mock("./look", async (own) => { const m = await own<typeof import("./look")>(); return { ...m, lookView: (...a: Parameters<typeof m.lookView>) => { const v = m.lookView(...a); return lie.board ? lie.board(v) : v; } }; });
const { lookAudit, offerKey } = await import("./look-report");

beforeEach(() => { lie.asked = null; lie.board = null; });
const MIX: Spec[] = [
  { n: 1, price: 8_300 }, { n: 2, price: 8_600, miles: 124_000 }, { n: 3, price: 8_400, fee: null }, { n: 4, price: 8_200, history: TITLED }, { n: 5, price: 11_500 }, { n: 6, price: 8_100, history: { ...CLEAN, accidents: 1 } },
  { n: 7, price: 4_699, fee: { amount: 699, source: "ad" }, miles: 269_000, year: 2014, make: "Honda", model: "Accord", typical: 5_600, history: TITLED }, { n: 8, price: 8_300, history: { ...CLEAN, vin: synthVin(99) } },
];
const run = (specs: Spec[], o: Partial<Parameters<typeof lookAudit>[0]> = {}) => lookAudit({ decided: boardOf(specs), now: NOW, where: noHome, code: "test", data: "made up", budget: { last: at("08:00") }, tasks: [{ state: "queued", at: at("03:00") }, { state: "done", at: at("01:00") }], recovered: 1, ...o });

describe("what it says", () => {
  it("a board that agrees with itself passes, and every part is there", () => {
    const a = run(MIX);
    expect(a.problems).toEqual([]);
    for (const h of ["**Passed**", "## Where the cars are", "## What the records say about accidents", "## Every car with a no-accident record", "## Why the others aren't further up", "## Miles and prices on the page", "## Waiting jobs", "## The first ten", "## Examples kept on purpose", "## The page against its data"]) expect(a.md).toContain(h);
    expect(a.state.counts).toEqual({ best: 0, look: 2, waiting: 1, investigating: 4, excluded: 1 });
    expect(a.state.groups).toMatchObject({ pending: 1, unconfirmed: 2, apart: 1, high: 1, records: 4 });
    expect(a.md).toContain("1 in line. The oldest has waited 6 h.");
    expect(a.md).toContain("median 92,000 mi");
    expect(a.md).toMatch(/Kept out: \w{10} 2015 Camry Hybrid, 92,000 mi, \$8,100/);
    expect(a.md).toMatch(/Let in: \w{10} 2015 Camry Hybrid, 92,000 mi, \$8,300: Have a look/);
  });
  it("no recommendation is no failure, and it says there's no example of one", () => {
    const a = run([{ n: 4, price: 8_200, history: TITLED }]);
    expect(a.problems).toEqual([]);
    expect(a.md).toContain("Let in: none in this data");
    expect(run([]).problems).toEqual([]);
  });
  it("against the last one: what came into sight, what left, and a new name for a place isn't news", () => {
    const was = run(MIX).state;
    const [r, ...rest] = reviewed(MIX);
    const next = lookAudit({ decided: decideOn([{ ...r, car: { ...r.car, history: { ...CLEAN, accidents: 1 } } } as Reviewed, ...rest]), now: NOW, where: noHome, code: "test", data: "made up", budget: { last: at("08:00") }, was: JSON.parse(JSON.stringify(was)) });
    expect(next.problems).toEqual([]);
    expect(next.md).toContain("| Have a look | 2 | 1 |");
    expect(next.md.split("## Moved down or out")[1].split("##")[0].trim().split("\n")).toHaveLength(1);
    expect(next.md).toContain("look before, Excluded now");
    expect(next.md.split("## Newly in sight")[1].split("##")[0].trim()).toBe("None.");
  });
});

describe("what it fails for", () => {
  it("the low-budget search missing", () => {
    expect(run(MIX, { budget: null }).problems).toEqual(["The low-budget nationwide search is missing: no run of it was given"]);
    expect(run(MIX, { budget: null }).md).toContain("**FAILED: 1 problem**");
  });
  it("a no-accident record with no place", () => {
    lie.board = (v) => ({ ...v, records: v.records.slice(1) });
    expect(run(MIX).problems.join()).toMatch(/has a no-accident record and no place or reason.*4 cars have a no-accident record and the page lists 3/);
  });
  it("a positive label with no report under it, or with an accident on file", () => {
    lie.board = (v) => ({ ...v, rows: v.rows.map((r) => (r.group === "unconfirmed" ? { ...r, cleanHistory: true } : r)) });
    expect(run(MIX).problems.join()).toMatch(/says "No accidents reported" and no stored report of this VIN does/);
    const d = boardOf([{ n: 1, price: 8_300 }]);
    d[0] = { ...d[0], r: { ...d[0].r, car: { ...d[0].r.car, history: { ...CLEAN, accidents: 2 } as never } } };
    lie.board = null;
    expect(run([], { decided: d }).problems.join()).toMatch(/a stored report of this VIN has one|no stored report/);
  });
  it.each<[string, () => void]>([
    ["the questions place a car otherwise", () => { lie.asked = (xs) => xs.map((x) => (x.group === "unconfirmed" ? { ...x, group: null, section: "look" } : x)); }],
    ["the questions call one clean", () => { lie.asked = (xs) => xs.map((x) => ({ ...x, accidents: "none" })); }],
    ["another order", () => { lie.asked = (xs) => [...xs].reverse(); }],
    ["the board moves a car", () => { lie.board = (v) => ({ ...v, rows: v.rows.map((r) => (r.group === "pending" ? { ...r, group: null, section: "look" } : r)) }); }],
    ["the board's own order", () => { lie.board = (v) => ({ ...v, rows: [v.rows[1], v.rows[0], ...v.rows.slice(2)] }); }],
  ])("%s", (_, set) => {
    set();
    const a = run(MIX);
    expect(a.problems.join()).toMatch(/Surfaces disagree/);
    expect(a.md).not.toContain("No difference:");
  });
  it("counts that don't add up", () => {
    lie.board = (v) => ({ ...v, counts: { ...v.counts, look: 9 } });
    expect(run(MIX).problems.join()).toMatch(/The board counts/);
  });
});

it("carries no VIN, address, seller or ad text: only year, model, miles, price and a key", () => {
  const d = boardOf(MIX.map((s) => ({ ...s, car: { ...s.car, dealer: "Synthetic Motors of Trenton", adText: "Call 609-555-0134, ask for Pat at pat@example.com. Needs transmission work" } })));
  const a = run([], { decided: d });
  expect(a.md).not.toMatch(/Synthetic|Trenton|555-0134|Pat\b|pat@|example\.|https?:|www\./i);
  // What an ad says is a reason, so that it said something is kept and its words aren't.
  expect(a.md).toContain("The ad says (its ad's words)");
  expect(a.md).not.toMatch(/transmission/i);
  for (const s of MIX) expect(a.md + JSON.stringify(a.state)).not.toContain(synthVin(s.n));
  expect(offerKey("https://a.example/1")).toMatch(/^[0-9a-f]{10}$/);
});
