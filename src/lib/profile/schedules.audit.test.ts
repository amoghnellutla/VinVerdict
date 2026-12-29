/** The makers' service schedules (./schedules.ts) and how a car's records are held against them (./service.ts). */
import { describe, expect, it } from "vitest";
import type { ServiceEntry, ServiceItem } from "@/lib/evidence/history-detail";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { COVERED, READ, scheduleFor } from "./schedules";
import { reviewService, type Schedule } from "./service";

const NOW = new Date("2026-12-27T12:00:00Z");
const car = (year: number, make: string, model: string, hybrid: "hybrid" | "none" | "unknown" | "plugin", decoded: Partial<DecodedVin> | null = null) =>
  scheduleFor({ year, make, model, hybrid, decoded: decoded as DecodedVin | null });
const every = (s: Schedule | undefined, label: string) => {
  const i = s?.items.find((x) => x.label === label);
  return i ? [i.miles, i.months, i.first?.miles ?? null, i.first?.months ?? null] : null;
};
const MAKERS = /^https:\/\/(?:assets\.sia\.toyota\.com|www\.mazdausa\.com|owners\.hyundaiusa\.com|owners\.honda\.com|techinfo\.honda\.com|ownersliterature\.vw\.com)\//;

describe("every schedule", () => {
  const all = COVERED.flatMap((c) => Array.from({ length: c.years[1] - c.years[0] + 1 }, (_, k) => c.years[0] + k).flatMap((y) => {
    const litres = c.litres ?? null;
    const s = scheduleFor({ year: y, make: c.make, model: c.models[0], hybrid: c.hybrid === false ? "none" : "hybrid", decoded: { model: c.models[0], make: c.make, year: y, body: "Sedan/Saloon", displacementL: litres } as DecodedVin });
    return [{ name: `${y} ${c.make} ${c.models[0]}${c.hybrid ? " hybrid" : ""}`, s }];
  }));
  it("names the maker's own document for that year, and the day it was read", () => {
    for (const { name, s } of all) {
      expect(s, name).toBeDefined();
      expect(s!.source, name).toMatch(MAKERS);
      expect(s!.read).toBe(READ);
      expect(s!.note, name).toBeTruthy();
    }
    expect(new Set(all.map((x) => x.s!.source)).size).toBe(all.length);
  });
  it("has an oil change and a tire rotation, each item once, with sane intervals", () => {
    for (const { name, s } of all) {
      const ids = s!.items.flatMap((i) => (i.id ? [i.id] : []));
      expect(ids, name).toContain("oil");
      if (!name.includes("volkswagen")) expect(ids, name).toContain("tire-rotation");
      expect(new Set(s!.items.map((i) => i.label)).size, name).toBe(s!.items.length);
      for (const i of s!.items) {
        for (const m of [i.miles, i.first?.miles ?? null]) if (m != null) expect(m >= 5_000 && m <= 160_000, `${name}: ${i.label}`).toBe(true);
        for (const m of [i.months, i.first?.months ?? null]) if (m != null) expect(m >= 6 && m <= 180, `${name}: ${i.label}`).toBe(true);
        if (i.miles == null && i.months == null) expect(s!.reminder, `${name}: ${i.label}`).toBeTruthy();
      }
    }
  });
});

