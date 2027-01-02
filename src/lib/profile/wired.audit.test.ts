/**
 * The nationwide parts joined as the site joins them: cars reviewed, their money attached (./worth), one decision, the
 * policy's order, the board and the phone's standings. Made-up cars and a stand-in EPA figure; nothing here is a real offer.
 */
import { describe, expect, it, vi } from "vitest";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { boardView } from "@/lib/searches/board-view";
import type { SavedSearch } from "@/lib/searches/match";
import type { Reviewed } from "@/lib/searches/review";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import { decide } from "@/lib/searches/eligibility";
import { vinCheckDigit } from "@/lib/vin";
import { standingsOf } from "./alert-run";
import { built, but, DOCUMENTED, NOW, report } from "./fixtures/raw-car";
import { factsWith, PARTS } from "./parts";
import { pausedUnder, pauseWords, trip, type Guard } from "./guard";
import { NATIONWIDE_SEDAN, profileSearchInput, type BuyerPolicy } from "./policy";
import type { RawCar } from "./reference";
import { conflictRows, profileBoard, type ProfileInput } from "./view";
import { withWorth } from "./worth";

vi.mock("@/lib/fuel/client", () => ({ getFuelPrices: async () => ({ regular: 3.1 }) }));

const vin = (n: number) => { const v = `4T1BD1FK0GU${200_000 + n}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
/** A car like the documented one, near home, whose history a dated report on its own row says. */
function car(n: number, price: number, c: RawCar = DOCUMENTED, more: Partial<Reviewed["car"]> = {}): Reviewed {
  const { r, ctx } = built({ ...c, value: null }, { car: { vin: vin(n), dealer: `Dealer ${n}`, state: "NJ", lat: 40.35, lng: -74.66, accident: null, ...more } });
  const facts = ctx.reports?.[0]?.facts;
  return { ...r, id: n, searchId: 9, vin: vin(n), url: `https://dealer${n}.example.com/car/${n}`, price, cost: price, prices: [{ p: price, at: r.lastSeen }], car: { ...r.car, price, history: facts ? { ...facts, vin: vin(n), channel: "history-section" } : undefined } as Reviewed["car"] };
}
const marker = { ...profileSearchInput("08540"), id: 9, active: true, lastDealerRun: null, market: null } as unknown as SavedSearch;
const LIKE = [14_000, 14_300, 14_600, 14_900, 15_200, 15_500, 15_800];
const plain = but({ reports: [], deepCheck: false });

async function joined(cars: Reviewed[], zip: string | null = "08540", policy = NATIONWIDE_SEDAN as BuyerPolicy) {
  const reviewed = await withWorth(cars, { zip, now: NOW });
  const search = { id: 9, name: "Nationwide sedans" };
  // The deep check of each documented car, made on this very evidence.
  const deep = reviewed.filter((r) => r.car.history).map((r) => ({ ...deepOk(r, new Date(NOW.getTime() - 3_600_000)), rev: undefined }));
  const deepOf = deepLookup(deep);
  const rules = { noAccidents: true, cleanTitle: true };
  const view = boardView({ searches: [marker], items: [{ search, reviewed, zip }], deepOf, deepRead: true, rules, now: NOW, policy });
  const input: ProfileInput = { policy, now: NOW, decided: view.groups.every, ranked: view.ranked, facts: factsWith(PARTS, { policy: NATIONWIDE_SEDAN, now: NOW, all: view.groups.every }, () => zip), sources: null, coverage: [], options: () => ({ fill: "", deepLink: null, taken: false, place: null }), until: () => null, scan: null };
  return { reviewed, view, board: profileBoard(input), standings: standingsOf({ policy: NATIONWIDE_SEDAN, searches: [marker], reviewed, deepOf, rules, now: NOW }) };
}
const like = () => LIKE.map((p, k) => car(k + 20, p, plain));

