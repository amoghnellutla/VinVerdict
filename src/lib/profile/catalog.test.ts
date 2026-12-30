/**
 * Which EPA versions a car can still be (./catalog.ts). The rows here have the file's shape and are written by hand, so
 * the rules are tested whatever the file says; the published numbers themselves are checked at the end, against the file.
 * The NHTSA answers are the fields its decoder really gives for these models (read Dec 27, 2026).
 */
import { describe, expect, it } from "vitest";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { EPA_COUNT, specFor, variantsFor, type CarAsked, type EpaFile } from "./catalog";
import { decodedName } from "./spec";

type T = [make: string, model: string, year: number, trany: string, kind: string, displ: number, hybrid: string, mpg: number];
function file(rows: T[]): EpaFile {
  const words: string[] = [];
  const ref = (s: string) => (words.includes(s) ? words.indexOf(s) : words.push(s) - 1);
  const cars: EpaFile["cars"] = {};
  rows.forEach(([make, model, year, trany, kind, displ, hybrid, mpg], i) => {
    ((cars[make] ??= {})[model] ??= {})[String(year)] ??= [];
    cars[make][model][String(year)].push([i + 1, ref(trany), ref(kind), displ, 4, ref(hybrid === "electric" ? "Electricity" : "Regular Gasoline"), ref(hybrid), mpg, 0, ref(model)]);
  });
  return { source: "test", firstYear: 2010, classes: ["Compact Cars"], words, count: rows.length, cars };
}
const EPA = file([
  ["Toyota", "Corolla", 2013, "Automatic 4-spd", "AF", 1.8, "", 29],
  ["Toyota", "Corolla", 2013, "Manual 5-spd", "MF", 1.8, "", 30],
  ["Toyota", "Corolla", 2014, "Automatic (variable gear ratios)", "CF", 1.8, "", 32],
  ["Toyota", "Corolla", 2014, "Automatic 4-spd", "AF", 1.8, "", 29],
  ["Toyota", "Corolla LE Eco", 2014, "Automatic (variable gear ratios)", "CF", 1.8, "", 35],
  ["Toyota", "Yaris", 2017, "Automatic 4-spd", "AF", 1.5, "", 32],
  ["Toyota", "Yaris iA", 2017, "Automatic (S6)", "AF", 1.5, "", 35],
  ["Toyota", "Yaris iA", 2017, "Manual 6-spd", "MF", 1.5, "", 34],
  ["Scion", "iA", 2016, "Automatic (S6)", "AF", 1.5, "", 36],
  ["Mazda", "3 4-Door 2WD", 2016, "Automatic (S6)", "AF", 2, "", 33],
  ["Mazda", "3 4-Door 2WD", 2016, "Automatic (S6)", "AF", 2.5, "", 29],
  ["Mazda", "3 5-Door 2WD", 2016, "Automatic (S6)", "AF", 2, "", 32],
  ["Toyota", "Prius c", 2013, "Automatic (variable gear ratios)", "CF", 1.5, "hybrid", 50],
  ["Toyota", "Prius", 2013, "Automatic (variable gear ratios)", "CF", 1.8, "hybrid", 50],
  ["Honda", "Accord", 2015, "Automatic (variable gear ratios)", "CF", 2.4, "", 31],
  ["Honda", "Accord", 2015, "Automatic (S6)", "AF", 3.5, "", 26],
  ["Honda", "Accord Hybrid", 2015, "Automatic (variable gear ratios)", "CF", 2, "hybrid", 47],
  ["Honda", "Accord Plug-in Hybrid", 2014, "Automatic (variable gear ratios)", "CF", 2, "plugin", 46],
  ["Toyota", "Camry Hybrid LE", 2014, "Automatic (variable gear ratios)", "CF", 2.5, "hybrid", 41],
  ["Toyota", "Camry Hybrid XLE/SE", 2014, "Automatic (variable gear ratios)", "CF", 2.5, "hybrid", 40],
  ["Toyota", "Camry", 2014, "Automatic (S6)", "AF", 2.5, "", 28],
  ["Lexus", "ES 350", 2013, "Automatic (S6)", "AF", 3.5, "", 24],
  ["Lexus", "ES 300h", 2013, "Automatic (variable gear ratios)", "CF", 2.5, "hybrid", 40],
  ["Nissan", "Leaf", 2013, "Automatic (A1)", "AF", 0, "electric", 115],
]);
const nhtsa = (o: Partial<DecodedVin>): DecodedVin => ({
  vin: "x", year: null, make: null, model: null, trim: null, body: "Sedan/Saloon", doors: 4, driveType: null, transmission: null, transmissionKind: "unknown", fuel: "Gasoline",
  curbWeightLb: null, displacementL: null, cylinders: 4, electrification: null, errorCode: "0", errorText: "", clean: true, ...o,
});
const car = (year: number, make: string, model: string, d: Partial<DecodedVin> | null = {}, o: Partial<CarAsked> = {}): CarAsked => ({ year, make, model, decoded: d && nhtsa({ year, make, model, ...d }), ...o });
const spec = (c: CarAsked) => specFor(c, 30, EPA);
const mpgs = (c: CarAsked) => variantsFor(c, EPA).variants.map((v) => v.mpg).sort();

