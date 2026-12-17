import { describe, expect, it } from "vitest";
import { batteryLeft, batteryTerm, batteryText } from "./battery";

const NOW = new Date("2026-12-07T12:00:00Z");

describe("hybrid battery warranty left", () => {
  it("uses only the makers' published terms", () => {
    expect(batteryTerm("Toyota", "Camry", 2020, true)).toMatchObject({ years: 10, miles: 150_000 });
    expect(batteryTerm("Toyota", "Camry", 2019, true)).toMatchObject({ years: 8, miles: 100_000 });
    expect(batteryTerm("Honda", "Accord Hybrid", 2021, true)).toMatchObject({ years: 8, miles: 100_000, longer: { years: 10, miles: 150_000 } });
    expect(batteryTerm("Toyota", "Camry", 2020, false)).toBeNull(); // not a hybrid
    expect(batteryTerm("Ford", "Fusion", 2020, true)).toBeNull(); // no published term on file
  });

  it("a 2020 Camry Hybrid with 113,949 miles has time and 36,051 miles left; the miles run out first at its pace", () => {
    const b = batteryLeft(batteryTerm("Toyota", "Camry", 2020, true)!, 2020, 113_949, NOW);
    expect(b.over).toBe(false);
    expect(b.milesLeft).toBe(36_051);
    expect(b.monthsLeft).toBeGreaterThan(30); // to about Oct 2029, from the earliest plausible start
    expect(b.endsBy).toBe("miles");
    expect(batteryText(b)).toMatch(/^Hybrid battery warranty: about 2 years or 36,051 miles left \(at its pace, the miles run out first\) \(Toyota: 10 years\/150,000 miles from first use/);
  });

  it("a 2019 Accord Hybrid with 110,607 miles is past Honda's shorter term", () => {
    const b = batteryLeft(batteryTerm("Honda", "Accord", 2019, true)!, 2019, 110_607, NOW);
    expect(b.over).toBe(true);
    // Past the 8/100,000 term, but a car first sold in a 10/150,000 state is still covered: both are said.
    expect(batteryText(b)).toMatch(/^Hybrid battery warranty: past Honda's 8-year\/100,000-mile term, but if it was first sold in a state with the 10-year\/150,000-mile term, about \d+ months or 39,393 miles left: ask a Honda dealer to check by VIN$/);
    const old = batteryLeft(batteryTerm("Honda", "Accord", 2017, true)!, 2017, 160_000, NOW);
    // Past both terms: how far past, and what to check, with no claim about who pays (Dec 16 review).
    expect(batteryText(old)).toBe("Hybrid battery warranty: past Honda's 8-year/100,000-mile term (160,000 miles is 60,000 past its 100,000-mile limit). Other coverage may still apply (a certified or extended warranty): ask the dealer to check by VIN, and get a battery health test before buying");
    // The review's Camry: 107,886 miles on a 2016 Toyota.
    expect(batteryText(batteryLeft(batteryTerm("Toyota", "Camry", 2016, true)!, 2016, 107_886, NOW))).toContain("107,886 miles is 7,886 past its 100,000-mile limit");
    expect(batteryText(old)).not.toMatch(/yours to pay/);
  });
});
