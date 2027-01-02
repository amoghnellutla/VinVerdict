/**
 * What a second reader found in the nationwide profile (Dec 28, 2026): ways bad news about a car could go unheard between
 * its listing, a pasted report and the one decision. Made-up cars; nothing here is a real offer.
 */
import { describe, expect, it, vi } from "vitest";
import { readHistoryDetail, usesIn } from "@/lib/evidence/history-detail";
import { decide } from "@/lib/searches/eligibility";
import type { SavedSearch } from "@/lib/searches/match";
import { boardView } from "@/lib/searches/board-view";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import { standingsFor } from "@/lib/searches/standing";
import { reviewFound, sightingsOf } from "@/lib/searches/review";
import { vinsWorthAsking } from "@/lib/searches/review-urls";
import type { FoundListing } from "@/lib/searches/store";
import { cars, input, money } from "./fixture";
import { WHOLE_REPORT } from "./gates";
import { offerReport } from "./report";
import { profileBoard, rowFor } from "./view";
import { built, but, DOCUMENTED, gate, judged, NOW, report } from "./fixtures/raw-car";
import { NATIONWIDE_SEDAN, policyRev, profileSearchInput } from "./policy";
import type { Stamp } from "./stamp";

vi.mock("@/lib/fuel/client", () => ({ getFuelPrices: async () => null }));

describe("a denial reaches only what it denies", () => {
  it.each(["No accidents, former rental", "One owner, no accidents - was a rental vehicle", "No issues, corporate fleet vehicle", "Runs without problems, used as a rental"])("%s: the use is heard", (t) => expect(usesIn(t).length).toBe(1));
  it.each(["No rental, fleet or taxi use", "Never a rental vehicle", "Rental use: No", "Rental use\nNot reported", "Rental use: no rental use reported", "Rental vehicle: none", "Rental use\nNo issues reported to CARFAX"])("%s: no use", (t) => expect(usesIn(t)).toEqual([]));
  it("the report's next line is its own fact, not this one's answer", () => {
    expect(readHistoryDetail("CARFAX 2-Owner Vehicle\nCorporate Fleet Vehicle\nNo accidents or damage reported to CARFAX")!.uses).toEqual(["corporate_fleet"]);
    expect(readHistoryDetail("03/02/2021 40,000 Example Police\nDamage reported\nNo airbag deployed")!.damageDates).toEqual(["2021-03-02"]);
    expect(readHistoryDetail("03/02/2021 40,000 Example Auction\nSold at auction\nNo title issued yet")!.auctions).toEqual([{ date: "2021-03-02", sold: true }]);
  });
  it("so a car whose ad says so is out", () => expect(judged(DOCUMENTED, { car: { adText: "No accidents, former rental" } })).toMatchObject({ outcome: "excluded", code: "policy-fail" }));
});

describe("a loan on record", () => {
  it("isn't cleared by another report that merely lists none", () => {
    const owed = report({ days: 60, loan: undefined });
    const { r, ctx } = built(but({ reports: [report({ days: 5, loan: "none" }), owed] }));
    const reports = ctx.reports!.map((x, k) => (k === 1 ? { ...x, facts: { ...x.facts, provider: "AutoCheck" as const, detail: { ...x.facts.detail!, lien: { state: "reported" as const, date: "2023-05-01" } } } } : x));
    for (const rs of [reports, [...reports].reverse()]) {
      const d = decide(r, { ...ctx, reports: rs });
      expect(gate(d, "title")).toMatchObject({ state: "pending", text: expect.stringMatching(/loan was reported/) });
      expect(d.outcome).not.toBe("best");
    }
    // A release dated after it does.
    const freed = reports.map((x, k) => (k === 0 ? { ...x, facts: { ...x.facts, detail: { ...x.facts.detail!, lien: { state: "released" as const, date: "2025-02-01" } } } } : x));
    expect(gate(decide(r, { ...ctx, reports: freed }), "title").state).toBe("pass");
  });
  it("said in the ad itself holds the title back", () => {
    const flags = [...built(DOCUMENTED).r.flags, { level: "check" as const, text: "Lien on the title: A lender still owns part of the car." }];
    expect(gate(judged(DOCUMENTED, { row: { flags } }), "title").state).toBe("pending");
  });
});