describe("MPG: only the versions the VIN leaves open, each with its own number", () => {
  it("a 2013 Corolla automatic is 29, and 29 is never 30", () => {
    expect(spec(car(2013, "Toyota", "Corolla", { displacementL: 1.8, transmission: "Automatic", transmissionKind: "automatic" })).mpg).toMatchObject({ low: 29, high: 29 });
  });
  it("the same car without its gearbox is both 29 and 30: the transmission settles it", () => {
    const s = spec(car(2013, "Toyota", "Corolla", { trim: "ZRE142L / AZE141L", displacementL: 1.8 }));
    expect(s.mpg).toMatchObject({ low: 29, high: 30, open: ["transmission"] });
    expect(s.gearbox).toEqual({ kinds: ["automatic", "manual"], from: "epa" });
  });
  it("no rating is inherited across trims: an LE may be the LE Eco, an S never is", () => {
    expect(mpgs(car(2014, "Toyota", "Corolla", { trim: "LE" }))).toEqual([29, 32, 35]);
    expect(mpgs(car(2014, "Toyota", "Corolla", { trim: "S" }))).toEqual([29, 32]);
    expect(mpgs(car(2014, "Toyota", "Corolla", { trim: "LE Eco" }))).toEqual([35]);
    // The seller's word for the trim changes nothing.
    expect(mpgs(car(2014, "Toyota", "Corolla", {}, { trim: "LE Eco" }))).toEqual([29, 32, 35]);
  });
  it("the hybrid and its gas twin are never read as each other", () => {
    expect(mpgs(car(2015, "Honda", "Accord", { trim: "Hybrid", electrification: "Strong HEV (Hybrid Electric Vehicle)", displacementL: 2 }))).toEqual([47]);
    expect(mpgs(car(2015, "Honda", "Accord", { displacementL: 2.4 }))).toEqual([31]);
    expect(mpgs(car(2015, "Honda", "Accord", { cylinders: null }))).toEqual([26, 31]);
    // An ad's "hybrid" that the VIN doesn't confirm leaves both open: it never picks the 47.
    const s = spec(car(2015, "Honda", "Accord", { cylinders: null }, { hybrid: true }));
    expect(s.mpg).toMatchObject({ low: 26, high: 47 });
    expect(s.mpg!.open).toContain("whether it's the hybrid");
    expect(s.hybrid).toBe("unknown");
  });
  it("two trims under one EPA name, and a Lexus hybrid by its number", () => {
    const hev = { electrification: "Strong HEV (Hybrid Electric Vehicle)" };
    expect(mpgs(car(2014, "Toyota", "Camry", { ...hev, trim: "XLE" }))).toEqual([40]);
    expect(mpgs(car(2014, "Toyota", "Camry", { ...hev, trim: "Hybrid" }))).toEqual([40, 41]);
    expect(mpgs(car(2013, "Lexus", "ES", { ...hev, trim: "300h", displacementL: 2.5 }))).toEqual([40]);
  });
  it("a plug-in keeps its gasoline rating; an electric car has none, whatever its MPGe", () => {
    expect(spec(car(2014, "Honda", "Accord", { electrification: "PHEV (Plug-in Hybrid Electric Vehicle)" }))).toMatchObject({ hybrid: "plugin", mpg: { low: 46, high: 46 } });
    expect(spec(car(2013, "Nissan", "Leaf", { fuel: "Electric", electrification: "BEV (Battery Electric Vehicle)", cylinders: null }))).toMatchObject({ mpg: null, noMpg: "electric", hybrid: "electric" });
  });
  it("a decoded engine EPA lists for no version gives no rating, never the nearest one", () => {
    expect(variantsFor(car(2013, "Toyota", "Corolla", { displacementL: 2.4 }), EPA)).toEqual({ variants: [], ruledOut: "engine" });
    expect(spec(car(2013, "Toyota", "Corolla", { displacementL: 2.4 }))).toMatchObject({ mpg: null, noMpg: "not-listed" });
    expect(spec(car(2012, "Toyota", "Corolla"))).toMatchObject({ mpg: null, noMpg: "not-listed" });
  });
});

