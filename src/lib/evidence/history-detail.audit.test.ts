/** A whole report's own rows (./history-detail). The Carfax text is laid out like the real ones; the car and places are made up. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { carfaxText, REPORT_VIN } from "./fixtures/carfax-owner-rate";
import { cleanHistoryDetail, readHistoryDetail, usesIn } from "./history-detail";
import { cleanHistoryFacts } from "./history-facts";
import { readPaste } from "./paste";

const real = readFileSync(join(process.cwd(), "src/lib/evidence/fixtures/carfax-minor-guardrail.txt"), "utf8");
const read = (t: string) => readHistoryDetail(t) ?? {};

describe("a whole Carfax", () => {
  it("its rows: service by operation, the loan, the damage day, the open recall", () => {
    const d = read(real);
    expect(d.rows).toBeGreaterThan(20);
    expect(d.service!.find((e) => e.date === "2024-05-18")).toEqual({ date: "2024-05-18", miles: 9_927, items: ["oil"] });
    // "Vehicle serviced" names no operation.
    expect(d.service!.find((e) => e.date === "2024-08-17")!.items).toEqual([]);
    expect(d.damageDates).toEqual(["2023-11-24"]);
    expect(d.lien).toEqual({ state: "reported", date: "2024-02-20" });
    expect(d.openRecalls).toBe(1);
    expect(d).not.toHaveProperty("uses");
    expect(d).not.toHaveProperty("auctions");
    expect(d).not.toHaveProperty("damageNone");
  });
  it("a clean one says no damage, and its loan stays open until a release", () => {
    expect(read(carfaxText())).toMatchObject({ damageNone: true, lien: { state: "reported", date: "2014-02-12" } });
    expect(read(`${carfaxText()}\n03/02/2018 60,100 Maryland\nLoan or lien released`).lien).toEqual({ state: "released", date: "2018-03-02" });
  });
});

describe("owners: previous and total are two numbers", () => {
  it.each<[string, object]>([
    ["4 previous owners", { previousOwners: 4 }],
    ["Previous owners: 3", { previousOwners: 3 }],
    ["Total owners: 4", { totalOwners: 4 }],
    ["four total owners", { totalOwners: 4 }],
  ])("%s", (t, want) => expect(readHistoryDetail(t)).toEqual(want));
  it("a bare count is neither", () => expect(readHistoryDetail("4 Owners")).toBeNull());
});

describe("uses, as stated", () => {
  it.each<[string, string[]]>([
    ["Titled or registered as rental vehicle", ["rental"]],
    ["Purchased: 2019\nCorporate Fleet Vehicle", ["corporate_fleet"]],
    ["Type of owner Government", ["government"]],
    ["Used for Uber for a year", ["rideshare"]],
    ["Rideshare vehicle", ["rideshare"]],
    ["Rental use reported, fleet use reported", ["rental", "corporate_fleet"]],
    ["No rental use reported", []],
    ["Rental use: No", []],
    ["Never used for Uber or Lyft", []],
    ["Not a fleet vehicle", []],
    ["Personal Vehicle", []],
    ["Sold by Example Motors, a licensed dealer. We offer rental car insurance", []],
  ])("%s", (t, want) => expect(usesIn(t)).toEqual(want));
});

describe("auctions: a sale isn't a listing", () => {
  it.each<[string, object[] | undefined]>([
    ["03/02/2019 41,200 Auto Auction\nSold at auction", [{ date: "2019-03-02", sold: true }]],
    ["03/02/2019 41,200 Example Auto Auction\nListed at auction", [{ date: "2019-03-02", sold: false }]],
    ["03/02/2019 41,200 Example Motors\nVehicle offered for sale", undefined],
    ["No auction sale reported. Not sold at auction", undefined],
  ])("%s", (t, want) => expect(read(t).auctions).toEqual(want));
});

describe("a hybrid battery test: only what it states", () => {
  const full = "Hybrid battery load test. Test date: 12/10/2026. Tested under load. Result: Excellent. No fault codes. Certified technician";
  it("reads each part", () => expect(read(full).battery).toEqual({ result: "excellent", date: "2026-12-10", underLoad: true, faultsClear: true, qualified: true }));
  it.each<[string, object | undefined]>([
    ["Hybrid battery test. Result: Pass", { result: null, underLoad: false }],
    ["Hybrid battery health 87%", { result: null }],
    ["Hybrid battery test. Status: Poor", { result: "poor" }],
    ["Hybrid battery test. Result: Excellent. Not tested under load", { result: "excellent", underLoad: false }],
    ["No warning lights. 150,000 mile battery warranty", undefined],
  ])("%s", (t, want) => (want ? expect(read(t).battery).toMatchObject(want) : expect(read(t).battery).toBeUndefined()));
});

describe("service words", () => {
  it.each<[string, string | undefined]>([
    ["Recommended maintenance declined", "maintenance declined"],
    ["No service records", "no service records"],
    ["Service history is incomplete", "service history is incomplete"],
    ["Full service records available", undefined],
  ])("%s", (t, want) => expect(read(t).serviceGap).toBe(want));
});

describe("keeping it", () => {
  it("reads back the same, and nothing malformed gets in", () => {
    const d = readHistoryDetail(real)!;
    expect(cleanHistoryDetail(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(cleanHistoryFacts({ accidents: 0, detail: d })!.detail).toEqual(d);
    expect(cleanHistoryDetail({ previousOwners: "4", uses: ["taxi"], service: [{ date: "soon" }], battery: { result: "great" } })).toEqual({ battery: { result: null, date: null, underLoad: false, faultsClear: false, qualified: false } });
  });
  it("a paste keeps the rows only when asked, and is otherwise exactly as before", () => {
    const o = { ownVin: REPORT_VIN, now: new Date("2026-12-27T12:00:00Z") };
    const [plain, asked] = [readPaste(carfaxText(), o), readPaste(carfaxText(), { ...o, detail: true })];
    if (!plain.ok || !asked.ok) throw new Error("not read");
    expect(plain.report.facts).not.toHaveProperty("detail");
    const { detail, ...rest } = asked.report.facts;
    expect(rest).toEqual(plain.report.facts);
    expect(detail!.rows).toBe(5);
    const test = `VIN ${REPORT_VIN}. Hybrid battery load test. Test date: 12/10/2026. Result: Excellent`;
    expect(readPaste(test, o).ok).toBe(false);
    expect(readPaste(test, { ...o, detail: true })).toMatchObject({ ok: true, summary: expect.stringContaining("a hybrid battery test") });
  });
});

describe("the title the owner saw", () => {
  const VIN = REPORT_VIN, o = { ownVin: VIN, now: new Date("2026-12-27T12:00:00Z"), detail: true };
  const note = (t: string, x: Partial<Parameters<typeof readPaste>[1]> = {}) => readPaste(t, { ...o, ...x });
  it("keeps who holds it, the VIN and the day, and no name", () => {
    const r = note(`Title seen: VIN ${VIN}, in the seller's name, Jane Q. Example`);
    if (!r.ok) throw new Error(r.message);
    expect(r.report.facts).toEqual({ detail: { titleHolder: "seller" }, channel: "owner-paste", vin: VIN, seenAt: "2026-12-27T12:00:00.000Z", asOf: "2026-12-27" });
    expect(JSON.stringify(r)).not.toMatch(/Jane|Example/);
    expect(cleanHistoryDetail(r.report.facts.detail)).toEqual({ titleHolder: "seller" });
    expect(cleanHistoryDetail({ titleHolder: "Jane" })).toBeNull();
  });
  it.each(["not in the seller's name", "in someone else's name", "isn't in the seller's name"])("%s is someone else's", (w) => {
    expect(note(`Title seen: VIN ${VIN}, ${w}`)).toMatchObject({ ok: true, report: { facts: { detail: { titleHolder: "other" } } } });
  });
  it("another car's VIN is refused, and so is a title with no VIN, even confirmed", () => {
    expect(note("Title seen: VIN 1HGCM82633A004352, in the seller's name")).toMatchObject({ ok: false, message: expect.stringContaining("not this car's VIN") });
    for (const noVinOk of [false, true]) expect(note("Title seen: in the seller's name", { noVinOk })).toEqual({ ok: false, message: expect.stringContaining("VIN printed on the title") });
    expect(note(`Title seen: VIN ${VIN}, in the seller's name`, { ownVin: null })).toMatchObject({ ok: false });
  });
  it("an ad's or a report's own words never say it, nor a note that doesn't", () => {
    for (const t of [`2015 Toyota Camry, VIN ${VIN}. Clean title in the seller's name. 1 owner.`, `${carfaxText()}\nTitle seen: VIN ${VIN}, in the seller's name`]) {
      const r = note(t);
      expect(r.ok && r.report.facts.detail?.titleHolder).toBeFalsy();
    }
    expect(note(`Title seen: VIN ${VIN}, in the seller's name`, { from: "https://example.com/car" })).toMatchObject({ ok: false });
    expect(note(`Title seen: VIN ${VIN}, looks fine`)).toMatchObject({ ok: false });
    // Without the policy it reads as it always did.
    expect(note(`Title seen: VIN ${VIN}, in the seller's name`, { detail: false })).toMatchObject({ ok: false, message: expect.stringContaining("No accident, title") });
  });
});