describe("Toyota", () => {
  it("copies the Camry Hybrid guides", () => {
    const s = car(2015, "Toyota", "Camry Hybrid", "hybrid");
    expect(every(s, "Oil change")).toEqual([10_000, 12, null, null]);
    expect(s!.items[0].short).toEqual({ miles: 5_000, months: 6, unless: "0W-20 oil" });
    expect(every(s, "Tire rotation")).toEqual([5_000, 6, null, null]);
    expect(every(s, "Cabin air filter")).toEqual([30_000, 36, null, null]);
    expect(every(s, "Engine coolant")).toEqual([50_000, 60, 100_000, 120]);
    expect(every(s, "Spark plugs")).toEqual([120_000, 144, null, null]);
    expect(every(car(2022, "TOYOTA", "Camry", "hybrid"), "Cabin air filter")).toEqual([10_000, 12, null, null]);
    expect(every(car(2022, "TOYOTA", "Camry", "hybrid"), "hybrid battery cooling filter cleaning")).toEqual([20_000, 24, null, null]);
  });
  it("a hybrid's guide has no drive belt; the gasoline car's does", () => {
    expect(every(car(2021, "Toyota", "Corolla", "hybrid"), "drive belt check")).toBeNull();
    expect(every(car(2021, "Toyota", "Corolla", "none"), "drive belt check")).toEqual([15_000, 18, 60_000, 72]);
  });
  it("the Yaris iA runs in steps of 7,500 miles", () => {
    const s = car(2017, "Toyota", "Yaris iA", "none");
    expect([every(s, "Oil change"), every(s, "Spark plugs"), every(s, "Engine coolant")]).toEqual([[7_500, 6, null, null], [75_000, 60, null, null], [60_000, 60, 120_000, 96]]);
    expect(s!.source).toContain("T-MMS-17iA");
  });
  it("one engine's or drive's work stays unless the VIN shows another", () => {
    const camry = (d: Partial<DecodedVin> | null) => car(2022, "Toyota", "Camry", "none", d && { make: "TOYOTA", model: "Camry", year: 2022, ...d });
    expect(every(camry({ cylinders: 4, driveType: "FWD/Front-Wheel Drive" }), "Spark plugs (V6)")).toBeNull();
    expect(every(camry({ cylinders: 4, driveType: "FWD/Front-Wheel Drive" }), "transfer case oil check")).toBeNull();
    expect(every(camry({ cylinders: 6, driveType: "AWD/All-Wheel Drive" }), "Spark plugs (V6)")).toEqual([60_000, 72, null, null]);
    expect(every(camry(null), "transfer case oil check")).toEqual([15_000, 18, null, null]);
  });
});

describe("Mazda", () => {
  const mazda = (y: number, d: Partial<DecodedVin> = {}) => car(y, "Mazda", "Mazda3", "none", { make: "MAZDA", model: "Mazda3", year: y, body: "Sedan/Saloon", ...d });
  it("copies the Mazda3 sedan's guides, which changed in 2014, 2017 and 2020", () => {
    expect([2013, 2014, 2016, 2018, 2021].map((y) => every(mazda(y), "Oil change")!.slice(0, 2))).toEqual([[7_500, 6], [10_000, 12], [10_000, 12], [7_500, 12], [10_000, 12]]);
    expect([2013, 2014, 2016, 2018, 2021].map((y) => every(mazda(y), "Tire rotation")![0])).toEqual([7_500, 7_500, 5_000, 7_500, 10_000]);
    expect(every(mazda(2021), "Engine air filter")).toEqual([30_000, 36, null, null]);
    expect(every(mazda(2018), "Engine coolant")).toEqual([60_000, 60, 120_000, 120]);
    expect(every(mazda(2018), "Spark plugs")).toEqual([75_000, null, null, null]);
    expect(mazda(2014)!.note).toContain("reminder can ask sooner");
  });
  it("until 2016 the first coolant change is only that late with FL22 coolant", () => {
    const s: Schedule = { ...mazda(2016)!, items: mazda(2016)!.items.filter((i) => i.id === "coolant") };
    expect(reviewService([], s, { inService: "2017-06-01", now: NOW, miles: 80_000 }).missing).toEqual(["Engine coolant at least every 60,000 miles or 48 months, or proof that FL22 coolant was used each time"]);
    expect(mazda(2017)!.items.find((i) => i.id === "coolant")!.short).toBeUndefined();
  });
  it("the turbo's spark plugs stay unless the engine is another size", () => {
    expect(every(mazda(2021, { displacementL: 2.5 }), "Spark plugs (if it has the 2.5 turbo engine)")).toEqual([40_000, null, null, null]);
    expect(every(mazda(2021, { displacementL: 2 }), "Spark plugs (if it has the 2.5 turbo engine)")).toBeNull();
  });
  it("only the sedan, only the years read", () => {
    expect(mazda(2018, { body: "Hatchback/Liftback/Notchback" })).toBeUndefined();
    for (const y of [2009, 2019, 2022, 2023]) expect(mazda(y)).toBeUndefined();
  });
});