describe("a listing the search leaves out still speaks about its car", () => {
  const VIN = "4T1BF1FK5EU000000".replace(/^(.{8})./, "$1X");
  const marker = { ...profileSearchInput("08540"), id: 9, active: true, lastDealerRun: null, market: null } as unknown as SavedSearch;
  const stamp: Stamp = () => ({ ...built(but({ year: 2014, vinYear: 2014, gearbox: "unknown" })).r.buyer!, rev: policyRev(NATIONWIDE_SEDAN) });
  const found = (id: number, car: Partial<FoundListing["car"]>, vin: string | null = VIN): FoundListing => ({
    id, searchId: 9, url: `https://dealer${id}.example.com/car`, source: "cargurus", price: 12_000, vin, prices: [], firstSeen: NOW.toISOString(), lastSeen: NOW.toISOString(), track: null,
    car: { vin, year: 2014, make: "Toyota", model: "Camry", trim: null, hybrid: true, miles: 90_123, price: 12_000, seller: "dealer", dealer: "Example Motors", ...car } as FoundListing["car"],
  });
  const camry = { ...marker, id: 1, make: "Toyota", model: "Camry", minYear: 2013, maxYear: 2017, maxPrice: 14_500, cleanTitle: true } as SavedSearch;
  const at = (rows: FoundListing[], search = marker) => {
    const out = reviewFound(rows, search, { vins: {}, sightings: sightingsOf(rows), now: NOW, buyer: stamp });
    return out.filter((r) => [r, ...(r.merged ?? [])].some((x) => x.id === 1)).map((r) => decide(r, { now: NOW, twins: out }))[0];
  };
  it("another ad for the same VIN names a manual gearbox", () => {
    expect(gate(at([found(1, {})]), "transmission").state).toBe("pending");
    expect(gate(at([found(1, {}), found(2, { trim: "LE 6-Speed Manual" })]), "transmission").state).toBe("fail");
  });
  it("the same car's other ad, with no VIN on it, says its title is branded", () => {
    expect(at([found(1, {}), found(2, { titleBranded: true, adText: "2014 Toyota Camry LE. Rebuilt title." }, null)])).toMatchObject({ outcome: "excluded" });
  });
  it("the same VIN's other ad, from another dealer, says it's rebuilt: heard in every search, with or without the profile", () => {
    const rows = [found(1, {}), found(2, { titleBranded: true, dealer: "Other Lot", adText: "2014 Toyota Camry LE. Rebuilt title, was a rental vehicle." })];
    for (const s of [marker, camry]) {
      const d = at(rows, s);
      expect([d.outcome, gate(d, "title").state, gate(d, "use").state]).toEqual(["excluded", "fail", "fail"]);
    }
    const plain = reviewFound(rows, camry, { vins: {}, sightings: sightingsOf(rows), now: NOW });
    expect(decide(plain.find((r) => r.id === 1)!, { now: NOW, twins: plain }).outcome).toBe("excluded");
  });
  it("one with nothing to do with a car here stays left out", () => {
    expect(reviewFound([found(1, {}), found(2, { trim: "LE 6-Speed Manual", miles: 50_321 }, null)], marker, { vins: {}, sightings: [], now: NOW, buyer: stamp })).toHaveLength(1);
  });
});

