import { describe, expect, it } from "vitest";
import { decide, evidenceOf, severityOf, type DecisionInput } from "./decision";
import { EMPTY_REPORT } from "./history-report";
import type { RuleHit } from "./scam/rules";

const hit = (id: string, action: RuleHit["action"] = "flag", title = id): RuleHit => ({ id, action, title, reason: "" });
const base: DecisionInput = {
  hits: [],
  kind: "text",
  hasVin: true,
  hasPrice: true,
  decoded: true,
  recalls: 2,
  report: EMPTY_REPORT,
  checklist: {},
  listingStatesHistory: false,
  priced: false,
  price: null,
};
const run = (o: Partial<DecisionInput>) => decide({ ...base, ...o });

describe("decide: the next step", () => {
  it("never calls a car safe: nothing found is 'worth investigating' with the unknowns listed", () => {
    const d = run({});
    expect(d.level).toBe("investigate");
    expect(d.title).not.toMatch(/safe|clear|clean/i);
    const car = d.areas.find((a) => a.area === "car")!;
    expect(car.unknown.join(" ")).toMatch(/Accident history: not checked/);
    expect(car.unknown.join(" ")).toMatch(/2 on record for the model year/);
    expect(car.unknown.join(" ")).toMatch(/mechanic/i);
  });

  it("stops on a known scam pattern, and says not to send money", () => {
    const d = run({ hits: [hit("deposit-first", "hide", "Deposit before viewing"), hit("rushed")] });
    expect(d.level).toBe("stop");
    expect(d.text).toMatch(/Don't send any money/);
    expect(d.findings[0].id).toBe("deposit-first");
  });

  it("a missing VIN means 'verify', not a scam", () => {
    expect(severityOf("no-vin")).toBe("verify");
    expect(evidenceOf("no-vin")).toBe("unknown");
    expect(run({ hasVin: false, hits: [hit("no-vin", "hide")] }).level).toBe("verify");
  });

  it("no VIN and no price is 'not enough information'", () => {
    const d = run({ hasVin: false, hasPrice: false, decoded: false, hits: [hit("no-vin", "hide"), hit("no-price", "hide")] });
    expect(d.level).toBe("thin");
  });

  it("an ad with two prices has a price, it just isn't clear which: ask, don't say 'no price'", () => {
    const d = run({ hasVin: false, hasPrice: false, priceNotSure: "$11,995 or $10,995", decoded: false, hits: [hit("no-vin", "hide")] });
    expect(d.level).not.toBe("thin");
    const price = d.areas.find((a) => a.area === "price")!;
    expect(price.status).toBe("verify");
    expect(price.line).toBe("The ad shows $11,995 or $10,995: ask the seller which is the price for this car");
  });

  it("a manual gearbox is a note, not a deal-breaker", () => {
    expect(run({ hits: [hit("manual", "hide")] }).level).toBe("investigate");
  });

  it("history-report damage: severe stops, minor or moderate means verify", () => {
    expect(run({ hits: [hit("report-damage", "hide")], report: { ...EMPTY_REPORT, damage: "severe" } }).level).toBe("stop");
    expect(run({ hits: [hit("report-damage", "hide")], report: { ...EMPTY_REPORT, damage: "minor" } }).level).toBe("verify");
  });

  it("a VIN-only check isn't a verdict on the deal", () => {
    const d = run({ kind: "vin", hasPrice: false });
    expect(d.level).toBe("investigate");
    expect(d.text).toMatch(/title and accident history aren't checked yet/);
    expect(d.areas.find((a) => a.area === "listing")!.status).toBe("unchecked");
  });

  it("a report that settles only one half says which half is still open (no 'not checked yet' for what it shows)", () => {
    const noDamage = run({ report: { ...EMPTY_REPORT, damage: "none" } });
    expect(noDamage.level).toBe("investigate");
    expect(noDamage.text).toMatch(/your history report shows no damage reported, but its title isn't checked yet/);
    expect(noDamage.text).toMatch(/NICB VINCheck/);
    expect(noDamage.text).not.toMatch(/accident history aren't checked/);
    expect(noDamage.text).not.toMatch(/clean title/);
    const cleanTitle = run({ kind: "vin", hasPrice: false, report: { ...EMPTY_REPORT, title: "clean" } });
    expect(cleanTitle.text).toMatch(/shows a clean title, but its accident history isn't checked yet/);
    // Opposite controls: nothing known keeps the generic line; both known keeps the clean line.
    expect(run({}).text).toMatch(/title and accident history aren't checked yet/);
    expect(run({ report: { ...EMPTY_REPORT, damage: "none", title: "clean" } }).text).toMatch(/shows a clean title and no damage/);
  });

  it("never calls the car OK without a history record covering the title and accidents (a total-loss car decodes fine)", () => {
    const decodedOnly = run({ kind: "vin", hasPrice: false, decoded: true });
    const car = (d: ReturnType<typeof run>) => d.areas.find((a) => a.area === "car")!;
    expect(car(decodedOnly).status).not.toBe("ok");
    expect(car(decodedOnly).line).not.toMatch(/no problems found|nothing serious/i);
    expect(decodedOnly.text).not.toMatch(/nothing wrong found in the records checked/i);
  });
});

describe("decide: the four areas", () => {
  it("labels where each finding's evidence comes from", () => {
    expect(evidenceOf("pay-gift-card")).toBe("ad");
    expect(evidenceOf("lien")).toBe("ad-or-seller");
    expect(evidenceOf("history-rollback")).toBe("feed");
    expect(evidenceOf("vin-mismatch")).toBe("record");
    expect(evidenceOf("too-good")).toBe("estimate");
    expect(evidenceOf("proof-stolen")).toBe("proof");
  });

  it("a listing that only claims no accidents isn't treated as checked", () => {
    const car = run({ listingStatesHistory: true }).areas.find((a) => a.area === "car")!;
    expect(car.unknown.join(" ")).toMatch(/only the listing's own claim/);
  });

  it("price: a too-good price asks for a reason; the estimate's basis is always stated", () => {
    const price = { label: "great" as const, low: 12000, high: 14000, confidence: "low" as const, unpriced: null };
    const d = run({ priced: true, price, hits: [hit("too-good")] });
    const row = d.areas.find((a) => a.area === "price")!;
    expect(row.status).toBe("verify");
    expect(row.line).toMatch(/Far below the estimated \$12,000–\$14,000/);
    expect(d.level).toBe("verify");
    const fair = run({ priced: true, price: { ...price, label: "fair" } }).areas.find((a) => a.area === "price")!;
    expect(fair.unknown.join(" ")).toMatch(/advertised prices, not what buyers paid/);
    expect(fair.unknown.join(" ")).toMatch(/rough/);
    const over = run({ priced: true, price: { ...price, label: "over" } }).areas.find((a) => a.area === "price")!;
    expect(over).toMatchObject({ status: "verify", line: "Above the estimated $12,000–$14,000: room to negotiate" });
  });

  it("ready to pay: counts the seller's answers, and a payment-app deposit stops it", () => {
    const d = run({ checklist: { titleInSellerName: true, lienOnTitle: false } });
    expect(d.areas.find((a) => a.area === "deal")!.line).toBe("2 of 4 seller questions answered");
    const all = run({ checklist: { titleInSellerName: true, lienOnTitle: false, allowsInspection: true, meetsInPersonLocally: true } });
    expect(all.areas.find((a) => a.area === "deal")!.status).toBe("ok");
    const pay = run({ hits: [hit("pay-app-upfront", "hide", "Payment-app deposit upfront")] });
    expect(pay.areas.find((a) => a.area === "deal")!.status).toBe("stop");
  });
});

describe("dealer listings and branded titles (real case 29)", () => {
  it("asks a dealer only the dealer questions, so a far-away dealer isn't pushed into 'Seller isn't local'", () => {
    const deal = (o: Partial<DecisionInput>) => run(o).areas.find((a) => a.area === "deal")!;
    expect(deal({ dealer: true }).line).toBe("0 of 1 seller question answered");
    // A dealer pays off any loan itself (case 32, a Toyota dealer's certified car): not a question for them.
    expect(deal({ dealer: true }).unknown.join(" ")).not.toMatch(/loan|lien/);
    expect(deal({ dealer: true }).unknown.join(" ")).not.toMatch(/meet in person|title in the seller's name/);
    expect(deal({}).line).toBe("0 of 4 seller questions answered");
    expect(deal({ dealer: true, checklist: { allowsInspection: true } }).line).toBe("Dealer says: inspection allowed");
  });

  it("doesn't say the title wasn't checked as if the ad's own brand was missed", () => {
    const car = run({ hits: [hit("title-brand", "hide", "Rebuilt title")] }).areas.find((a) => a.area === "car")!;
    expect(car.unknown.join(" ")).toMatch(/Title records: not checked \(the ad says rebuilt title; NMVTIS confirms it\)/);
    expect(run({}).areas.find((a) => a.area === "car")!.unknown.join(" ")).toMatch(/Title brands \(salvage, flood, rebuilt\): not checked/);
  });
});

describe("'not checked' lines say what the ad claims (real case 30)", () => {
  it("an ad that reports an accident isn't told 'accident history: not checked'", () => {
    const car = run({ hits: [hit("accident-reported", "hide", "Accident reported")] }).areas.find((a) => a.area === "car")!;
    expect(car.unknown.join(" ")).toMatch(/Accident details: not checked \(the ad reports an accident/);
  });
  it("an ad that says 'clean title' gets 'the ad says clean', not a bare 'not checked'", () => {
    const car = run({ adTitle: "clean" }).areas.find((a) => a.area === "car")!;
    expect(car.unknown.join(" ")).toMatch(/Title records: not checked \(the ad says clean; NMVTIS confirms it\)/);
  });
});

describe("the dealer's numbers in 'Ready to pay'", () => {
  it("shows the checked paper's summary, and asks to verify when a line is wrong or to refuse", () => {
    const row = (dealSheet: { summary: string; wrong: number; remove: number } | null) => run({ dealer: true, dealSheet }).areas.find((x) => x.area === "deal")!;
    const bad = row({ summary: "Dealer's numbers: 3 charges to refuse, 1 wrong.", wrong: 1, remove: 3 });
    expect(bad.line).toBe("Dealer's numbers: 3 charges to refuse, 1 wrong.");
    expect(bad.status).toBe("verify");
    expect(row({ summary: "Dealer's numbers: every line checks out.", wrong: 0, remove: 0 }).line).toBe("Dealer's numbers: every line checks out.");
    expect(row(null).line).not.toContain("Dealer's numbers");
  });
});

describe("decide: a web search's record for this VIN", () => {
  it("an online salvage-auction record is a stop on the car, labelled as a web search; a damage record a check", () => {
    const rec = run({ hits: [{ id: "web-record", action: "hide", title: "An online record shows this VIN was sold at a salvage or insurance auction, or branded", reason: "Online record for this VIN (stat.vin): sold at COPART auction with Side damage" }] });
    expect(rec.level).toBe("stop");
    const car = rec.areas.find((a) => a.area === "car")!;
    expect(car.status).toBe("stop");
    expect(rec.findings[0].evidence).toBe("web");
    const dmg = run({ hits: [{ id: "web-damage", action: "flag", title: "An online record shows damage on this VIN", reason: "x" }] });
    expect(dmg.areas.find((a) => a.area === "car")!.status).toBe("verify");
  });
});
