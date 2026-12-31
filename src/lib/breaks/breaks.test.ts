import { describe, expect, it } from "vitest";
import { atMiles, breaksFact, breaksFamily, breaksFor, breaksQuestion, breaksText, type BreaksData, type RawPart } from "./breaks";
import real from "./data.json";

const part = (p: Partial<RawPart> & { part: string; n: number }): RawPart => ({ crash: 0, fire: 0, withMiles: 0, miles: null, bands: [0, 0, 0, 0], bulletins: [], ...p });

const DATA: BreaksData = {
  v: 1,
  built: "2026-12-13",
  sources: [],
  cars: {
    "camry-hybrid": {
      "2014": {
        n: 41,
        parts: [
          part({
            part: "SERVICE BRAKES", n: 11, withMiles: 7, miles: [16_000, 29_000, 56_000],
            bulletins: [{ id: "ZKK", nhtsa: "1", type: "Warranty Program/Extension", date: "20200818", summary: "Toyota has received reports regarding the Brake Booster." }],
          }),
          part({ part: "VEHICLE SPEED CONTROL", n: 8, withMiles: 4 }),
          part({ part: "ELECTRICAL SYSTEM", n: 6, sub: "12V/24V/48V BATTERY", withMiles: 6, miles: [100_000, 120_000, 140_000] }),
          part({ part: "STRUCTURE", n: 3, withMiles: 5, miles: [3_000, 5_000, 9_000] }),
        ],
      },
    },
  },
};

const camry = (miles: number | null, extra: Partial<{ hybrid: boolean | null; year: number; model: string }> = {}) => ({
  make: "Toyota", model: "Camry", year: 2014, miles, hybrid: true as boolean | null, ...extra,
});

describe("breaksFamily", () => {
  it("only a hybrid Camry or Accord, never a gas car, a plug-in or a year with no hybrid", () => {
    expect(breaksFamily({ make: "Toyota", model: "Camry Hybrid", year: 2015, hybrid: true })).toBe("camry-hybrid");
    expect(breaksFamily({ make: "Toyota", model: "Camry", year: 2015, hybrid: false })).toBeNull();
    expect(breaksFamily({ make: "Toyota", model: "Camry", year: 2015, hybrid: null })).toBeNull();
    // Every 2025+ Camry is a hybrid.
    expect(breaksFamily({ make: "Toyota", model: "Camry", year: 2025, hybrid: null })).toBe("camry-hybrid");
    expect(breaksFamily({ make: "Honda", model: "Accord", year: 2019, hybrid: true })).toBe("accord-hybrid");
    expect(breaksFamily({ make: "Honda", model: "Accord", year: 2016, hybrid: true })).toBeNull();
    expect(breaksFamily({ make: "Honda", model: "Accord Plug-in Hybrid", year: 2014, hybrid: true })).toBeNull();
    expect(breaksFamily({ make: "Toyota", model: "Corolla", year: 2020, hybrid: true })).toBeNull();
  });
});

describe("breaksFor", () => {
  it("sets the reported miles against this car's", () => {
    const r = breaksFor(DATA, camry(40_000))!;
    const brakes = r.items.find((i) => i.key === "SERVICE BRAKES")!;
    expect(brakes.where).toBe("now");
    expect(brakes.whenText).toBe("Owners mostly reported it at 16,000–56,000 miles, right where this car is (40,000).");
    expect(r.items.find((i) => i.key === "ELECTRICAL SYSTEM")!.where).toBe("ahead");
    expect(r.items.find((i) => i.key === "STRUCTURE")!.where).toBe("past");
    // Fewer than 5 reports with miles: no window claimed.
    const cruise = r.items.find((i) => i.key === "VEHICLE SPEED CONTROL")!;
    expect(cruise.where).toBe("unknown");
    expect(cruise.range).toBeNull();
    // The parts in this car's window first, those behind it last.
    expect(r.items.map((i) => i.where)).toEqual(["now", "ahead", "unknown", "past"]);
  });

  it("past the window asks whether it was fixed", () => {
    const brakes = breaksFor(DATA, camry(90_000))!.items.find((i) => i.key === "SERVICE BRAKES")!;
    expect(brakes.where).toBe("past");
    expect(brakes.whenText).toContain("ask whether it happened and was fixed");
  });

  it("no miles: the window only", () => {
    const brakes = breaksFor(DATA, camry(null))!.items[0];
    expect(brakes.whenText).toBe("Owners mostly reported it at 16,000–56,000 miles.");
  });

  it("plain names, details and dated bulletins", () => {
    const r = breaksFor(DATA, camry(40_000))!;
    expect(r.name).toBe("2014 Camry Hybrid");
    const elec = r.items.find((i) => i.key === "ELECTRICAL SYSTEM")!;
    expect(elec.part).toBe("Electrical system");
    expect(elec.detail).toBe("12V/24V/48V battery");
    expect(r.items[0].bulletins[0]).toEqual({ id: "ZKK", warranty: true, fix: true, date: "Aug 2020", summary: "Toyota has received reports regarding the Brake Booster." });
  });

  it("nothing for a gas car or a year with no data", () => {
    expect(breaksFor(DATA, camry(40_000, { hybrid: false }))).toBeNull();
    expect(breaksFor(DATA, camry(40_000, { year: 2013 }))).toBeNull();
  });
});

