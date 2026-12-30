/**
 * Conservation: what goes into the replay comes out as passed, excluded, pending, duplicate or error, in every unit and
 * at every step, and a listing the pipeline loses is an error by name. Synthetic cars only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ lose: null as string | null }));
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
// A pipeline that quietly loses one listing, when a test asks for it.
vi.mock("@/lib/searches/review", async (real) => {
  const m = await real<typeof import("@/lib/searches/review")>();
  return { ...m, reviewFound: (...a: Parameters<typeof m.reviewFound>) => m.reviewFound(...a).filter((r) => r.url !== st.lose) };
});

import type { DecodedVin } from "@/lib/nhtsa/parse";
import { profileSearchInput } from "@/lib/profile/policy";
import type { FoundRow } from "@/lib/searches/store";
import { vinCheckDigit } from "@/lib/vin";
import { audit, complete, count, firstStop, offersOf, sample, STEPS, vinsOf, zeroPicks, type Trace } from "./funnel";
import { replay, type ReplayFile } from "./replay";

const AT = "2026-12-20T15:00:00.000Z";
const vin = (n: number) => { const v = `2T1BURHE0EC${String(n).padStart(6, "0")}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const decoded = (v: string): DecodedVin => ({ vin: v, year: 2014, make: "TOYOTA", model: "Corolla", trim: "LE", body: "Sedan/Saloon", doors: 4, driveType: null, transmission: null, transmissionKind: "automatic", fuel: "Gasoline", curbWeightLb: null, displacementL: 1.8, cylinders: 4, electrification: null, errorCode: "0", errorText: "", clean: true }) as DecodedVin;
const row = (id: number, o: { url?: string; price?: number; vin?: string | null } & Record<string, unknown> = {}): FoundRow => {
  const { url = `https://dealer${id}.example.com/used/${id}`, price = 9_000 + id, vin: v = null, ...car } = o;
  return {
    id, search_id: 1, url, source: "autotempest", price, vin: v, prices: [{ p: price, at: AT }], first_seen: AT, last_seen: AT, track: null,
    car: { id: url, source: "you", vin: v, year: 2014, make: "Toyota", model: "Corolla", trim: "LE", hybrid: null, price, miles: 80_000 + id * 137, city: "Trenton", state: "NJ", url, ...car },
  } as unknown as FoundRow;
};
const p = profileSearchInput("08540");
const SEARCH = { id: 1, name: "Corolla", make: "Toyota", model: "Corolla", hybrid: null, min_year: 2013, max_year: 2017, max_price: 15_000, max_miles: p.maxMiles, max_per_year: null, seller: "all", clean_title: true, zip: "08540", active: true };
const file = (): ReplayFile => {
  const found = [
    row(1), row(2, { vin: vin(2) }), row(3, { vin: vin(3) }),
    // The same car on a second site, and a VIN nobody can use.
    row(4, { vin: vin(3), miles: 80_000 + 3 * 137, price: 9_003 }), row(5, { vin: "2T1BURHE0EC00000X" }),
    // Out by a known rule, and a row whose name nobody read.
    row(6, { titleBranded: true, vin: vin(6) }), row(7, { year: 2005 }), row(8, { make: null, model: null, trim: null }),
  ];
  return { at: AT, searches: [SEARCH] as unknown as ReplayFile["searches"], found, vins: Object.fromEntries([2, 3, 6].map((n) => [vin(n), decoded(vin(n))])) };
};
const CARDS = [
  { u: "https://www.cargurus.com/details/111111111", t: "2014 Toyota Corolla LE\n88,120 mi\n$8,900\nTrenton, NJ" },
  { u: "https://www.cargurus.com/details/111111111", t: "2014 Toyota Corolla LE\n88,120 mi\n$8,900\nTrenton, NJ" },
  { u: "https://www.cargurus.com/details/222222222", t: "Contact us for a price" },
  "not a card",
];

/** in = passed + excluded + pending + duplicate + error at every step, and each step takes in what the last let through. */
const balances = (r: Awaited<ReturnType<typeof replay>>) => {
  for (const c of r.counts) {
    let left = c.in;
    expect(c.rows.map((x) => x.step)).toEqual([...STEPS]);
    for (const x of c.rows) {
      expect([c.unit, x.step, x.in]).toEqual([c.unit, x.step, left]);
      expect(x.passed + x.excluded + x.pending + x.duplicate + x.error).toBe(x.in);
      left = x.passed;
    }
    expect(c.out).toBe(left);
  }
};
beforeEach(() => { st.lose = null; });

