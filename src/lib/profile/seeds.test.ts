import { describe, expect, it } from "vitest";
import { isStateCode, STATES } from "@/lib/geo/zip";
import { profilePlan, profileQueries } from "./queries";
import { FB_AREAS, STATES_AND_DC } from "./regions";
import { seedId, SEEDS, seedNamed, seedYears } from "./seeds";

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
describe("the queries", () => {
  const q = profileQueries(at);
  it("each once, with every seed asked for by its model", () => {
    expect(new Set(q.map((x) => x.id)).size).toBe(q.length);
    expect(q.filter((x) => x.kind === "model")).toHaveLength(SEEDS.length);
  });
  it("covers every price between them: the bands are never a limit", () => {
    const b = q.filter((x) => x.kind === "body" && x.hybrid === null);
    expect(b.map((x) => [x.minPrice, x.maxPrice])).toEqual([[null, 4000], [4000, 15000], [15000, null]]);
    expect(q.every((x) => x.kind !== "model" || (x.minPrice === null && x.maxPrice === null))).toBe(true);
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