describe("seller question and copied text", () => {
  it("asks about the most pressing part and names the maker's fix", () => {
    expect(breaksQuestion(breaksFor(DATA, camry(40_000)))).toBe(
      "Owners of the 2014 Camry Hybrid most often report problems with the brakes. Toyota extended the warranty for it (ZKK). Has it had any trouble or repairs there, and do you have the records?",
    );
    expect(breaksQuestion(null)).toBeNull();
  });

  it("says reports, never a failure rate", () => {
    const text = breaksText(breaksFor(DATA, camry(40_000))!).join("\n");
    expect(text).toContain("11 owner reports");
    expect(text).toContain("Ask whether it was done.");
    expect(text).not.toMatch(/fail(ure)? rate|%/);
  });
});

describe("the built data", () => {
  const data = real as unknown as BreaksData;
  it("has both families and readable bulletins", () => {
    expect(data.v).toBe(1);
    expect(Object.keys(data.cars).sort()).toEqual(["accord-hybrid", "camry-hybrid"]);
    for (const years of Object.values(data.cars)) {
      for (const y of Object.values(years)) {
        for (const p of y.parts) {
          expect(p.n).toBeGreaterThanOrEqual(3);
          for (const b of p.bulletins) {
            // No mis-read characters, filing tags or obsolete notices.
            expect(b.summary).not.toMatch(/[\u0080-\u009f�]|\*PE\b|obsolete|revision notice/i);
            expect(b.summary.length).toBeLessThanOrEqual(240);
          }
        }
      }
    }
  });

  it("answers for a real car", () => {
    const r = breaksFor(data, { make: "Toyota", model: "Camry Hybrid", year: 2014, miles: 90_000, hybrid: true });
    expect(r?.items.length).toBeGreaterThan(0);
    expect(r?.items.some((i) => i.key === "SERVICE BRAKES")).toBe(true);
  });
});

describe("atMiles", () => {
  it("works the windows out again for corrected miles", () => {
    const r = breaksFor(DATA, camry(40_000))!;
    const later = atMiles(r, 130_000)!;
    expect(later.items.find((i) => i.key === "ELECTRICAL SYSTEM")!.where).toBe("now");
    expect(later.items[0].key).toBe("ELECTRICAL SYSTEM");
    expect(later.items.find((i) => i.key === "SERVICE BRAKES")!.where).toBe("past");
    expect(atMiles(r, 40_000)).toBe(r);
    expect(atMiles(null, 1)).toBeNull();
  });
});

describe("breaksFact", () => {
  it("one sourced sentence for the verdict, never a failure rate", () => {
    expect(breaksFact(breaksFor(DATA, camry(40_000)))).toBe(
      "Owners of the 2014 Camry Hybrid most report the brakes to NHTSA: 11 reports (a count of reports, not a failure rate). Owners mostly reported it at 16,000–56,000 miles, right where this car is (40,000). Toyota warranty extension ZKK covers it: ask whether it was done.",
    );
    expect(breaksFact(null)).toBeNull();
  });
  it("says \"most\" only of the part reported most, and counts every part, most first", () => {
    const r = breaksFor(DATA, camry(110_000))!;
    expect(r.items[0].part.toLowerCase()).toContain("electrical");
    expect(breaksFact(r)).toMatch(/^Owners of the 2014 Camry Hybrid report the electrical/);
    expect(breaksQuestion(r)).toContain("often report");
    expect(breaksQuestion(r)).not.toContain("most often");
    expect(r.counts!.map((x) => x.n)).toEqual([11, 8, 6, 3]);
  });
});

describe("what a bulletin asks", () => {
  const one = (summary: string, type = "Service Bulletin/Repair Instructions", sub?: string): BreaksData => ({
    ...DATA,
    cars: { "camry-hybrid": { "2014": { n: 5, parts: [part({ part: "STRUCTURE", sub, n: 5, bulletins: [{ id: "X1", nhtsa: "1", type, date: "20240101", summary }] })] } } },
  });
  it("a repair: was it done; a tip with no fix: have the mechanic look", () => {
    const fixed = breaksFor(one("Some vehicles may exhibit a rattle. A new bracket has been developed; replace it."), camry(40_000))!;
    expect(fixed.items[0].bulletins[0].fix).toBe(true);
    expect(breaksText(fixed).join(" ")).toContain("Ask whether it was done.");
    const tip = breaksFor(one("Some vehicles may exhibit a musty smell after water gets in."), camry(40_000))!;
    expect(tip.items[0].bulletins[0].fix).toBe(false);
    expect(breaksText(tip).join(" ")).toContain("Ask the mechanic about it.");
    expect(breaksText(tip).join(" ")).not.toContain("Ask whether it was done.");
    // No fix to ask about: the seller question names no bulletin.
    expect(breaksQuestion(tip)).not.toMatch(/bulletin|warranty/);
  });
  it("no detail that only repeats the part ('Body, mostly body')", () => {
    expect(breaksFor(one("x", undefined, "BODY"), camry(40_000))!.items[0].detail).toBeNull();
  });
});

describe("the miles window in words", () => {
  it("a window starting near zero says 'up to'", () => {
    const d: BreaksData = { ...DATA, cars: { "camry-hybrid": { "2014": { n: 7, parts: [part({ part: "AIR BAGS", n: 7, withMiles: 6, miles: [0, 19_000, 65_000] })] } } } };
    expect(breaksFor(d, camry(175_865))!.items[0].whenText).toBe("Owners mostly reported it at up to 65,000 miles, before this car's 175,865: ask whether it happened and was fixed.");
  });
});
