import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Analysis } from "@/lib/analyze";
import { powertrainOf } from "@/lib/cars/draft";
import { carFactRows } from "@/lib/report/content";
import { decide } from "@/lib/decision";
import { EMPTY_REPORT } from "@/lib/history-report";
import { fitFacts } from "@/lib/rules/rules";
import { evaluateScamRules } from "@/lib/scam/rules";
import { sellerMessage } from "@/lib/seller-message";
import { parseListing } from "./parse";

/**
 * Dec 16 complete review, P1.1: the Autotrader Camry's history, owners, MPG and hybrid lines keep what the ad
 * actually says ("Accident or Damage Reported", "Multiple Owners", "40 City / 38 Highway", "Hybrid: Gas/Electric").
 */
const CAMRY = readFileSync(new URL("./fixtures/autotrader-2016-camry-hybrid-xle.txt", import.meta.url), "utf8");
const l = parseListing(CAMRY);
const analysis = { listing: l, decoded: null, fuel: null, vinCheck: null } as unknown as Analysis;
const row = (name: string) => carFactRows(analysis, null).find((r) => r[0] === name)?.[1] ?? null;

describe("the review's Camry keeps the ad's own words", () => {
  it("reads accident-or-damage, more than one owner (no count) and the ad's MPG", () => {
    expect(l.accident).toBe("reported");
    expect(l.accidentOrDamage).toBe(true);
    expect(l.ownerCount).toBeNull();
    expect(l.ownersMultiple).toBe(true);
    expect(l.adMpg).toEqual({ city: 40, hwy: 38 });
  });
  it("the finding says accident or damage, and that severity and repair are unknown", () => {
    const hit = evaluateScamRules({ text: CAMRY, listing: l, checklist: {} }).hits.find((h) => h.id === "accident-reported");
    expect(hit?.title).toBe("Accident or damage reported");
    expect(hit?.reason).toMatch(/which it was, how bad, or how well it was repaired/);
  });
  it("the owners disclosure is a note in the history row, and the row says accident or damage", () => {
    const hits = evaluateScamRules({ text: CAMRY, listing: l, checklist: {} }).hits;
    expect(hits.find((h) => h.id === "owners-multiple")?.title).toBe("More than one owner (how many isn't said)");
    const d = decide({ hits, kind: "text", hasVin: true, hasPrice: true, decoded: false, recalls: 1, report: EMPTY_REPORT, checklist: {}, dealer: true, listingStatesHistory: false, priced: false, price: null });
    const car = d.areas.find((a) => a.area === "car")!;
    expect(car.line).toBe("Accident or damage reported");
    expect(car.unknown[0]).toMatch(/^Accident or damage details: not checked/);
    expect(d.findings.find((f) => f.id === "owners-multiple")?.severity).toBe("note");
  });
  it("the car table shows the owners disclosure and the listing's MPG", () => {
    expect(row("Owners")).toBe("More than one (how many isn't said)");
    expect(row("MPG")).toBe("40 city / 38 highway");
    expect(row("Accidents")).toMatch(/^Accident or damage reported/);
  });
  it("a hybrid by its spec line, even without a VIN decode", () => {
    expect(powertrainOf(analysis)).toEqual({ value: "hybrid", from: "the listing" });
  });
  it("the dealer message keeps the wording and asks for a battery test past the warranty", () => {
    const hits = evaluateScamRules({ text: CAMRY, listing: l, checklist: {} }).hits;
    const msg = sellerMessage({ carName: "2016 Toyota Camry Hybrid XLE", listing: l, hits, checklist: {}, recallCount: 1, topComplaint: null, batteryOver: true });
    expect(msg).toMatch(/accident or damage reported: what happened, what was repaired/);
    expect(msg).toMatch(/hybrid battery health test/);
    expect(msg).not.toMatch(/What was damaged in the accident/);
  });
  it("plain wording elsewhere is unchanged", () => {
    const other = parseListing("2018 Toyota Camry LE $15,500 82,000 miles. 2 owners. Minor accident, repaired. 28 city / 39 hwy");
    expect(other.accidentOrDamage).toBe(false);
    expect(other.ownersMultiple).toBe(false);
    expect(other.ownerCount).toBe(2);
    expect(other.adMpg).toEqual({ city: 28, hwy: 39 });
    expect(evaluateScamRules({ text: "", listing: other, checklist: {} }).hits.find((h) => h.id === "accident-reported")?.title).toBe("Accident reported");
  });
});

describe("the owner's 'No accidents' rule keeps the ad's wording", () => {
  it("says accident or damage, from the ad", () => {
    const base = { year: 2016, make: "Toyota", model: "Camry", hybrid: true, price: 14_876, color: null, adTitle: "unknown", report: { damage: "unknown", title: "unknown" }, sellerSaysAccident: null, feed: null } as const;
    expect(fitFacts({ ...base, adAccident: "reported", adAccidentOrDamage: true }).accident).toEqual({ status: "reported", from: "the ad", orDamage: true });
    expect(fitFacts({ ...base, adAccident: "reported" }).accident).toEqual({ status: "reported", from: "the ad" });
  });
});
