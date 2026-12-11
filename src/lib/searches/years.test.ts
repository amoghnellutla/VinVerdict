import { describe, expect, it } from "vitest";
import type { Recall } from "@/lib/nhtsa/parse";
import type { Reviewed } from "./review";
import { yearNotes, yearRows } from "./years";

const car = (year: number, cost: number, o: Partial<Reviewed> = {}) => ({ car: { year, miss: null }, cost, stop: false, ...o }) as unknown as Reviewed;
const recall = (o: Partial<Recall> = {}): Recall => ({ campaign: "21V000", component: "FUEL SYSTEM", summary: "", consequence: "", remedy: "", reportDate: null, parkIt: false, parkOutside: false, ...o });
const complaints = (total: number, top = "ELECTRICAL SYSTEM") => ({ total, crashes: 1, fires: 0, injuries: 0, deaths: 0, topComponents: [{ component: top, count: 5 }] });

describe("which year?", () => {
  it("puts what the search found beside NHTSA's record for each year", async () => {
    const found = [car(2021, 18_000), car(2021, 20_000), car(2021, 22_000), car(2022, 21_000), car(2022, 9_000, { stop: true })];
    const rows = yearRows(2020, 2022, found, {
      2021: { recalls: [recall(), recall({ parkOutside: true })], complaints: complaints(140, "POWER TRAIN"), ratings: [{ vehicleId: 1, description: "4 DR FWD", overall: 5, front: 4, side: 5, rollover: 4 }] },
      2022: { recalls: [], complaints: complaints(30) },
    });
    expect(rows.map((r) => r.year)).toEqual([2020, 2021, 2022]);
    expect(rows[0]).toMatchObject({ cars: 0, middle: null, recalls: null, complaints: null });
    expect(rows[1]).toMatchObject({ cars: 3, middle: 20_000, cheapest: 18_000, recalls: 2, parkIt: true, complaints: 140, crashOrFire: 1, topProblem: "Power Train", stars: "5-star" });
    expect(rows[2].stars).toBeNull(); // not rated (or not known yet): never a guess
    expect(rows[2]).toMatchObject({ cars: 1, cheapest: 21_000, parkIt: false }); // the serious-warning car isn't counted
    const notes = yearNotes(rows);
    const { yearWarnings } = await import("./years");
    const w = yearWarnings(rows);
    expect(w.get(2021)).toBe("2021 model year: a recall on some of these says to park it until fixed. Check this car's VIN for open recalls (NHTSA), or ask for proof it was done. 2021 has by far the most owner complaints of these years, most about power train (NHTSA).");
    expect(w.has(2022)).toBe(false);
    expect(notes[0]).toMatch(/^2021: a recall says to park it/);
    expect(notes[1]).toMatch(/^2021 has by far the most owner complaints \(140, next 30 for 2022\), most about power train/);
  });
  it("doesn't single out a year on small or close counts", async () => {
    const rows = yearRows(2021, 2022, [], { 2021: { recalls: [], complaints: complaints(15) }, 2022: { recalls: [], complaints: complaints(5) } });
    expect(yearNotes(rows)).toEqual([]);
    const close = yearRows(2021, 2022, [], { 2021: { recalls: [], complaints: complaints(150) }, 2022: { recalls: [], complaints: complaints(90) } });
    expect(yearNotes(close)).toEqual([]);
    const { yearWarnings } = await import("./years");
    expect(yearWarnings(close).size).toBe(0);
  });
});

describe("crash ratings by year", () => {
  it("one label for a year's body styles, only from NHTSA's own stars", async () => {
    const { starsLabel } = await import("./years");
    const r = (overall: number | null) => ({ vehicleId: 1, description: "", overall, front: null, side: null, rollover: null });
    expect(starsLabel([r(5), r(5)])).toBe("5-star");
    expect(starsLabel([r(4), r(5)])).toBe("4–5-star");
    expect(starsLabel([r(null)])).toBeNull();
    expect(starsLabel(null)).toBeNull();
  });
});
