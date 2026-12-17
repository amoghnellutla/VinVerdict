import { describe, expect, it } from "vitest";
import { PROVIDER_CAPS, searchLinks } from "./search-links";

const params = (href: string) => {
  const u = new URL(href);
  const keys = [...u.searchParams.keys()];
  // No key twice.
  expect(new Set(keys).size).toBe(keys.length);
  return Object.fromEntries(u.searchParams);
};

describe("searchLinks: one request, each site's capabilities", () => {
  it("the Sedan request: AutoTempest takes every field; Facebook takes price and years and says to set location there", () => {
    const [at, fb] = searchLinks({ make: "Honda", model: "Accord", zip: "08540", minYear: 2023, maxYear: 2023, maxPrice: 15000 });
    expect(params(at.href)).toEqual({ make: "honda", model: "accord", zip: "08540", radius: "100", minyear: "2023", maxyear: "2023", maxprice: "15000" });
    expect(at.status).toBe("Price, years and ZIP applied");
    expect(params(fb.href)).toEqual({ query: "Honda Accord 2023", maxPrice: "15000" });
    expect(fb.status).toBe("Price and years applied · Set location on Facebook");
    expect(fb.unsupported).toEqual(["zip"]);
  });

  it("a ZIP with a leading zero stays a string with its zero", () => {
    const [at] = searchLinks({ make: "Toyota", model: "Camry", zip: "01001" });
    expect(new URL(at.href).searchParams.get("zip")).toBe("01001");
  });

  it("nothing supplied: no constraint is claimed and nothing is said to be missing", () => {
    const [at, fb] = searchLinks({ make: "Honda", model: "CR-V" });
    expect(params(at.href)).toEqual({ make: "honda", model: "cr-v" });
    expect(at.status).toBe("No filters applied");
    expect(fb.unsupported).toEqual([]);
  });

  it("special characters are encoded and decode back exactly", () => {
    const [at, fb] = searchLinks({ make: "Mercedes-Benz", model: "C 300 & AMG?#", maxPrice: 20000 });
    expect(new URL(at.href).searchParams.get("model")).toBe("c 300 & amg?#");
    expect(new URL(fb.href).searchParams.get("query")).toBe("Mercedes-Benz C 300 & AMG?#");
    expect(new URL(at.href).hash).toBe("");
  });

  it("years it can't use (reversed, out of range, fractional) are left out and reported, never half-applied", () => {
    for (const [minYear, maxYear] of [[2023, 2019], [1890, 2020], [2019, 3000], [2019.5, 2020]]) {
      const [at, fb] = searchLinks({ make: "Toyota", model: "Camry", minYear, maxYear, maxPrice: 15000 });
      const p = params(at.href);
      expect(p.minyear).toBeUndefined();
      expect(p.maxyear).toBeUndefined();
      expect(at.status).toBe("Price applied · Years not applied (not a valid range)");
      expect(new URL(fb.href).searchParams.get("query")).toBe("Toyota Camry");
    }
  });

  it("a price that isn't a positive whole number is never sent", () => {
    for (const maxPrice of [0, -1, Number.NaN, Infinity, 1.5]) {
      const [at] = searchLinks({ make: "Toyota", model: "Camry", maxPrice });
      expect(params(at.href).maxprice).toBeUndefined();
      expect(at.status).toBe("Price not applied (not a valid amount)");
    }
  });

  it("a partial or all-zero ZIP is never sent, and the link says so instead of searching everywhere quietly", () => {
    for (const zip of ["123", "00000", "08540-1234", " 08540"]) {
      const [at, fb] = searchLinks({ make: "Honda", model: "CR-V", zip });
      expect(params(at.href)).toEqual({ make: "honda", model: "cr-v" });
      expect(at.status).toBe("ZIP not applied (not a valid ZIP)");
      expect(fb.invalid).toEqual(["zip"]);
    }
  });

  it("every site has a capability entry, and the radius only goes with a ZIP", () => {
    expect(Object.keys(PROVIDER_CAPS).sort()).toEqual(["AutoTempest", "Facebook Marketplace"]);
    const [at] = searchLinks({ make: "Toyota", model: "Camry", radius: 50 });
    expect(params(at.href).radius).toBeUndefined();
  });
});