describe("nothing is lost between a source and the board", () => {
  it.each(["nationwide", "older"] as const)("%s rules: every unit adds up at every step", async (rules) => {
    const r = await replay(file(), rules);
    expect(r.wrong).toEqual([]);
    balances(r);
    expect(r.counts.map((c) => [c.unit, c.in])).toEqual([["observations", 8], ["offers", 7], ["vins", 3]]);
    const dup = r.observations.filter((t) => firstStop(t)?.stop === "duplicate");
    expect(dup).toHaveLength(1);
    expect(r.observations.map((t) => t.id)).toContain(dup[0].of);
    expect(firstStop(r.observations.find((t) => t.id === "row:8")!)).toMatchObject({ stop: "error", code: "no-make-or-model-read" });
    expect(firstStop(r.observations.find((t) => t.id === "row:7")!)).toMatchObject({ stop: "excluded" });
  });
  it.each(["nationwide", "older"] as const)("%s rules: a listing the review loses is an error by name, and the replay says it can't be trusted", async (rules) => {
    st.lose = "https://dealer1.example.com/used/1";
    const r = await replay(file(), rules);
    expect(firstStop(r.observations.find((t) => t.id === "row:1")!)).toMatchObject({ stop: "error", code: "vanished" });
    expect(r.wrong).toEqual(["1 observations vanished without a reason"]);
    balances(r);
  });
  it("cards: one read, its copy, one with no price and one that isn't a card are four observations", async () => {
    const r = await replay({ ...file(), cards: CARDS }, "nationwide");
    expect(r.wrong).toEqual([]);
    balances(r);
    const stop = (n: number) => firstStop(r.observations.find((t) => t.id === `card:${n}`)!);
    expect([stop(2), stop(3), stop(4)].map((s) => s?.stop)).toEqual(["duplicate", "error", "error"]);
    expect(stop(1)).toMatchObject({ code: "identity:no-vin" });
    expect(r.counts[0].in).toBe(12);
  });
  it("the same file gives the same answer, and the file isn't changed", async () => {
    const f = file(), before = JSON.stringify(f);
    const [a, b] = [await replay(f, "nationwide"), await replay(f, "nationwide")];
    expect(a.observations).toEqual(b.observations);
    expect(JSON.stringify(f)).toBe(before);
  });
});

describe("the check itself catches what doesn't add up", () => {
  const t = (id: string, o: Partial<Trace> = {}): Trace => ({ id, source: "s", offer: id, vin: null, blocks: [], ...o });
  it.each([
    ["one missing", [t("a"), t("b")], [t("a")], "1 observations have no trace"],
    ["one twice", [t("a")], [t("a"), t("a")], "1 observations have more than one trace"],
    ["one from nowhere", [t("a")], [t("a"), t("z")], "1 traces have no observation"],
    ["a copy of nothing", [t("a")], [t("a", { blocks: [{ step: "identified", stop: "duplicate", code: "x" }], of: "gone" })], "a is a duplicate of nothing here"],
  ])("%s", (_, entrants, traces, says) => expect(audit(entrants, traces, new Set())).toContain(says));
  it("a VIN lost with a wrongly joined offer is said", () => {
    const a = t("a", { vin: "V1" }), b = t("b", { vin: "V2", blocks: [{ step: "identified", stop: "duplicate", code: "x" }], of: "a" });
    expect(audit([a, b], [a, b], new Set(["V1", "V2"]))).toEqual(["2 valid VINs went in, 1 are accounted for"]);
    // As many out as in, but not the same ones.
    expect(audit([a], [a], new Set(["V2"]))).toEqual(["1 of the valid VINs that went in came out as another"]);
  });
  it("the first stop is the earliest step, and a known reason is said before an unknown", () => {
    const x = t("a", { blocks: [{ step: "priced", stop: "excluded", code: "p" }, { step: "evidence", stop: "pending", code: "q" }, { step: "evidence", stop: "excluded", code: "r" }] });
    expect(firstStop(x)?.code).toBe("r");
    expect(count("offers", [x, t("b")]).out).toBe(1);
    expect(offersOf(complete([x, t("b")], [x]))).toHaveLength(2);
    expect(vinsOf([t("a", { vin: "V", blocks: x.blocks }), t("b", { vin: "V" })]).map((v) => v.id)).toEqual(["b"]);
  });
  it("one missing fact frees an offer only when it's the only thing in the way", () => {
    const g = (o: Record<string, string>) => Object.entries(o).map(([id, state]) => ({ id, state })) as never;
    const z = zeroPicks([{ id: "a", gates: g({ title: "pending", owners: "pass" }) }, { id: "b", gates: g({ title: "pending", owners: "pending" }) }, { id: "c", gates: g({ title: "fail", owners: "pass" }) }]);
    expect(z.oneFact).toEqual([{ gate: "title", frees: 1 }, { gate: "owners", frees: 0 }]);
    expect(z.inTurn).toEqual([{ gate: "title", freed: 1 }, { gate: "owners", freed: 2 }]);
    expect(z.each.find((e) => e.gate === "title")).toMatchObject({ fail: 1, pending: 2, alone: 2 });
  });
  it("a seed always takes the same sample, in whatever order the offers come", () => {
    const all = Array.from({ length: 40 }, (_, k) => ({ id: `r${k}` }));
    expect(sample(all, 10, 1)).toEqual(sample([...all].reverse(), 10, 1));
    expect(sample(all, 10, 1)).not.toEqual(sample(all, 10, 2));
    expect(sample(all.slice(0, 3), 10, 1)).toHaveLength(3);
  });
});
