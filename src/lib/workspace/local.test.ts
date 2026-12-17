import { describe, expect, it } from "vitest";
import { carId, importFile, MAX_CARS, maybeSameCar, merge, parseCar, parseWorkspace, remove, setNote, upsert, type SavedCar, type Workspace } from "./local";

const car = (o: Partial<SavedCar> = {}): SavedCar => ({
  id: "vin-1hgcr2f8xha000123", savedAt: "2026-11-10T08:00:00.000Z", title: "2017 Honda Accord EX-L", text: "2017 Honda Accord EX-L $9,000",
  vin: "1HGCR2F8XHA000123", price: 9000, miles: 98000, level: "investigate", verdict: "Worth investigating",
  areas: [{ area: "listing", status: "ok", line: "No scam warning signs in the ad" }], unknown: 5, warnings: [], note: "", ...o,
});
const empty: Workspace = { version: 1, cars: [] };

describe("workspace", () => {
  it("round-trips a saved car", () => {
    expect(parseCar(JSON.parse(JSON.stringify(car())))).toEqual(car());
    expect(parseCar(JSON.parse(JSON.stringify(car({ dealerFee: 799 }))))?.dealerFee).toBe(799);
  });

  it("refuses or cleans a tampered import", () => {
    expect(importFile("not json")).toBeNull();
    expect(importFile("x".repeat(1_000_001))).toBeNull();
    const w = importFile(JSON.stringify({
      cars: [
        car({ id: "bad id with spaces" }),
        { ...car({ id: "ad-1" }), level: "safe" },
        { ...car({ id: "ad-2" }), vin: "<script>alert(1)</script>", price: -5, miles: Number.MAX_SAFE_INTEGER, title: "x".repeat(5000), extra: "dropped" },
        "a string",
        null,
      ],
    }))!;
    expect(w.cars).toHaveLength(1);
    const c = w.cars[0] as SavedCar & { extra?: unknown };
    expect(c.id).toBe("ad-2");
    expect(c.vin).toBeNull();
    expect(c.price).toBeNull();
    expect(c.miles).toBeNull();
    expect(c.title).toHaveLength(300);
    expect(c.extra).toBeUndefined();
  });

  it("keeps the newest first, replaces the same car, keeps the note, and caps the list", () => {
    let w = upsert(empty, car());
    w = setNote(w, car().id, "Call Tuesday");
    w = upsert(w, car({ price: 8500 }));
    expect(w.cars).toHaveLength(1);
    expect(w.cars[0]).toMatchObject({ price: 8500, note: "Call Tuesday" });
    for (let i = 0; i < 30; i++) w = upsert(w, car({ id: `ad-${i}`, vin: null }));
    expect(w.cars).toHaveLength(MAX_CARS);
    expect(w.cars[0].id).toBe("ad-29");
    expect(remove(w, "ad-29").cars[0].id).toBe("ad-28");
  });

  it("merging an import keeps the current copy of a car", () => {
    const current = upsert(empty, car({ note: "mine" }));
    const merged = merge(current, parseWorkspace({ cars: [car({ note: "theirs" }), car({ id: "ad-9", vin: null })] }));
    expect(merged.cars.map((c) => c.note)).toEqual(["mine", ""]);
  });

  it("spots saved ads that may be the same car", () => {
    const a = car({ id: "ad-a", vin: null, miles: 98000 });
    const b = car({ id: "ad-b", vin: null, miles: 98900, price: 7500 });
    const c = car({ id: "ad-c", vin: null, miles: 120000 });
    const pairs = maybeSameCar([a, b, c]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ a: { id: "ad-a" }, b: { id: "ad-b" }, why: "same model, 98,000 vs 98,900 miles" });
    expect(maybeSameCar([car({ id: "x-1", title: "2017 Honda Accord EX-L" }), car({ id: "x-2", title: "2018 Honda Accord EX-L", vin: null })])).toEqual([]);
  });

  it("gives a car a stable id from its VIN, or from what was pasted", () => {
    expect(carId("1HGCR2F8XHA000123", "x")).toBe("vin-1hgcr2f8xha000123");
    expect(carId(null, "same text")).toBe(carId(null, "same text"));
    expect(carId(null, "same text")).not.toBe(carId(null, "other text"));
  });
});

describe("My list keeps the details the visitor confirmed", () => {
  const details = { sourceUrl: "https://www.cars.com/vehicledetail/abc/", mpg: { comb: 33, city: 30, hwy: 38 }, powertrain: "hybrid" as const, titleStatus: "clean" as const, accident: "none" as const, year: 2017, make: "Honda", model: "Accord" };
  it("round-trips them, and a car saved before them has none", () => {
    expect(parseCar(car({ details }))?.details).toEqual(details);
    expect(parseCar(car())?.details).toBeUndefined();
  });
  it("an edited file can't slip in a bad link or odd values: each is dropped, never guessed", () => {
    const d = parseCar({ ...car(), details: { ...details, sourceUrl: "javascript:alert(1)", mpg: { comb: 900, city: "x", hwy: null }, powertrain: "rocket", titleStatus: "great", accident: 7, year: 1800 } })!.details!;
    expect(d).toMatchObject({ sourceUrl: null, mpg: null, powertrain: null, titleStatus: "unknown", accident: "unknown", year: null, make: "Honda" });
  });
  it("keeps where the title and accidents came from (a claim stays a claim after reload); odd values are dropped", () => {
    const withFrom = { ...details, titleFrom: "the listing says", accidentFrom: "your history report" };
    expect(parseCar(car({ details: withFrom }))?.details).toEqual(withFrom);
    const odd = parseCar({ ...car(), details: { ...details, titleFrom: 7, accidentFrom: "x".repeat(500) } })!.details!;
    expect(odd.titleFrom).toBeUndefined();
    expect(odd.accidentFrom).toHaveLength(80);
  });
});
