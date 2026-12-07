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
    expect(batteryText(old)).toMatch(/^Hybrid battery warranty: over/);
  });
});