describe("Hyundai", () => {
  const elantra = (y: number, d: Partial<DecodedVin> = {}, hybrid: "hybrid" | "none" = "none") => car(y, "Hyundai", "Elantra", hybrid, { make: "HYUNDAI", model: "Elantra", year: y, body: "Sedan/Saloon", displacementL: 2, ...d });
  const sonata = (y: number, hybrid: "hybrid" | "none" = "hybrid") => car(y, "Hyundai", "Sonata Hybrid", hybrid, { make: "HYUNDAI", model: "Sonata Hybrid", year: y });
  it("copies the Elantra's tables", () => {
    expect([2014, 2017, 2021, 2022].map((y) => every(elantra(y), "Oil change")!.slice(0, 2))).toEqual([[7_500, 12], [7_500, 12], [7_500, 12], [8_000, 12]]);
    expect([2014, 2016, 2017, 2021, 2022].map((y) => every(elantra(y), "Spark plugs")![0])).toEqual([100_000, 100_000, 105_000, 97_500, 96_000]);
    expect([2014, 2016, 2022].map((y) => every(elantra(y), "Engine coolant"))).toEqual([[30_000, 24, 120_000, 120], [30_000, 24, 60_000, 60], [30_000, 24, 120_000, 120]]);
    expect([every(elantra(2021), "Cabin air filter"), every(elantra(2022), "Cabin air filter")]).toEqual([[null, 12, null, null], [null, 24, null, null]]);
    expect(every(elantra(2022), "drive belt check")).toEqual([16_000, 24, 48_000, 72]);
  });
  it("copies the Sonata Hybrid's tables", () => {
    expect(every(sonata(2014), "hybrid starter-generator belt replacement")).toEqual([60_000, 48, null, null]);
    expect(every(sonata(2018), "hybrid starter-generator belt replacement")).toBeNull();
    expect([2019, 2020, 2022].map((y) => every(sonata(y), "Spark plugs")![0])).toEqual([105_000, 105_000, 100_000]);
    expect([2018, 2022].map((y) => every(sonata(y), "Brake check")![0])).toEqual([15_000, 7_500]);
    expect([every(sonata(2019), "vacuum hose check"), every(sonata(2020), "vacuum hose check")]).toEqual([[7_500, null, null, null], [null, 12, null, null]]);
  });
  it("another engine, the hybrid of a gasoline guide and the years not read have none", () => {
    expect(elantra(2022, { displacementL: 1.6 })).toBeUndefined();
    expect(elantra(2022, { displacementL: null })).toBeUndefined();
    expect(elantra(2022, {}, "hybrid")).toBeUndefined();
    expect(sonata(2018, "none")).toBeUndefined();
    for (const y of [2013, 2015, 2018, 2019, 2020, 2023]) expect(elantra(y)).toBeUndefined();
    for (const y of [2013, 2015, 2016, 2021, 2023]) expect(sonata(y)).toBeUndefined();
  });
});

