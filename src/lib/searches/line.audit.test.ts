/** Which plausible car is deep-checked next (lib/searches/deep-plan `inLine`, 2026-12-27). Every car here is made up. */
import { describe, expect, it } from "vitest";
import { inLine } from "./deep-plan";
import type { Reviewed } from "./review";

const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
/** An ad, in a place or in none, of its own car or of another ad's. */
const ad = (id: number, place: { lat?: number; lng?: number } = {}, vin = id): Reviewed =>
  ({ id, url: `https://d${id}.example.com/car`, vin: V(vin), price: 12_000, car: { vin: V(vin), year: 2015, make: "Toyota", model: "Camry", ...place } }) as unknown as Reviewed;

describe("the plausible line", () => {
  const HOME = { lat: 40.35, lng: -74.66 };
  const PHILLY = { lat: 39.95, lng: -75.17 };
  const LA = { lat: 34.05, lng: -118.24 };
  const ids = (xs: Reviewed[]) => xs.map((r) => r.id);
  const opens = () => true;
  it("gives a car near home every second place, and changes nothing without a home or a place", () => {
    const line = [1, 2, 3, 4].map((id) => ad(id, LA)).concat(ad(5, PHILLY), ad(6), ad(7, PHILLY));
    expect(ids(inLine(line, opens, HOME))).toEqual([5, 1, 7, 2, 3, 4, 6]);
    expect(ids(inLine(line, opens, null))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("a car's second ad waits for every car's first, never dropped; the ad that opens goes first", () => {
    const line = [ad(1), ad(2, {}, 1), ad(3), ad(4)];
    expect(ids(inLine(line, opens))).toEqual([1, 3, 4, 2]);
    expect(ids(inLine(line, (r) => r.id !== 1))).toEqual([2, 3, 4, 1]);
    // The first ad's check is done and it left the line: the second is still a second.
    expect(ids(inLine([ad(2, {}, 1), ad(3)], opens, null, new Set([V(1)])))).toEqual([3, 2]);
  });
});
