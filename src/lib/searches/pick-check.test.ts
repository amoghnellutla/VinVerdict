import { describe, expect, it, vi } from "vitest";
import type { DecodedVin } from "@/lib/nhtsa/parse";

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const decoded = (o: Partial<DecodedVin>): DecodedVin =>
  ({ vin: "x", year: 2013, make: "TOYOTA", model: "Camry", trim: null, body: null, driveType: "4x2", transmission: null, transmissionKind: "unknown", fuel: "Gasoline", curbWeightLb: null, displacementL: 2.5, cylinders: 4, electrification: "Strong HEV (Hybrid Electric Vehicle)", errorCode: "0", clean: true, ...o }) as DecodedVin;

describe("the VIN's decode in words (live audit 2026-12-11)", async () => {
  const { decodedText } = await import("./pick-check");
  it("doesn't say hybrid twice when the trim says it", () => {
    expect(decodedText(decoded({ trim: "Hybrid" }))).toBe("Hybrid, 2.5 L 4-cylinder, two-wheel drive");
    expect(decodedText(decoded({ trim: "Hybrid XLE" }))).toBe("Hybrid XLE, 2.5 L 4-cylinder, two-wheel drive");
  });
  it("says it once when the trim doesn't", () => {
    expect(decodedText(decoded({ trim: "XLE" }))).toBe("XLE, 2.5 L 4-cylinder, two-wheel drive, hybrid (gas + electric)");
  });
});