describe("Honda", () => {
  const accord = car(2018, "Honda", "Accord Hybrid", "hybrid");
  it("prints two limits; the car's own reminder says when for the rest", () => {
    expect(accord!.items.filter((i) => i.miles != null || i.months != null).map((i) => [i.label, i.miles, i.months])).toEqual([["Oil change", null, 12], ["Brake fluid", null, 36]]);
    expect(accord!.reminder).toBe("Maintenance Minder");
  });
  it("records alone never settle it: what the reminder decides is named", () => {
    const v = reviewService([{ date: "2026-08-01", miles: 9_000, items: ["oil", "tire-rotation", "brake-inspection"] }], accord!, { inService: "2025-09-01", now: NOW, miles: 12_000 });
    expect([v.state, v.missing, v.unread]).toEqual(["open", [], []]);
    expect(v.byCar).toEqual(expect.arrayContaining(["Transmission fluid", "Spark plugs", "Tire rotation"]));
    // A year without an oil change breaks the one limit it prints, whatever the reminder said.
    expect(reviewService([], accord!, { inService: "2025-09-01", now: NOW, miles: 6_000 }).missing).toEqual(["Oil change between 0 and 6,000 miles"]);
  });
  it("the hybrids have no drive belt to check", () => {
    const belt = (s: Schedule | undefined) => s!.items.some((i) => i.label === "drive belt check");
    expect([belt(accord), belt(car(2020, "Honda", "Insight", "hybrid")), belt(car(2018, "Honda", "Accord", "none"))]).toEqual([false, false, true]);
  });
  it("the years whose pages couldn't be read have none", () => {
    const civic = (y: number) => car(y, "Honda", "Civic", "none", { make: "HONDA", model: "Civic", year: y, body: "Sedan/Saloon" });
    for (const y of [2016, 2022, 2024]) expect(civic(y)).toBeUndefined();
    expect(civic(2021)).toBeDefined();
    for (const y of [2015, 2023]) expect(car(y, "Honda", "Accord", "hybrid")).toBeUndefined();
  });
});

describe("Volkswagen", () => {
  const jetta = (y: number, litres: number | null) => car(y, "Volkswagen", "Jetta", "none", { make: "VOLKSWAGEN", model: "Jetta", year: y, body: "Sedan/Saloon", displacementL: litres });
  it("copies the 2019 Jetta 1.4's booklet, which asks for no tire rotation", () => {
    const s = jetta(2019, 1.4);
    expect(["Oil change", "Brake fluid", "Spark plugs", "Engine air filter", "Tire rotation"].map((l) => every(s, l)?.slice(0, 2) ?? null)).toEqual([[10_000, 12], [null, 24], [80_000, 72], [60_000, 72], null]);
    expect(s!.through).toEqual({ miles: 150_000, months: 180 });
  });
  it("the GLI's engine, one the decode doesn't give and other years have none", () => {
    for (const [y, l] of [[2019, 2], [2019, null], [2018, 1.4], [2020, 1.4]] as const) expect(jetta(y, l)).toBeUndefined();
  });
});

describe("a car whose guide wasn't read has none", () => {
  it.each<[number, string, string, "hybrid" | "none" | "unknown" | "plugin"]>([
    [2016, "Scion", "iA", "none"], [2010, "Toyota", "Camry Hybrid", "hybrid"], [2011, "Toyota", "Corolla", "none"], [2025, "Toyota", "Camry", "hybrid"], [2017, "Toyota", "Camry", "none"],
    [2018, "Toyota", "Yaris", "none"], [2019, "Toyota", "Yaris", "none"], [2021, "Toyota", "Corolla", "unknown"], [2021, "Toyota", "Corolla Cross", "none"], [2020, "Kia", "Forte", "none"],
  ])("%i %s %s (%s)", (y, make, model, hybrid) => expect(car(y, make, model, hybrid)).toBeUndefined());
  it("the VIN's own year and model decide, not the ad's", () => {
    expect(car(2016, "Toyota", "Camry", "hybrid", { make: "TOYOTA", model: "Camry", year: 2019 })!.source).toContain("19CamryHV");
    expect(car(2019, "Toyota", "Yaris", "none", { make: "TOYOTA", model: "Yaris", year: 2019, body: "Sedan/Saloon" })!.source).toContain("19YarisSDN");
    expect(car(2019, "Toyota", "Yaris", "none", { make: "TOYOTA", model: "Yaris", year: 2019, body: "Hatchback/Liftback/Notchback" })).toBeUndefined();
  });
  it("two cars with one guide share one object", () => expect(car(2015, "Toyota", "Camry", "hybrid")).toBe(car(2015, "toyota", "Camry Hybrid", "hybrid")));
});