describe("from found cars to the board and the phone", () => {
  it("a documented car that costs clearly less at home than seven like it is the one best offer everywhere", async () => {
    const x = await joined([car(1, 10_500), ...like()]);
    expect(x.view.groups.every.find((y) => y.r.id === 1)!.decision).toMatchObject({ outcome: "best" });
    expect(x.view.ranked.map((y) => y.r.id)).toEqual([1]);
    expect(x.board.best?.key).toBe(vin(1));
    expect(x.board.counts.best).toBe(1);
    expect(x.standings.filter((s) => s.flag === "best")).toHaveLength(1);
    // The page shows the very figure the decision was made with.
    const m = x.reviewed[0].buyer!.money!;
    expect(m.comps).toMatchObject({ strong: true, n: 7 });
    expect(x.view.groups.every.find((y) => y.r.id === 1)!.decision.gates!.find((g) => g.id === "value")!.text).toBe(m.comps.text);
  });
  it("the same car at what the others ask is no pick on any of them", async () => {
    const x = await joined([car(1, 15_000), ...like()]);
    expect([x.view.ranked.length, x.board.best, x.standings.filter((s) => s.flag === "best").length]).toEqual([0, null, 0]);
  });
  it("with too few like it, or no ZIP, no saving is claimed and nothing is a pick", async () => {
    for (const x of [await joined([car(1, 10_500), ...like().slice(0, 3)]), await joined([car(1, 10_500), ...like()], null)]) {
      expect(x.view.ranked).toEqual([]);
      expect(x.view.groups.every.find((y) => y.r.id === 1)!.decision).toMatchObject({ outcome: "checking", code: "policy-pending" });
    }
  });
  it("a cheap car with one record missing is never above, or beside, the finished one", async () => {
    const x = await joined([car(1, 10_500), car(2, 8_900, but({ reports: [report({ service: "some" })] })), ...like()]);
    expect(x.view.ranked.map((y) => y.r.id)).toEqual([1]);
    expect(x.board.best?.key).toBe(vin(1));
  });
  it("two picks: MPG comes before price, and one search may hold more than three", async () => {
    const x = await joined([car(1, 10_300), car(2, 10_900, but({ mpg: [47, 47] })), car(3, 10_400), car(4, 10_500), car(5, 10_600), ...like(), ...LIKE.flatMap((p, k) => [car(k + 40, p + 50, plain), car(k + 60, p + 90, plain)])]);
    expect(x.view.ranked.map((y) => y.r.id)[0]).toBe(2);
    expect(x.view.ranked).toHaveLength(5);
    expect(x.board.best?.key).toBe(vin(2));
  });
  it("without the policy's stamp a car is given back untouched", async () => {
    const r = { ...car(1, 10_500), buyer: undefined };
    const out = await withWorth([r], { zip: "08540", now: NOW });
    expect(out[0]).toBe(r);
    expect(decide(r, { now: NOW }).gates).toBeUndefined();
  });
});

describe("while the profile is paused", () => {
  it("the board recommends nothing, says why, and calls no car promising; the excluded car stays excluded", async () => {
    const g: Guard = { id: "a".repeat(16), at: NOW.toISOString(), release: null, trips: [trip("false-best", "x", "A car", true)] };
    const cars = [car(1, 10_500), car(2, 10_600, but({ reports: [report({ title: "branded" })] })), ...like()];
    const [open, shut] = [await joined(cars), await joined(cars, "08540", pausedUnder(NATIONWIDE_SEDAN, g))];
    expect(open.board.best?.key).toBe(vin(1));
    expect([shut.board.best, shut.view.picks, shut.view.ranked, shut.board.counts.best]).toEqual([null, [], [], 0]);
    expect(shut.board.groups.find((x) => x.id === "promising")!.total).toBe(0);
    expect(shut.board.groups.find((x) => x.id === "checking")!.rows.find((r) => r.key === vin(1))!.reason).toBe(pauseWords(g));
    expect(shut.board.counts.excluded).toBe(open.board.counts.excluded);
    expect(shut.board.empty).toBe("Nothing is recommended while the search is paused.");
  });
});

describe("green on the board is a record that names this VIN", () => {
  const checks = async (c: Reviewed) => {
    const x = await joined([c, ...like()]);
    const row = [x.board.best, ...x.board.groups.flatMap((g) => g.rows)].find((r) => r?.key === vin(1))!;
    return { row, of: (id: string) => row.checks.find((k) => k.id === id)! };
  };
  it("every check the documented car passed on a dated report, NHTSA or EPA is green, with that record listed", async () => {
    const { row, of } = await checks(car(1, 10_500));
    for (const id of ["identity", "year", "body", "mpg", "title", "accidents", "owners", "use", "auction", "battery", "recalls"]) {
      expect(of(id), id).toMatchObject({ state: "Passed", tone: "good" });
      expect(of(id).from.length, id).toBeGreaterThan(0);
    }
    expect(row.conflicts).toEqual([]);
    expect(row.sources.map((s) => s.id)).toEqual(expect.arrayContaining(["vin:nhtsa", "title:carfax:2026-12-22", `offer:${car(1, 10_500).lastSeen}`]));
    expect(row.sources.find((s) => s.id === "year:nhtsa")!.says).toBe("2015");
  });
  it("the same report with no VIN on it, or another car's, isn't green", async () => {
    for (const v of [undefined, vin(77)]) {
      const c = car(1, 10_500);
      c.car.history = { ...c.car.history!, vin: v };
      const { of } = await checks(c);
      for (const id of ["title", "accidents", "owners", "use", "auction", "battery"]) expect(of(id).tone, `${id} ${v}`).not.toBe("good");
    }
  });
  it("a year only the ad gives is passed, and plain", async () => {
    const c = car(1, 10_500);
    c.buyer = { ...c.buyer!, vin: { ...c.buyer!.vin!, year: null } };
    const { of } = await checks(c);
    expect(of("year")).toMatchObject({ state: "Passed", tone: "plain" });
  });
  it("two reports that word the same news differently don't disagree; a clean one and a branded one do", () => {
    const e = (id: string, value: string, adverse: boolean) => ({ id, field: "title", value, adverse, vin: vin(1), origin: id, observedAt: NOW.toISOString(), effectiveAt: null, scope: "vehicle" as const, retrieval: "ok" as const });
    expect(conflictRows([e("a", "branded", true), e("b", "total loss", true)])).toEqual([]);
    expect(conflictRows([e("a", "branded", true), e("b", "clean", false)])).toHaveLength(1);
  });
});
