import { describe, expect, it } from "vitest";
import { altOf, deepAlternatives, deepCopies } from "./deep-alt";
import type { Reviewed } from "./review";
import type { RunCar } from "./run-view";

// Synthetic cars (invented VINs and addresses): only the fields the side-by-side reads.
const car = (url: string, over: Partial<{ vin: string | null; year: number; miles: number; price: number; tier: Reviewed["tier"]; searchId: number; dealer: string; source: string; cleanTitle: boolean; history: "clean" | "problem" }> = {}): Reviewed =>
  ({
    url, vin: over.vin ?? null, price: over.price ?? 12_000, cost: over.price ?? 12_000, tier: over.tier ?? "good", searchId: over.searchId ?? 1, stop: null,
    source: over.source ?? "cargurus.com", track: over.history ? { history: over.history } : null,
    car: { year: over.year ?? 2019, make: "Toyota", model: "Camry", trim: "LE", miles: over.miles ?? 70_000, vin: over.vin ?? null, dealer: over.dealer ?? "Example Motors", cleanTitle: over.cleanTitle ?? true, adText: "" },
  }) as unknown as Reviewed;
const fit = (r: Reviewed): RunCar => ({ fit: { url: r.url, label: "", where: "", search: "" }, r });

describe("the side-by-side for a deep-checked car", () => {
  const me = car("https://www.dealer-a.example/used/camry-1", { vin: "4T1B11HK1JU000002", year: 2018, miles: 95_000 });

  it("never offers the same VIN at another site (a dealer-name variant) as an alternative (R15, risk 2)", () => {
    const copy = car("https://www.cargurus.com/Cars/listing/1", { vin: "4t1b11hk1ju000002", dealer: "Dealer A Motors LLC", miles: 94_000 });
    const other = car("https://www.cars.com/vehicledetail/2", { vin: "4T1B11HK5JU000001" });
    const alts = deepAlternatives({ worth: [fit(me), fit(copy), fit(other)], askTitle: [] }, me);
    expect(alts.map((a) => a.url)).toEqual(["https://www.cars.com/vehicledetail/2"]);
  });

  it("the same alternative car on two sites appears once; two distinct VINs of the same trim stay two", () => {
    const a1 = car("https://www.cars.com/vehicledetail/2", { vin: "4T1B11HK5JU000001" });
    const a2 = car("https://www.autotrader.com/cars-for-sale/vehicle/3", { vin: "4T1B11HK5JU000001", dealer: "Example Motors Inc" });
    const b = car("https://www.autotrader.com/cars-for-sale/vehicle/4", { vin: "4T1B11HK7JU000003" });
    const alts = deepAlternatives({ worth: [fit(a1), fit(a2), fit(b)], askTitle: [] }, me);
    expect(alts.map((a) => a.vin)).toEqual(["4T1B11HK5JU000001", "4T1B11HK7JU000003"]);
  });

  it("the same listing with tracking bits isn't an alternative either", () => {
    const again = car("https://dealer-a.example/used/camry-1/?utm_source=feed", { vin: null });
    expect(deepAlternatives({ worth: [fit(again)], askTitle: [] }, me)).toEqual([]);
  });

  it("says whether each one's clean title is on record (his check or a dealer feed), never from the ad alone", () => {
    expect(altOf(car("https://x.example/1", { history: "clean" }), true).titleOnRecord).toBe(true);
    expect(altOf(car("https://x.example/2", { source: "dealer" }), true).titleOnRecord).toBe(true);
    const adOnly = altOf(car("https://x.example/3", { source: "cargurus.com" }), true);
    expect(adOnly.titleOnRecord).toBeUndefined();
    expect(adOnly.note).toMatch(/ad's word only/);
    expect(altOf(car("https://x.example/4", { cleanTitle: false }), false).titleOnRecord).toBeUndefined();
  });

  it("the same VIN elsewhere comes back as a copy with its own price, miles and seller, once per listing, even one the run left out (R15)", () => {
    const copy = car("https://www.cargurus.com/Cars/listing/1", { vin: "4t1b11hk1ju000002", dealer: "Dealer A Motors LLC", miles: 61_000, price: 11_200 });
    const again = car("https://www.cargurus.com/Cars/listing/1?utm_source=x", { vin: "4T1B11HK1JU000002" });
    const left = car("https://www.autotrader.com/cars-for-sale/vehicle/9", { vin: "4T1B11HK1JU000002", dealer: "Lot Nine" });
    const other = car("https://www.cars.com/vehicledetail/2", { vin: "4T1B11HK5JU000001" });
    const copies = deepCopies({ worth: [fit(me), fit(copy), fit(again), fit(other)], askTitle: [], left: [{ cars: [fit(left)] } as never] }, me);
    expect(copies).toEqual([
      { url: copy.url, price: 11_200, miles: 61_000, seller: "Dealer A Motors LLC" },
      { url: left.url, price: 12_000, miles: 70_000, seller: "Lot Nine" },
    ]);
  });
  it("no VIN on the checked car: no copies (an address alone can't say it's the same car)", () => {
    const noVin = car("https://www.dealer-a.example/used/camry-2", { vin: null });
    expect(deepCopies({ worth: [fit(noVin), fit(car("https://b.example/1", { vin: null }))], askTitle: [], left: [] }, noVin)).toEqual([]);
  });
});