describe("names that look alike", () => {
  it("a Yaris iA is a sedan with its own rating, a Yaris is the hatch", () => {
    expect(spec(car(2017, "Toyota", "Yaris iA"))).toMatchObject({ body: { kind: "sedan" }, mpg: { low: 34, high: 35 } });
    const hatch = spec(car(2017, "Toyota", "Yaris", { body: "Hatchback/Liftback/Notchback", doors: 5 }));
    expect(hatch).toMatchObject({ body: { kind: "other" }, mpg: { low: 32, high: 32 } });
  });
  it("NHTSA files the Scion iA under Toyota: it's still a Scion iA", () => {
    expect(decodedName({ make: "TOYOTA", model: "Scion iA" })).toEqual({ make: "Scion", model: "iA" });
    expect(decodedName({ make: "TOYOTA", model: "Corolla" })).toEqual({ make: "TOYOTA", model: "Corolla" });
    const c: CarAsked = { year: 2016, make: "Scion", model: "iA", decoded: nhtsa({ year: 2016, make: "TOYOTA", model: "Scion iA", displacementL: 1.5 }) };
    expect(spec(c)).toMatchObject({ body: { kind: "sedan" }, mpg: { low: 36, high: 36 }, gearbox: { kinds: ["automatic"], from: "epa" } });
  });
  it("the Mazda3 sedan and hatch are told apart by the VIN, its two engines too", () => {
    expect(spec(car(2016, "Mazda", "Mazda3", { trim: "Sport/GX", displacementL: 2 }))).toMatchObject({ body: { kind: "sedan" }, mpg: { low: 33, high: 33 } });
    expect(spec(car(2016, "Mazda", "MAZDA3", { displacementL: 2, body: "Hatchback/Liftback/Notchback", doors: 5 }))).toMatchObject({ body: { kind: "other" }, mpg: { low: 32, high: 32 } });
    expect(spec(car(2016, "Mazda", "Mazda3", { displacementL: 2.5 })).mpg).toMatchObject({ low: 29, high: 29 });
    expect(spec(car(2016, "Mazda", "Mazda3")).mpg).toMatchObject({ low: 29, high: 33, open: ["engine"] });
  });
  it.each<[string, string, string, number]>([["Toyota", "Prius c", "Prius C", 2013], ["Honda", "Fit", "Fit", 2015], ["Toyota", "Matrix", "Corolla Matrix", 2010], ["Pontiac", "Vibe", "Vibe", 2010], ["Mazda", "Mazda2", "Mazda2", 2013], ["Scion", "xD", "Scion xD", 2013]])(
    "a %s %s is never a sedan, by VIN or by name",
    (make, model, decodedModel, year) => {
      const d = nhtsa({ year, make: make === "Scion" ? "TOYOTA" : make, model: decodedModel, body: "Hatchback/Liftback/Notchback", doors: 5 });
      expect(spec({ year, make, model, decoded: d }).body.kind).toBe("other");
      const byName = spec({ year, make, model, decoded: null }).body;
      expect(byName.kind).toBe("other");
      expect(byName.source).toMatch(/^https:\/\/vpic\.nhtsa\.dot\.gov\//);
    },
  );
  it("the Matrix NHTSA files as a sedan with 5 doors isn't one; any other such record settles nothing", () => {
    expect(spec(car(2010, "Toyota", "Corolla Matrix", { doors: 5 })).body.kind).toBe("other");
    expect(spec(car(2013, "Toyota", "Corolla", { doors: 5 })).body.kind).toBe("unknown");
    expect(spec(car(2013, "Toyota", "Corolla", { body: "Hatchback/Liftback/Notchback", doors: 4 })).body.kind).toBe("unknown");
  });
  it("a short name never borrows a longer car's rating", () => {
    expect(variantsFor(car(2013, "Toyota", "Prius", { electrification: "Strong HEV" }), EPA).variants.map((v) => v.model)).toEqual(["Prius"]);
  });
});

describe("what isn't known stays that way", () => {
  it("no decode: the body and gearbox are unknown, whatever the ad says", () => {
    expect(spec({ year: 2016, make: "Scion", model: "iA", decoded: null })).toMatchObject({ body: { kind: "unknown" }, gearbox: { kinds: [], from: null } });
    expect(spec({ year: null, make: null, model: null, decoded: null })).toMatchObject({ mpg: null, noMpg: "not-listed", hybrid: "unknown" });
  });
  it("a decoded manual is a manual", () => expect(spec(car(2013, "Toyota", "Corolla", { transmission: "Manual/Standard", transmissionKind: "manual" })).gearbox).toEqual({ kinds: ["manual"], from: "vin" }));
});

/** The specification's table, against EPA's own file. Skipped only while the file hasn't been built (its site was down on Dec 27, 2026). */
describe.skipIf(EPA_COUNT === 0)("EPA's published numbers", () => {
  it.each<[number, number, string, string, number, string, number]>([
    [36340, 2016, "Scion", "iA", 36, "automatic", 1.5], [37885, 2017, "Toyota", "Yaris iA", 35, "automatic", 1.5], [39421, 2018, "Toyota", "Yaris iA", 35, "automatic", 1.5],
    [36521, 2016, "Mazda", "Mazda3", 33, "automatic", 2], [35627, 2015, "Honda", "Accord Hybrid", 47, "cvt", 2], [32950, 2013, "Toyota", "Corolla", 29, "automatic", 1.8],
  ])("%i is the %i %s %s at %i", (id, year, make, model, mpg, gearbox, displ) => {
    const v = variantsFor({ year, make, model, decoded: null }).variants.find((x) => x.id === id);
    expect(v).toMatchObject({ mpg, gearbox, displacementL: displ });
  });
  it.each<[string, string, string, number, number]>([["BMW", "330i", "Sport", 28, 30], ["AUDI", "A4", "Premium", 0, 30], ["MERCEDES-BENZ", "C-Class", "C300", 27, 30]])("a %s %s (%s) with no drive in its decode may be the all-wheel one, whose rating is lower", (make, model, trim, low, high) => {
    const year = make === "MERCEDES-BENZ" ? 2024 : 2020;
    const decoded = { vin: "TEST", year, make, model, trim, body: "Sedan/Saloon", doors: 4, driveType: null, fuel: "Gasoline", electrification: make === "MERCEDES-BENZ" ? "Mild HEV (Hybrid Electric Vehicle)" : null, displacementL: 2, cylinders: 4, transmission: null, transmissionKind: null } as unknown as DecodedVin;
    const of = (d: Partial<DecodedVin>) => specFor({ year, make, model, decoded: { ...decoded, ...d } }, 30).mpg!;
    expect(of({}).low).toBeLessThan(30);
    if (low) expect(of({})).toMatchObject({ low, high });
    expect(of({ driveType: "4x2" })).toMatchObject({ low: high, high });
    expect(of({ driveType: "AWD/All-Wheel Drive" }).high).toBeLessThan(30);
  });
  it("NHTSA's code for a 2025 Camry (\"80 Series\") isn't a trim: its front-drive hybrids stay possible, the all-wheel ones don't", () => {
    const decoded = { vin: "TEST", year: 2025, make: "TOYOTA", model: "Camry", trim: "80 Series", body: "Sedan/Saloon", doors: 4, driveType: "4x2", transmission: "Continuously Variable Transmission (CVT)", transmissionKind: "automatic", fuel: "Gasoline", displacementL: 2.5, cylinders: 4, electrification: "Strong HEV (Hybrid Electric Vehicle)", errorCode: "0", errorText: "", clean: true } as unknown as DecodedVin;
    const { variants, ruledOut } = variantsFor({ year: 2025, make: "Toyota", model: "Camry", trim: null, hybrid: true, decoded });
    expect(ruledOut).toBeNull();
    expect(variants.map((v) => v.mpg).sort()).toEqual([47, 51]);
  });
});
