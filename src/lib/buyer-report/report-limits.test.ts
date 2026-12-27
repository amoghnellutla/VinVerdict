import { describe, expect, it } from "vitest";
import { summarizeHistory } from "@/lib/history/summary";
import { buildReport, fitReport, type ReportInput } from "./report";
import { cleanReport } from "./clean";
import * as A from "./accord2017.fixture";
import { readPage } from "./page";

// A report with every list at (and past) its limit and every free text long: what's stored must fit the inbox's
// detail column (16,000 bytes) and read back the same, with the decisive facts (the call, why, the conditions, the
// report's own gaps, a disagreeing copy of the VIN) never trimmed away.
const long = (k: number) => `Reason ${k} ${"word ".repeat(120)}`;
const worst = (): ReportInput => ({
  key: "dealer.example/inventory/1", url: A.URL, name: "2017 Honda Accord Hybrid Touring", price: 9_995, miles: 192_910, vin: A.VIN, at: A.NOW.toISOString(),
  car: { year: 2017, make: "HONDA", model: "Accord", trim: "Touring", hybrid: true, color: "Grey", plant: "Sayama, Japan", vinOk: true, decodedTrim: null, decoded: false },
  seller: { name: "Example Motors", kind: "dealer", city: "Newport", state: "NC" },
  rules: [], verdict: { ...A.VERDICT, headline: long(0), reasons: Array.from({ length: 10 }, (_, k) => long(k)), changeMind: Array.from({ length: 10 }, (_, k) => long(k + 20)) },
  money: A.MONEY, history: summarizeHistory(A.HISTORY, A.NOW),
  recalls: Array.from({ length: 12 }, (_, k) => ({ ...A.RECALLS[0], campaign: `2${k}V00000${k % 10}`, summary: long(k), consequence: long(k), remedy: long(k) })),
  complaints: A.COMPLAINTS, battery: null,
  breaks: Array.from({ length: 10 }, (_, k) => long(k)), checklist: Array.from({ length: 30 }, (_, k) => long(k)), stops: [],
  page: readPage(`${A.PAGE_TEXT}\n${"Feature ".repeat(400)}`, []), photos: null,
  alternatives: Array.from({ length: 5 }, (_, k) => ({ ...A.ALTERNATIVES[0], url: `https://alt${k}.example/x`, name: long(k), note: long(k) })),
  copies: [{ url: "https://copy.example/x", price: 9_495, miles: 120_000, seller: long(1) }],
  buyerState: "NC", gaps: Array.from({ length: 10 }, (_, k) => long(k)), now: A.NOW,
});

describe("a report at every limit", () => {
  const r = buildReport(worst());
  const stored = fitReport(r);

  it("fits the inbox's 16 KB after trimming", () => {
    expect(new TextEncoder().encode(JSON.stringify({ kind: "buyer-report", report: stored })).length).toBeLessThan(16_000);
  });
  it("keeps its own gaps (the VIN decode didn't answer) however many the caller sent", () => {
    expect(stored.gaps.join(" ")).toMatch(/NHTSA's VIN decode didn't answer/);
    expect(cleanReport(JSON.parse(JSON.stringify(stored)))!.gaps.join(" ")).toMatch(/NHTSA's VIN decode didn't answer/);
  });
  it("keeps the call, its reasons and conditions, and the disagreeing copy of the VIN", () => {
    expect(stored.call).toBe(r.call);
    expect(stored.why).toEqual(r.why);
    expect(stored.conditions).toEqual(r.conditions);
    expect(stored.conditions.join(" ")).toMatch(/odometer photo settles the miles/);
    expect(stored.seller.map((l) => l.text).join(" ")).toMatch(/same VIN is also listed/);
  });
  it("reads back as stored: nothing the build keeps is cut again by cleanReport", () => {
    const back = cleanReport(JSON.parse(JSON.stringify(stored)))!;
    for (const k of ["why", "gaps", "changeMind", "conditions", "headline"] as const) expect(back[k]).toEqual(stored[k]);
    expect(back.money.alternatives.map((a) => [a.name, a.note])).toEqual(stored.money.alternatives.map((a) => [a.name, a.note]));
  });
});
