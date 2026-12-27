import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BuyerReportView } from "@/components/reports/BuyerReportView";
import { listedKey, type Ledger } from "@/lib/searches/listed";
import { accordInput } from "./accord2017.fixture";
import { cleanReport } from "./clean";
import { latestReports } from "./latest";
import { buildReport, type BuyerReport } from "./report";

// Synthetic variants of the recorded Accord report: each changes only when it ran, its listing, its VIN or its call.
const base = buildReport(accordInput({ alternatives: [] }));
const rep = (over: Partial<BuyerReport>): BuyerReport => cleanReport(JSON.parse(JSON.stringify({ ...base, ...over })))!;
const KEY = "dealer-a.example/used/accord-1";
const VIN_A = "1HGCV3F10MA000001";
const VIN_B = "1HGCV3F10MA000002";
const adverse = rep({ key: KEY, vin: VIN_A, at: "2026-12-20T15:00:00.000Z", call: "skip", why: ["Branded title: rebuilt. A history record lists a rebuilt title."], conditions: [] });
const thin = rep({ key: KEY, vin: VIN_A, at: "2026-12-23T15:00:00.000Z", call: "buy-if", gaps: ["The listing's page wasn't read this time."] });

describe("the Deep checks page's reports (audit Deep Check risk 5)", () => {
  it("a delayed older write never replaces the newer report, whichever source arrived first", () => {
    for (const order of [[adverse, thin], [thin, adverse]]) {
      const shown = latestReports(order);
      expect(shown).toHaveLength(1);
      expect(shown[0].at).toBe(thin.at);
    }
  });

  it("a fresh thin report after an adverse one keeps and shows the earlier Skip", () => {
    const [s] = latestReports([thin, adverse]);
    expect(s.report.call).toBe("buy-if");
    expect(s.earlier).toMatchObject({ call: "skip", at: adverse.at });
    expect(s.earlier!.why[0]).toMatch(/rebuilt/);
    expect(s.report.conditions[0]).toMatch(/Settle what the deep check on Dec 20, 2026 found \(Skip it\)/);
  });

  it("a fresh Buy after an earlier Skip on the same car reads Buy only if", () => {
    const buy = rep({ key: KEY, vin: VIN_A, at: "2026-12-23T15:00:00.000Z", call: "buy", conditions: [], evidence: { priced: true, titleOnRecord: true, rulesMet: true, pageRead: true, feesKnown: true, vinDecoded: true, pageAgrees: true, milesAgree: true } });
    expect(buy.call).toBe("buy");
    const [s] = latestReports([buy, adverse]);
    expect(s.report.call).toBe("buy-if");
    expect(s.earlier?.call).toBe("skip");
  });

  it("the same VIN at a new address: both listings shown, the new one carries the earlier Skip", () => {
    const moved = rep({ key: "othersite.example/cars/77", url: "https://othersite.example/cars/77", vin: VIN_A, at: "2026-12-23T15:00:00.000Z", call: "buy-if" });
    const shown = latestReports([moved, adverse]);
    expect(shown.map((s) => s.report.key)).toEqual(["othersite.example/cars/77", KEY]);
    expect(shown[0].earlier?.call).toBe("skip");
    expect(shown[1].earlier).toBeNull();
  });

  it("R06: the same VIN with a new seller says whose listing the earlier Skip came from (the car's history, that seller's terms)", () => {
    const newSeller = rep({ key: "othersite.example/cars/77", url: "https://othersite.example/cars/77", vin: VIN_A, at: "2026-12-23T15:00:00.000Z", call: "buy-if", seller: [{ text: "Second Example Motors, Camden, NJ (a dealer).", tag: "seller", source: null, href: null }] });
    const [s] = latestReports([newSeller, adverse]);
    expect(s.earlier?.elsewhere).toBe("Priority One Coastal, Newport, NC (a dealer)");
    expect(s.report.conditions[0]).toMatch(/of this VIN at another listing \(Priority One Coastal/);
    // The same listing checked again: no "another listing".
    expect(latestReports([thin, adverse])[0].earlier?.elsewhere).toBeNull();
    const html = renderToStaticMarkup(<BuyerReportView report={s.report} earlier={s.earlier} />).replace(/&#x27;/g, "'");
    expect(html).toContain("at another listing: Priority One Coastal");
    expect(html).toContain("that seller's own terms (price, payment) don't");
  });

  it("a listing address reused by another vehicle: two cars, two anchors, no borrowed bad news", () => {
    const other = rep({ key: KEY, vin: VIN_B, at: "2026-12-23T15:00:00.000Z", call: "buy-if" });
    const shown = latestReports([other, adverse]);
    expect(shown).toHaveLength(2);
    expect(new Set(shown.map((s) => s.anchor)).size).toBe(2);
    expect(shown.find((s) => s.report.vin === VIN_B)!.earlier).toBeNull();
  });

  it("the same report from the inbox and a run report at once: shown once; a tie goes to the more cautious call", () => {
    expect(latestReports([thin, rep({ ...thin })])).toHaveLength(1);
    const tieSkip = rep({ ...thin, call: "skip" });
    expect(latestReports([thin, tieSkip])[0].report.call).toBe("skip");
    expect(latestReports([tieSkip, thin])[0].report.call).toBe("skip");
  });

  it("a report on a listing the collector found taken down says so; a listed or unchecked one says nothing", () => {
    const url = "https://www.dealer-a.example/used/accord-1";
    const r = rep({ ...thin, url });
    const ledger: Ledger = new Map([[listedKey(url), { key: listedKey(url), url, state: "gone", at: "2026-12-24T12:00:00.000Z", goneAt: "2026-12-22T12:00:00.000Z", signal: "the dealer's page says sold" }]]);
    expect(latestReports([r], ledger)[0].gone).toBe("Taken down Dec 22 (the dealer's page says sold)");
    const listed: Ledger = new Map([[listedKey(url), { key: listedKey(url), url, state: "listed", at: "2026-12-24T12:00:00.000Z" }]]);
    expect(latestReports([r], listed)[0].gone).toBeNull();
    expect(latestReports([r])[0].gone).toBeNull();
  });

  it("the page draws the earlier Skip and the take-down above the details", () => {
    const [s] = latestReports([thin, adverse]);
    const html = renderToStaticMarkup(<BuyerReportView report={s.report} earlier={s.earlier} gone="Taken down Dec 22 (sold)" />).replace(/&#x27;/g, "'");
    expect(html).toContain("An earlier deep check of this car (Dec 20, 2026) said Skip it.");
    expect(html).toContain("rebuilt");
    expect(html).toContain("Taken down Dec 22 (sold)");
    expect(html.indexOf("An earlier deep check")).toBeLessThan(html.indexOf("Your rules"));
  });

  it("an earlier Buy if is not bad news: nothing carried (control)", () => {
    const [s] = latestReports([thin, rep({ ...thin, at: "2026-12-19T15:00:00.000Z" })]);
    expect(s.earlier).toBeNull();
    expect(s.report.conditions).toEqual(thin.conditions);
  });
});
