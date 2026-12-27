import { describe, expect, it } from "vitest";
import { parseListing } from "@/lib/listing/parse";
import { accidentsText, readHistoryFacts } from "./history-facts";
import { readProof } from "./parse";

/**
 * Three mistakes found by reading two of the owner's real, whole Carfax PDFs (Dec 26, 2026); a short excerpt had hidden
 * them. The text here is invented, with the same shapes of line, and a made-up VIN.
 */
const report = (accident: string[], source = "NICB") => [
  "2013 Toyota Camry Hybrid XLE", "204,118 mi | VIN: 4T1BD1FKXDU000108", "28 Service History Records", "CARFAX 1-Owner Vehicle", "Personal Vehicle",
  "This CARFAX Vehicle History Report is based only on information supplied to CARFAX and available as of 12/26/26 at 9:05:00 AM (CST).",
  "Future Reliability", "Based on 2013 Toyota Camry Hybrid XLE models from the same region with similar mileage", "3-Year Reliability Forecast    What makes this vehicle have great reliability?",
  "Additional History    Owner 1", "Accident / Damage", ...accident,
  "Damage Brands", "Salvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon", "Guaranteed", "No Problem",
  `01/14/2013    ${source}    Vehicle manufactured and shipped to Virginia`, "12/17/2026    204,118    Vehicle serviced",
].join("\n");
const clean = report(["No Issues Reported", "No accidents or damage reported to CARFAX."]);
const hit = report(["Minor Damage", "Accident reported: 11/24/2023.", "11/24/2023    Damage Report    Accident reported: minor damage"]);

describe("a whole Carfax, read as its own report", () => {
  it("the date of an accident is never the number of accidents", () => {
    const h = readHistoryFacts(hit);
    expect(h.accidents).toBeNull();
    expect(accidentsText(h)).toMatch(/^At least one accident reported/);
    expect(readHistoryFacts("Accidents: 3").accidents).toBe(3);
    expect(readHistoryFacts("2 accidents reported").accidents).toBe(2);
    expect(readHistoryFacts("Accident reported: none").accidents ?? 0).toBe(0);
  });
  it("a clean one stays clean (control)", () => expect(readHistoryFacts(clean)).toMatchObject({ accidents: 0, title: "clean", asOf: "2026-12-26" }));
  it("naming NICB as one line's source doesn't make it NICB's page", () => {
    for (const s of ["NICB", "National Insurance Crime Bureau", "DMV"]) expect(readProof(report(["No accidents or damage reported to CARFAX."], s))).toMatchObject({ source: "carfax", kind: "history", report: { damage: "none" } });
    expect(readProof("NICB VINCheck results for VIN 4T1BD1FKXDU000108. This is not a vehicle history report such as a CARFAX report. No theft record. No salvage record.").source).toBe("nicb");
  });
  it("a three-year forecast after the word mileage isn't 3 miles", () => {
    expect(parseListing(clean).miles).toBe(204_118);
    expect(parseListing(`${clean}\nThe forecast assumes an average of 15,000 miles driven per year. Repairs are separate.`).miles).toBe(204_118);
    expect(parseListing("2013 Toyota Camry\nMileage: 98,450\n3-Year warranty").miles).toBe(98_450);
  });
});

describe("a Carfax's brands rows", () => {
  it("a brand's result sits a line or two under its list, and another row's No Problem never clears it (2026-12-26)", () => {
    const list = "Damage Brands\nSalvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon\n";
    const odo = "Odometer Brands\nNot Actual Mileage | Exceeds Mechanical Limits\n";
    const read = (t: string) => {
      const r = readProof(`CARFAX Vehicle History Report\n${t}\nOwner 1`);
      return { title: r.report.title, odometer: r.findings.some((f) => f.key === "odometer") };
    };
    expect(read(`${list}Problem Reported\n${odo}Guaranteed\nNo Problem`)).toEqual({ title: "branded", odometer: false });
    expect(read(`${list}Guaranteed\nNo Problem\n${odo}Problem Reported`)).toEqual({ title: "clean", odometer: true });
    expect(read(`${list}Guaranteed\nNo Problem\n${odo}Guaranteed\nNo Problem`)).toEqual({ title: "clean", odometer: false });
    // The list alone, its result cut off: nothing said of the title, whatever the odometer row says.
    expect(read(`${list}${odo}Guaranteed\nNo Problem`)).toEqual({ title: undefined, odometer: false });
  });
});
