import { describe, expect, it } from "vitest";
import { aboutMiles, milesBetween, zipPoint } from "./distance";

describe("rough distances from ZIP areas", () => {
  it("Princeton NJ to Wood-Ridge NJ is about 50 miles; to Smyrna GA about 700", () => {
    const princeton = zipPoint("08540")!;
    expect(milesBetween(princeton, zipPoint("07075")!)).toBeGreaterThan(25);
    expect(milesBetween(princeton, zipPoint("07075")!)).toBeLessThan(80);
    expect(milesBetween(princeton, { lat: 33.88, lng: -84.51 })).toBeGreaterThan(650);
    expect(milesBetween(princeton, { lat: 33.88, lng: -84.51 })).toBeLessThan(800);
  });
  it("unknown or short ZIPs give nothing; distances read as 'about'", () => {
    expect(zipPoint("")).toBeNull();
    expect(zipPoint("99")).toBeNull();
    expect(aboutMiles(47)).toBe("about 50 miles");
    expect(aboutMiles(689)).toBe("about 700 miles");
  });
});
