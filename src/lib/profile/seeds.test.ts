import { describe, expect, it } from "vitest";
import { isStateCode, STATES } from "@/lib/geo/zip";
import { budgetMax, profileBudget, profilePlan, profileQueries } from "./queries";
import recorded from "./fixtures/plan-2027-01-02.json";
import { FB_AREAS, STATES_AND_DC } from "./regions";
import { variantsFor } from "./catalog";
import { NATIONWIDE_SEDAN } from "./policy";
import { notSearched, SEARCHED, searchedWords, seedId, SEEDS, seedNamed, seedYears } from "./seeds";

const at = new Date("2026-12-28T00:00:00Z");
describe("the seeds", () => {
  it("each has its own id, and none starts before the policy's first year", () => {
    expect(new Set(SEEDS.map(seedId)).size).toBe(SEEDS.length);
    for (const x of SEEDS) expect(x.from, seedId(x)).toBeGreaterThanOrEqual(2010);
  });
  it("leaves out the hatches the profile isn't about", () => {
    const all = SEEDS.map((x) => `${x.make} ${x.model}`.toLowerCase());
    for (const no of ["toyota prius c", "toyota prius", "honda fit", "toyota matrix", "pontiac vibe", "mazda mazda2", "scion xd"]) expect(all).not.toContain(no);
  });
  it("gives a model still on sale its new years by itself", () => {
    const civic = SEEDS.find((x) => x.model === "Civic")!;
    expect(seedYears(civic, at)[1]).toBe(2027);
    expect(seedYears(civic, new Date("2028-01-02T00:00:00Z"))[1]).toBe(2029);
    expect(seedYears(SEEDS.find((x) => x.model === "iA")!, at)).toEqual([2016, 2016]);
  });
  it("reads the car a title names, and never a dealer's name or another car", () => {
    expect(seedNamed("2016 Scion iA Sedan 4D\n$7,900")).toEqual({ make: "Scion", model: "iA" });
    expect(seedNamed("Great price\nUsed 2018 Toyota Yaris iA")).toEqual({ make: "Toyota", model: "Yaris iA" });
    expect(seedNamed("2015 Mazda 3 i Touring")).toEqual({ make: "Mazda", model: "Mazda3" });
    expect(seedNamed("2014 elantra gls")).toEqual({ make: "Hyundai", model: "Elantra" });
    expect(seedNamed("2016 Ford F-150\nScion iA of Trenton")).toBeNull();
    expect(seedNamed("2013 es una ganga")).toBeNull();
    expect(seedNamed("Toyota of Hackensack")).toBeNull();
  });
});
describe("the owner's list", () => {
  it("is the cars he named, and nothing else", () => {
    expect([...new Set(SEARCHED.map((x) => `${x.make} ${x.model}`))].sort()).toEqual(["Honda Accord", "Honda Civic", "Honda Insight", "Lexus ES", "Mazda Mazda3", "Scion iA", "Toyota Camry", "Toyota Corolla", "Toyota Yaris iA"]);
    expect(searchedWords()).toEqual(["Scion iA, 2016", "Toyota Yaris iA, 2017 to 2018", "Mazda3, 2012 and newer", "Honda Accord Hybrid, 2014 and newer", "Toyota Camry Hybrid, 2010 and newer", "Honda Civic, 2012 and newer", "Honda Civic Hybrid, 2010 to 2011", "Toyota Corolla, 2014 and newer", "Honda Insight, 2019 to 2022", "Lexus ES Hybrid, 2013 and newer"]);
  });
  it("every model starts in the first year EPA rates an automatic of it at 30 or more", () => {
    const most = (x: (typeof SEARCHED)[number], year: number, gas = false) => Math.max(0, ...variantsFor({ year, make: x.make, model: x.model, hybrid: x.hybrid }).variants.filter((v) => v.gearbox !== "manual" && v.hybrid !== "electric" && (!gas || v.hybrid === "none")).map((v) => v.mpg));
    for (const x of SEARCHED) {
      expect(most(x, x.from), `${seedId(x)} ${x.from}`).toBeGreaterThanOrEqual(NATIONWIDE_SEDAN.epaCombinedMpgMin);
      if (x.to) expect(most(x, x.to), `${seedId(x)} ${x.to}`).toBeGreaterThanOrEqual(NATIONWIDE_SEDAN.epaCombinedMpgMin);
    }
    // The year before is left out because no gas automatic of it reaches 30.
    for (const [make, model, year] of [["Honda", "Civic", 2011], ["Toyota", "Corolla", 2013], ["Mazda", "Mazda3", 2011]] as const) expect(most({ make, model, from: year, to: year, hybrid: null }, year, true), `${model} ${year}`).toBeLessThan(30);
  });
  const car = (year: number | null, make: string | null, model: string | null, more: { trim?: string; hybrid?: boolean | null } = {}) => ({ year, make, model, ...more });
  it.each([
    [car(2016, "Scion", "iA"), null], [car(2018, "Toyota", "Yaris iA"), null], [car(2017, "Toyota", "Yaris", { trim: "iA" }), null], [car(2016, "Mazda", "3", { trim: "i Touring" }), null], [car(2014, "Mazda", "MAZDA3 4-Door"), null],
    [car(2015, "Honda", "Accord Hybrid"), null], [car(2017, "Honda", "Accord", { trim: "Hybrid Touring" }), null], [car(2025, "Toyota", "Camry", { trim: "LE" }), null], [car(2014, "Lexus", "ES 300h"), null], [car(2021, "Toyota", "Corolla", { hybrid: true }), null],
    [car(2011, "Honda", "Civic", { hybrid: true }), null], [car(null, "Honda", "Civic"), null],
    [car(2011, "Honda", "Civic"), "powertrain"], [car(2016, "Honda", "Accord", { trim: "EX-L" }), "powertrain"], [car(2019, "Toyota", "Camry", { hybrid: false }), "powertrain"], [car(2015, "Lexus", "ES 350"), "powertrain"],
    [car(2013, "Toyota", "Corolla"), "year"], [car(2011, "Mazda", "Mazda3"), "year"], [car(2013, "Honda", "Insight"), "year"],
    [car(2016, "Toyota", "Yaris"), "model"], [car(2017, "Audi", "A4"), "model"], [car(2015, "BMW", "3 Series"), "model"], [car(2014, "Dodge", "Dart"), "model"], [car(2016, "Chevrolet", "Cruze"), "model"], [car(2020, "Hyundai", "Elantra"), "model"], [car(2016, "Mazda", "Mazda6"), "model"], [car(2018, "Honda", null), "model"],
  ])("%j: %s", (c, why) => expect(notSearched(c, "", at)).toBe(why));
  it("a title's own word settles a hybrid its fields leave out", () => {
    expect(notSearched(car(2016, "Toyota", "Camry"), "2016 Toyota Camry XLE Hybrid sedan", at)).toBeNull();
    expect(notSearched(car(2014, "Lexus", "ES"), "2014 Lexus ES300h", at)).toBeNull();
  });
});
describe("the queries", () => {
  const q = profileQueries(at);
  it("each once, one for every model of his list and its names, and no other kind", () => {
    expect(new Set(q.map((x) => x.id)).size).toBe(q.length);
    expect(q.filter((x) => x.kind === "model").map((x) => x.id)).toEqual(SEARCHED.map(seedId));
    expect(q.filter((x) => x.kind !== "model").map((x) => [x.kind, x.words])).toEqual([["words", ["scion ia", "yaris ia", "mazda3", "mazda 3", "accord hybrid", "camry hybrid", "civic", "corolla", "insight", "es 300h", "es300h"]]]);
    expect(q.every((x) => x.minPrice === null && x.maxPrice === null)).toBe(true);
  });
  it("the budget price only says where to look, and can be changed", () => {
    expect([undefined, "", "6000", " 2500 ", "999", "12001", "4,000", "-5", "1e4"].map((x) => budgetMax(x))).toEqual([4000, 4000, 6000, 2500, 4000, 4000, 4000, 4000, 4000]);
  });
  it("the budget lane asks for other models than the two he searches by name, all old enough to be cheap", () => {
    const b = profileBudget(at);
    expect(b.maxPrice).toBe(4000);
    expect(b.models).toEqual(["scion-ia", "toyota-yaris-ia", "mazda-mazda3", "honda-civic", "honda-civic-hybrid", "toyota-corolla", "honda-insight", "lexus-es-hybrid"]);
    expect(b.models.every((x) => q.some((y) => y.kind === "model" && y.id === x))).toBe(true);
    expect([...b.models, ...b.words.flat()].filter((x) => /accord|camry/i.test(x))).toEqual([]);
    expect(b.words.every((x) => x.length > 0 && x.length <= 12)).toBe(true);
  });
  it("is the plan the collector's own tests play (tools/test_profile_jobs.py)", () => {
    // Changed on purpose? Write profilePlan(2027-01-02) over the fixture (plan-2027-01-01 is the longer one of before, still played there) and run both suites.
    expect(JSON.parse(JSON.stringify(profilePlan(new Date("2027-01-02T00:00:00Z"))))).toEqual(recorded);
  });
  it("reaches the 50 states and DC, Alaska and Hawaii included", () => {
    const p = profilePlan(at);
    const cl = new Set(p.regions.filter((r) => r.kind === "cl").flatMap((r) => r.states));
    const fb = new Set(p.regions.filter((r) => r.kind === "fb").flatMap((r) => r.states));
    expect(STATES_AND_DC).toHaveLength(51);
    expect([...STATES_AND_DC].sort()).toEqual(Object.keys(STATES).filter(isStateCode).sort());
    expect(cl.size).toBe(51);
    expect(fb.size).toBe(51);
    expect(new Set(FB_AREAS.map((x) => x.hub)).size).toBe(FB_AREAS.length);
    expect(JSON.stringify(p).length).toBeLessThan(40_000);
  });
});