describe("one answer on every page", () => {
  const marker = { ...profileSearchInput("08540"), id: 9, active: true, lastDealerRun: null, market: null } as unknown as SavedSearch;
  it("a search's own page, which works out no costs, doesn't hold back the car the board calls best", () => {
    const { r, ctx } = built(DOCUMENTED);
    const row = { ...r, track: { status: null, quote: null, note: "", at: NOW.toISOString(), reports: ctx.reports!.map((x) => ({ ...x, vin: r.vin })) } } as unknown as typeof r;
    const items = [{ search: { id: 1, name: "Camry" }, reviewed: [row], zip: "08540" }];
    const o = { items, deepOf: deepLookup([{ ...deepOk(row, new Date(NOW.getTime() - 3_600_000)), rev: undefined }]), rules: { noAccidents: true, cleanTitle: true }, now: NOW, policy: NATIONWIDE_SEDAN };
    const view = boardView({ ...o, searches: [marker], deepRead: true });
    expect(view.ranked).toHaveLength(1);
    const mine = { ...row, buyer: { ...row.buyer!, money: undefined } };
    const at = (x: typeof r) => standingsFor({ board: { ...o, view }, search: { id: 1, name: "Camry", active: true }, rows: [x] })[x.id];
    expect(at(mine)).toMatchObject({ best: true, rank: 0 });
    // At another price the board's costs aren't this row's.
    expect(at({ ...mine, price: 9_000 }).best).toBe(false);
  });
  it("a car over an old search's price limit still has its VIN asked about", () => {
    const camry = { ...marker, id: 1, make: "Toyota", model: "Camry", minYear: 2013, maxYear: 2017, maxPrice: 14_500 } as SavedSearch;
    const VIN = "4T1BF1FK5EU000000".replace(/^(.{8})./, "$1X");
    const dear = { id: 1, searchId: 1, url: "https://dealer1.example.com/car", source: "cargurus", price: 21_000, vin: VIN, prices: [], firstSeen: NOW.toISOString(), lastSeen: NOW.toISOString(), track: null, car: { vin: VIN, year: 2014, make: "Toyota", model: "Camry", miles: 40_123, price: 21_000, seller: "dealer" } } as unknown as FoundListing;
    expect(vinsWorthAsking([dear], camry, [], () => built(DOCUMENTED).r.buyer!)).toEqual([VIN]);
    expect(vinsWorthAsking([dear], camry, [])).toEqual([]);
  });
});

describe("a long drive home", () => {
  const safety = "Up to about 12 hours at the wheel of a car you've just met: only once the inspection says it's sound";
  const at = (cheaper: "drive" | "ship") => input([{ serial: 1, trim: "LE", money: money(10_000, { cheaper, safety }) }]);
  it("is said where he's told what to do next, and in the report's costs", () => {
    expect(profileBoard(at("drive")).best!.next).toMatch(/Driving it home: up to about 12 hours at the wheel/);
    expect(profileBoard(at("ship")).best!.next).not.toMatch(/hours at the wheel/);
    const i = at("ship");
    const x = rowFor(i, () => true)!;
    expect(offerReport({ r: x.x.r, row: x.row, money: x.money, at: i.now, gaps: [] }).costs.note).toMatch(/up to about 12 hours at the wheel/);
  });
  it("a thousand cars held are counted, and the page carries a few of each", () => {
    const one = cars([{ serial: 1, trim: "LE", gates: { title: "pending" } }]).decided[0];
    const decided = Array.from({ length: 1_000 }, (_, k) => ({ ...one, r: { ...one.r, id: k, vin: null, url: `https://lot${k}.example.com/car/${k}`, alsoOn: [], car: { ...one.r.car, vin: null, adText: "word ".repeat(800) } } }));
    const b = profileBoard({ ...at("ship"), decided, ranked: [], facts: () => ({ money: money(10_000), evidence: [], rank: null }) });
    expect(b.total).toBe(1_000);
    expect(b.groups.flatMap((g) => g.rows).length).toBeLessThanOrEqual(36);
    const page = JSON.stringify(b);
    expect(page).not.toMatch(/word word word/);
    expect(page.length).toBeLessThan(400_000);
  });
});

describe("a page of a report", () => {
  const oil = Array.from({ length: 6 }, (_, k) => `0${k + 1}/10/2024 ${(40 + k) * 1_000} Service Facility\nOil and filter changed`).join("\n");
  it("is never the whole one, however many rows it has: what isn't in it says nothing", () => {
    expect(readHistoryDetail(oil)!.rows).toBeLessThan(WHOLE_REPORT);
    expect(readHistoryDetail(`01/05/2016 12 NJ Motor Vehicle Dept.\nTitle issued or updated\n${oil}`)!.rows).toBe(7);
  });
});
