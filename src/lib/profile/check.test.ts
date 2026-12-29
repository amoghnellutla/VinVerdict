/** A pasted listing under the buyer policy (./check.ts), the stamp every review carries (./stamp.ts) and the schedule check (./service.ts). */
import { describe, expect, it } from "vitest";
import { parseListing } from "@/lib/listing/parse";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { checkVin, normalizeVin, vinCheckDigit } from "@/lib/vin";
import { decisionForCheck, policyAnswer } from "./check";
import { profileSearchInput } from "./policy";
import { reviewService, type Schedule } from "./service";
import { stampFor } from "./stamp";

const NOW = new Date("2026-12-27T18:00:00Z");
const on = [{ make: profileSearchInput(null).make, model: profileSearchInput(null).model, active: true }];
const VIN = (() => { const v = "4T1BF1FK0EU900001"; return normalizeVin(v.slice(0, 8) + vinCheckDigit(v) + v.slice(9)); })();
const decoded = (o: Partial<DecodedVin> = {}): DecodedVin => ({ vin: VIN, year: 2014, make: "TOYOTA", model: "Camry", trim: null, body: "Sedan/Saloon", doors: 4, driveType: null, transmission: "Automatic", transmissionKind: "automatic", fuel: "Gasoline", curbWeightLb: null, displacementL: 2.5, cylinders: 4, electrification: null, errorCode: "0", errorText: "", clean: true, ...o });
const paste = (text: string, d: DecodedVin | null = decoded()) => decisionForCheck({ text, listing: parseListing(text), vinCheck: checkVin(VIN), decoded: d }, on, NOW);
const AD = `2014 Toyota Camry LE\n$9,900\n92,000 miles\nAutomatic\nVIN ${VIN}\nClean title. No accidents.`;

describe("a pasted listing", () => {
  it("has every gate, and the ad's own good words pass none of the history ones", () => {
    const d = paste(AD)!;
    expect(d.gates).toHaveLength(16);
    const of = (id: string) => d.gates!.find((g) => g.id === id)!.state;
    expect([of("identity"), of("year"), of("transmission")]).toEqual(["pass", "pass", "pass"]);
    for (const id of ["title", "accidents", "owners", "service", "value"]) expect(of(id), id).toBe("pending");
    expect(d.outcome).not.toBe("best");
  });
  it("says what fails: an old year, a rental, a VIN that's another car's", () => {
    expect(paste(AD.replace("2014", "2009"), decoded({ year: 2009 }))!.reason).toMatch(/2010 or newer/);
    expect(paste(`${AD}\nFormer rental vehicle, rental use reported`)!.gates!.find((g) => g.id === "use")!.state).toBe("fail");
    expect(paste(AD, decoded({ year: 2026, make: "SUBARU", model: "Outback" }))!.gates!.find((g) => g.id === "identity")!.state).toBe("conflict");
  });
  it("reads on the result page as what's against it, then what isn't proven", () => {
    const fine = policyAnswer(paste(AD.replace("Camry LE", "Camry Hybrid LE"), decoded({ trim: "Hybrid LE", electrification: "Strong HEV (Hybrid Electric Vehicle)" })))!;
    expect(fine).toMatchObject({ status: "Still checking", against: [] });
    expect(fine.open.length).toBeGreaterThan(4);
    const rental = policyAnswer(paste(`${AD}\nFormer rental vehicle, rental use reported`))!;
    expect(rental.status).toBe("Ruled out");
    expect(rental.against.join(" ")).toMatch(/rental/i);
    expect(policyAnswer(null)).toBeNull();
  });
  it("is nothing while the policy is off, and for a paste with no price", () => {
    expect(decisionForCheck({ text: AD, listing: parseListing(AD), vinCheck: checkVin(VIN), decoded: decoded() }, [{ ...on[0], active: false }], NOW)).toBeNull();
    expect(paste(`2014 Toyota Camry LE\nVIN ${VIN}`)).toBeNull();
  });
});

describe("the stamp", () => {
  it("is made only while his search is active, and carries the decoder's own doubt", () => {
    expect(stampFor([{ ...on[0], active: false }])).toBeUndefined();
    const b = stampFor(on)!({ year: 2014, make: "Toyota", model: "Camry", trim: null, hybrid: null }, decoded({ clean: false, errorText: "1 - Check digit" }));
    expect(b).toMatchObject({ rev: "nationwide-sedan@1", vin: { year: 2014, clean: false, note: "1 - Check digit" }, spec: { body: { kind: "sedan" } } });
    expect(stampFor(on)!({ year: 2014, make: "Toyota", model: "Camry", trim: null, hybrid: null }, null).vin).toBeNull();
  });
});

describe("service against a schedule", () => {
  const schedule: Schedule = { source: "https://example.com/schedule", items: [{ id: "oil", label: "Oil change", miles: 10_000, months: 12 }] };
  const oil = (date: string, miles: number | null) => ({ date, miles, items: ["oil" as const] });
  const car = { miles: 25_000, inService: "2024-01-10", now: NOW };
  const rows = [oil("2024-12-20", 9_800), oil("2025-12-10", 20_300)];
  it("every item on time is complete, by miles and by months", () => {
    expect(reviewService(rows, schedule, { ...car, now: new Date("2026-12-01T00:00:00Z") })).toEqual({ state: "complete", missing: [], unread: [], byCar: [], checked: 1 });
    expect(reviewService(rows, schedule, { ...car, now: new Date("2027-03-01T00:00:00Z") }).state).toBe("open");
    expect(reviewService(rows, schedule, { ...car, miles: 40_000 }).missing).toEqual(["Oil change between 20,300 and 40,000 miles"]);
  });
  it("an entry that names no work, or no miles, stands for nothing", () => {
    expect(reviewService([...rows.slice(0, 1), { date: "2025-12-10", miles: 20_300, items: [] }], schedule, car).state).toBe("open");
    expect(reviewService([rows[0], oil("2025-12-10", null)], schedule, car).state).toBe("open");
  });
  it("no records, no items or no source is never complete", () => {
    expect(reviewService([], schedule, car).state).toBe("open");
    expect(reviewService(rows, { ...schedule, items: [] }, car).state).toBe("open");
    expect(reviewService(rows, { ...schedule, source: "" }, car).state).toBe("open");
  });
});
