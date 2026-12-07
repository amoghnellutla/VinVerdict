import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bidAtMost, daysLeft, lotFits, normalMake, parseGsa, rejectReason } from "./gsa";

// Real lots from the GSA Auctions API (api.gsa.gov, 2026-12-06), contact names removed.
const sample = JSON.parse(readFileSync("src/lib/auctions/fixtures/gsa-sample.json", "utf8"));

describe("GSA Auctions lots", () => {
  const lots = parseGsa(sample);

  it("keeps vehicles (a VIN or mileage in the spec list), with their facts", () => {
    expect(lots).toHaveLength(4); // the boat lot has neither
    for (const l of lots) {
      expect(l.url).toMatch(/^https:\/\/www\.gsaauctions\.gov\//);
      expect(l.endsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const f150 = lots.find((l) => /F150/.test(l.title))!;
    expect(f150).toMatchObject({ year: 2014, make: "Ford" });
    expect(f150.vin).toMatch(/^[A-HJ-NPR-Z0-9]{17}$/);
    expect(f150.miles).toBeGreaterThan(0);
  });

  it("applies the strict filter from the lot's own condition words", () => {
    const silverado = lots.find((l) => /Silverado/.test(l.title))!;
    const chevy1500 = lots.find((l) => /1500 Extended/.test(l.title))!;
    const atv = lots.find((l) => /Yamaha/.test(l.title))!;
    const f150 = lots.find((l) => /F150/.test(l.title))!;
    expect(atv.rejected).toBe("sold in salvage condition");
    expect(chevy1500.rejected).toBe("has damage or needs repairs");
    expect(silverado.rejected).toBe("has damage or needs repairs"); // "Dents, dings, and scratches are present"
    // "Parts may be missing, and repairs may be required" is GSA's wording on every lot: not a finding by itself.
    expect(f150.rejected).toBeNull();
    expect(rejectReason("This lot is in salvage condition. Vehicle was involved in an accident. Vehicle will need to be towed.")).toBe("sold in salvage condition");
    expect(rejectReason("This vehicle will not start.")).toBe("doesn't run or drive");
    expect(rejectReason("Front end body damage is present.")).toBe("has damage or needs repairs");
    expect(rejectReason("This lot is in good condition. Minor wear on the seats.")).toBeNull();
  });

  it("writes makes the way the rest of VinVerdict does", () => {
    expect(normalMake("Ford Motor Co.")).toBe("Ford");
    expect(normalMake("Chevrolet.")).toBe("Chevrolet");
    expect(normalMake("Toyota")).toBe("Toyota");
    expect(normalMake(null)).toBeNull();
  });

  it("matches a saved search: make, model, years, hybrid, miles, within 300 miles", () => {
    const lot = { ...lots[0], make: "Toyota", model: "Camry Hybrid", year: 2021, hybrid: true, miles: 60_000 };
    const s = { make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2023, maxMiles: 100_000 };
    expect(lotFits(lot, s, 120)).toBe(true);
    expect(lotFits(lot, s, null)).toBe(true); // no ZIP on the search: distance unknown, not refused
    expect(lotFits(lot, s, 450)).toBe(false);
    expect(lotFits({ ...lot, hybrid: false }, s, 120)).toBe(false);
    expect(lotFits({ ...lot, year: 2019 }, s, 120)).toBe(false);
    expect(lotFits({ ...lot, model: "Corolla" }, s, 120)).toBe(false);
    expect(lotFits({ ...lot, miles: 140_000 }, s, 120)).toBe(false);
  });

  it("counts days to the end date", () => {
    const now = new Date("2026-12-06T15:00:00Z");
    expect(daysLeft("2026-12-06", now)).toBe(0);
    expect(daysLeft("2026-12-09", now)).toBe(3);
  });

  it("bid at most: the bid plus tax and fees stays under the cheapest comparable car bought outright", () => {
    const total = (bid: number) => Math.round(bid * 1.06625 + 350); // NJ-like tax plus title and registration
    const b = bidAtMost(15_000, total)!;
    expect(total(b)).toBeLessThan(15_000);
    expect(total(b + 50)).toBeGreaterThanOrEqual(15_000 - 60);
    expect(b % 50).toBe(0);
    expect(bidAtMost(300, total)).toBeNull(); // even $0 costs more than the comparable car
    expect(bidAtMost(15_000, () => null)).toBeNull(); // the total can't be worked out (no buyer state)
  });
});

describe("the strict filter's mechanical words", () => {
  it("rejects named problems, not GSA's standard wording", () => {
    expect(rejectReason("This lot is in used condition. Parts may be missing, and repairs may be required.")).toBeNull();
    expect(rejectReason("Rear passenger exterior door handle is missing.")).toBe("has missing parts");
    expect(rejectReason("Check engine light is on.")).toBe("has a mechanical problem");
    expect(rejectReason("Serpentine/fan belt makes a strange noise")).toBe("has a mechanical problem");
    expect(rejectReason("The snowmobile is reported to be operational, but the battery is dead.")).toBe("has a mechanical problem");
  });
});
