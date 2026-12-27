import { describe, expect, it } from "vitest";
import { njAssumed, guessWeightClass, isRecentModel } from "./nj";
import { outTheDoor } from "./outTheDoor";

const NOW = new Date("2026-11-08T12:00:00Z");

describe("outTheDoor in NJ", () => {
  it("adds tax, title, registration and inspection for a private sale", () => {
    const r = outTheDoor({ state: "NJ", price: 9000, modelYear: 2017, seller: "private", nj: { weightClass: "heavy", financed: false }, inspection: 175, now: NOW });
    // 9000 × 6.625% = 596.25; title 60; older car over 3,500 lb = 71.50
    expect(r.lines.map((l) => l.amount)).toEqual([9000, 596.25, 60, 71.5, 175]);
    expect(r.total).toBe(9902.75);
    expect(r.lines[1].note).toBe("Private sale: paid at the MVC");
  });

  it("taxes a dealer doc fee and charges the lien title fee when financed", () => {
    const r = outTheDoor({ state: "NJ", price: 21995, modelYear: 2019, seller: "dealer", nj: { weightClass: "light", financed: true }, docFee: 499, inspection: 0, now: NOW });
    const byLabel = Object.fromEntries(r.lines.map((l) => [l.label, l.amount]));
    expect(byLabel["Dealer doc fee"]).toBe(499);
    expect(byLabel["NJ sales tax (6.625%)"]).toBe(1490.23); // (21995 + 499) × 0.06625 = 1490.2275
    expect(byLabel["Title (with a lien)"]).toBe(85);
    expect(byLabel["Registration, 1 year (plates included)"]).toBe(46.5);
  });

  it("uses the higher registration rate for a model within 2 years", () => {
    const r = outTheDoor({ state: "NJ", price: 30000, modelYear: 2026, seller: "dealer", nj: { weightClass: "light", financed: false }, inspection: 0, now: NOW });
    expect(r.lines.find((l) => l.label.startsWith("Registration"))?.amount).toBe(59);
  });
});

describe("helpers", () => {
  it("isRecentModel", () => {
    expect(isRecentModel(2027, NOW)).toBe(true);
    expect(isRecentModel(2025, NOW)).toBe(true);
    expect(isRecentModel(2024, NOW)).toBe(false);
    expect(isRecentModel(null, NOW)).toBe(false);
  });

  it("guessWeightClass prefers curb weight, then body type", () => {
    expect(guessWeightClass(3605, "Sedan/Saloon")).toEqual({ value: "heavy", estimated: false });
    expect(guessWeightClass(3100, "Sport Utility Vehicle")).toEqual({ value: "light", estimated: false });
    expect(guessWeightClass(null, "Sport Utility Vehicle (SUV)/Multi-Purpose Vehicle (MPV)")).toEqual({ value: "heavy", estimated: true });
    expect(guessWeightClass(null, null)).toEqual({ value: "light", estimated: true });
  });
});

describe("what the New Jersey fees assume, said in words", () => {
  const now = new Date("2026-12-24T17:00:00Z");
  const say = (o: Partial<Parameters<typeof njAssumed>[0]> = {}) => njAssumed({ modelYear: 2014, weightClass: "light", financed: false, now, ...o });
  it("cash, under 3,500 lb: $60 title and $46.50 registration, with what a loan, a heavier car or moved plates change", () => {
    expect(say()).toBe("The $106.50 in New Jersey fees is $60.00 title and $46.50 registration, 1 year (plates included). Assumed: a cash purchase ($85.00 title with a loan), a shipping weight under 3,500 lb ($71.50 registration over it), and new plates (moving yours is $4.50 plus any weight-class difference).");
  });
  it("a loan, and a heavier car, change the total", () => {
    expect(say({ financed: true })).toContain("The $131.50 in New Jersey fees is $85.00 title (with a lien)");
    expect(say({ weightClass: "heavy" })).toContain("The $131.50 in New Jersey fees is $60.00 title and $71.50 registration");
    expect(say({ modelYear: 2026 })).toContain("$59.00 registration");
  });
});
