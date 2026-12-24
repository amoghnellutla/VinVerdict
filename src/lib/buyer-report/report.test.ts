import { describe, expect, it } from "vitest";
import { summarizeHistory } from "@/lib/history/summary";
import { fitCheck, type FitCar } from "@/lib/rules/rules";
import { photoFindings } from "@/lib/ai/photo-read";
import { readPage } from "./page";
import { buildReport, niceMake, reportProblems, type ReportInput } from "./report";
import * as A from "./accord2017.fixture";

const fit: FitCar = {
  year: 2017, make: "HONDA", model: "Accord", hybrid: true, price: 9_995, fee: null, color: "gray",
  title: { status: "clean", from: "the ad says so" }, accident: { status: "unknown", from: null },
};

function accord(over: Partial<ReportInput> = {}): ReportInput {
  const history = summarizeHistory(A.HISTORY, A.NOW);
  return {
    key: "priorityonecoastal.com/Inventory/Details/7bfdc538", url: A.URL, name: "2017 Honda Accord Hybrid Touring", price: 9_995, miles: 192_910, vin: A.VIN, at: A.NOW.toISOString(),
    car: { year: 2017, make: "HONDA", model: "Accord", trim: "Touring", hybrid: true, color: "Grey", plant: "Sayama, Japan", vinOk: true, decodedTrim: "Hybrid Touring" },
    seller: { name: "Priority One Coastal", kind: "dealer", city: "Newport", state: "NC" },
    rules: fitCheck({ maxAsking: 15_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, fit).items,
    verdict: A.VERDICT, money: A.MONEY, history, recalls: A.RECALLS, complaints: A.COMPLAINTS,
    battery: { text: "Hybrid battery warranty: past Honda's 8-year/100,000-mile term (192,910 miles is 92,910 past its 100,000-mile limit)", over: true, href: "https://hondanews.com/en-US/releases/2017-honda-accord-hybrid-press-kit-powertrain" },
    breaks: [], checklist: ["Hybrid battery: ask for a health reading (state of health) from a Honda dealer's scan tool"], stops: [],
    page: readPage(A.PAGE_TEXT, []),
    photos: { total: 24, reads: A.PHOTO_READS, findings: photoFindings(A.PHOTO_READS, { miles: 192_910, vin: A.VIN }) },
    alternatives: A.ALTERNATIVES, buyerState: "NC", gaps: [], now: A.NOW,
    ...over,
  };
}

describe("the dealer page", () => {
  const p = readPage(A.PAGE_TEXT, []);
  it("reads the fee terms, the claims and the phone", () => {
    expect(p.feeTerms).toBe("excluded");
    expect(p.docFee).toBeNull();
    expect(p.claims.cleanHistory?.toLowerCase()).toBe("clean carfax");
    expect(p.claims.noAccidents).toBe(true);
    expect(p.claims.owners).toBe(2);
    expect(p.claims.bhph).toBe(true);
    expect(p.phone).toBe("(252) 773-0100");
    expect(p.equipment).toEqual(expect.arrayContaining(["leather", "sunroof", "adaptive cruise", "backup camera"]));
  });
  it("finds a free Carfax link among the page's links", () => {
    expect(readPage("", ["https://www.carfax.com/VehicleHistory/p/Report.cfx?partner=DVW_1&vin=JHMCR6F76HC002158"]).links.carfax).toMatch(/carfax\.com/);
  });
});

describe("deep-report corpus: the 2017 Accord Hybrid Touring (the check called 0% useful)", () => {
  const r = buildReport(accord());
  it("is decision-ready (the quality gate passes)", () => {
    expect(reportProblems(r, { history: true })).toEqual([]);
  });
  it("says don't buy it as listed, and names the newer car already found", () => {
    expect(r.call).toBe("not-as-listed");
    expect(r.instead?.url).toBe("https://www.cargurus.com/Cars/listing/459973796");
    expect(r.why.join(" ")).toMatch(/8,404 fewer miles for \$11,095 with fees/);
  });
  it("doesn't count the ad's clean title as on record, and says how to settle it for free", () => {
    const title = r.rules.find((x) => x.rule === "Clean title")!;
    expect(title.status).toBe("unknown");
    expect(title.href).toBe("https://www.nicb.org/vincheck");
    expect(r.conditions).toEqual(expect.arrayContaining(["A history report shows a clean title", "A history report shows no accidents", "A hybrid battery health test comes back good"]));
  });
  it("tells the life story: one dealer group in 2020, for sale again now, 2 owners fits", () => {
    expect(r.timeline.map((t) => t.text).join("\n")).toMatch(/most from one dealer group \(names starting "Priority"\)/);
    expect(r.timeline.some((t) => /– now/.test(t.when) && /Priority One Coastal/.test(t.text))).toBe(true);
    expect(r.story.map((l) => l.text).join("\n")).toMatch(/The ad says 2 owners; 1 earlier sale on record fits that/);
  });
  it("lists what the photos show and what they leave out", () => {
    expect(r.photos?.missing).toContain("No photo shows the odometer reading");
    expect(r.photos?.seen.map((l) => l.text).join(" ")).toMatch(/Worn seats or steering wheel/);
    expect(r.money.leverage.join(" ")).toMatch(/hazy or yellowed headlights/);
  });
  it("prices it out the door without guessing the dealer fee", () => {
    expect(r.money.otd.total).toBeNull();
    expect(r.money.otd.note).toMatch(/excludes tax, title and fees/);
    expect(r.money.otd.lines.find((l) => l.label === "Dealer fee")?.note).toMatch(/ask for it in writing/);
    expect(r.money.otd.lines.some((l) => /NC/.test(l.label) && l.amount === 300)).toBe(true);
    expect(r.money.offer).toBe("Open at $9,500; the asking price is already inside the fair range: don't pay more than asking");
  });
  it("names each recall and what it fixes", () => {
    expect(r.recalls.map((x) => x.id)).toEqual(["23V858000", "26V332000"]);
    expect(r.recalls[0].what).toBe("The fuel pump inside the fuel tank may fail.");
  });
  it("writes the dealer message: the Carfax the ad mentions, the out-the-door price, an odometer photo, records, recalls", () => {
    expect(r.message).toMatch(/the CARFAX report your ad mentions/i);
    expect(r.message).toMatch(/out-the-door price in writing/);
    expect(r.message).toMatch(/odometer/);
    expect(r.message).toMatch(/recalls 23V858000 and 26V332000/);
    expect(r.phone).toBe("(252) 773-0100");
  });
  it("fits the inbox (16 KB)", () => {
    expect(JSON.stringify(r).length).toBeLessThan(14_000);
  });
});

describe("the call", () => {
  it("is Skip on a Stop finding", () => {
    expect(buildReport(accord({ stops: ["Branded title: salvage"] })).call).toBe("skip");
  });
  it("is Buy if when nothing better is found and the price is fair", () => {
    expect(buildReport(accord({ alternatives: [] })).call).toBe("buy-if");
  });
});

describe("makes as people write them", () => {
  it("title-cases NHTSA's capitals and keeps short ones", () => {
    expect(niceMake("HONDA")).toBe("Honda");
    expect(niceMake("MERCEDES-BENZ")).toBe("Mercedes-Benz");
    expect(niceMake("LAND ROVER")).toBe("Land Rover");
    expect(niceMake("BMW")).toBe("BMW");
    expect(niceMake("Toyota")).toBe("Toyota");
    expect(niceMake(null)).toBeNull();
  });
});