describe("records against a real schedule", () => {
  const camry = car(2022, "Toyota", "Camry", "hybrid")!;
  const read = camry.items.flatMap((i) => (i.id ? [i.id] : []));
  const visits = (step: number, to: number, items: ServiceItem[] = read): ServiceEntry[] => Array.from({ length: Math.floor(to / step) }, (_, k) => ({ date: new Date(Date.UTC(2024, 0, 10 + (k + 1) * 205)).toISOString().slice(0, 10), miles: (k + 1) * step, items }));
  const age = { inService: "2024-01-10", now: NOW };

  it("every item a report can name on time still leaves the ones it can't, by name", () => {
    const v = reviewService(visits(5_000, 25_000), camry, { ...age, miles: 28_000 });
    expect(v.missing).toEqual([]);
    expect(v.state).toBe("open");
    expect(v.unread).toEqual(expect.arrayContaining(["floor mat check", "ball joint check", "hybrid battery cooling filter cleaning"]));
    expect(v.unread.length).toBeLessThan(camry.items.filter((i) => !i.id).length); // the 30,000-mile ones aren't due yet
  });
  it("passes when nothing is due that no record names", () => {
    const only: Schedule = { ...camry, items: camry.items.filter((i) => i.id) };
    expect(reviewService(visits(5_000, 25_000), only, { ...age, miles: 28_000 }).state).toBe("complete");
    // A car too new for its first visit owes nothing.
    expect(reviewService([], camry, { inService: "2026-10-01", now: NOW, miles: 2_000 }).state).toBe("complete");
  });
  it("oil every 10,000 miles needs the oil named", () => {
    const only: Schedule = { ...camry, items: camry.items.filter((i) => i.id === "oil") };
    const v = reviewService([{ date: "2024-12-10", miles: 10_000, items: ["oil"] }, { date: "2025-12-10", miles: 20_000, items: ["oil"] }], only, { ...age, miles: 28_000, now: new Date("2026-12-01T00:00:00Z") });
    expect(v.missing).toEqual(["Oil change at least every 5,000 miles or 6 months, or proof that 0W-16 oil was used each time"]);
  });
  it("a first interval is used once, then the shorter one", () => {
    const s: Schedule = { source: "x", items: [{ id: "coolant", label: "Engine coolant", miles: 50_000, months: null, first: { miles: 100_000, months: null } }] };
    const at = (...miles: number[]) => miles.map((m, k) => ({ date: `20${10 + k}-05-01`, miles: m, items: ["coolant" as const] }));
    expect(reviewService([], s, { ...age, miles: 99_000 }).state).toBe("complete");
    expect(reviewService(at(100_000), s, { ...age, miles: 149_000 }).state).toBe("complete");
    expect(reviewService(at(100_000), s, { ...age, miles: 160_000 }).missing).toEqual(["Engine coolant between 100,000 and 160,000 miles"]);
  });
  it("past the end of the maker's list nothing is called complete", () => {
    const only: Schedule = { ...camry, items: [{ id: "oil", label: "Oil change", miles: 300_000, months: null }] };
    expect(reviewService([], only, { ...age, miles: 120_500 }).state).toBe("complete");
    expect(reviewService([], only, { ...age, miles: 130_000 }).missing).toEqual(["what's due now: the maker's list ends at 120,000 miles or 12 years"]);
    expect(reviewService([], only, { inService: "2014-01-10", now: NOW, miles: 60_000 }).state).toBe("open");
  });
});
