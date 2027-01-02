/** Best so far names a car only after a complete deep check (the owner, 2026-12-25): the gate, what counts as done, and what's checked next. */
import { describe, expect, it, vi } from "vitest";
import { pageAgainstCard, pageIdentity, wholePage } from "@/lib/buyer-report/page";
import { bestAcross, boardGroups } from "./best";
import { deepCopies } from "./deep-alt";
import { deepDone } from "./deep-done";
import { deepLookup } from "./deep-lookup";
import { almostReady, deepPlan, readyCars, type DeepPlanInput } from "./deep-plan";
import { cleanDeep, cleanDeepList, withRules, type DeepShown } from "./deep-result";
import { decide, readyForDeep } from "./eligibility";
import { ALL_DONE, allDeep, deepOk, withReport } from "./fixtures/deep-ok";
import { fastNotes, phoneNotes, worthLine } from "./phone";
import { listedKey } from "./listed";
import { recheckPlan } from "./listed-plan";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";
import { backed, listingKey, notBacked, runView } from "./run-view";
// These tests are about how a page that shows a history is re-read. TrueCar's were the only ones, and its robots.txt closes them
// (./closed-pages, 2027-01-01): the rule is lifted here so the re-reading stays tested. closed-pages.test.ts tests the rule.
vi.mock("./closed-pages", () => ({ closedSite: () => null }));

const NOW = new Date("2026-12-25T18:00:00Z");
const at = "2026-12-25T12:00:00Z";
const YESTERDAY = "2026-12-24T20:00:00Z";
const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
/** Everything a pick needs but the deep check. */
const bare = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, searchId: 1, url: `https://d${id}.example.com/car`, vin: V(id), price: 12_000, cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 12_800, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(),
    track: { status: null, quote: null, note: "", at: "2026-12-20T12:00:00Z", history: "clean" },
    ...o,
    car: { vin: V(id), year: 2015, make: "Toyota", model: "Camry", miles: 100_000, feesIncluded: true, cleanTitle: true, accident: null, seller: "dealer", ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const car = (...a: Parameters<typeof bare>) => withReport(bare(...a));
const items = (...reviewed: Reviewed[]) => [{ search: { id: 1, name: "s" }, reviewed }];

describe("the last gate before best", () => {
  const r = car(1);
  const { done: _done, ...old } = deepOk(r, at);
  void _done;
  it.each<[string, DeepShown | undefined, string, string, RegExp]>([
    ["complete", deepOk(r, at), "best", "best", /./],
    ["complete, the price came down since", deepOk(r, at, { price: 12_500 }), "best", "best", /./],
    ["none", undefined, "checking", "deep-needed", /^Not deep-checked yet$/],
    ["one part didn't run", deepOk(r, at, { done: { ...ALL_DONE, photos: false } }), "checking", "deep-incomplete", /a look at its photos/],
    ["made before `done` was kept", old, "checking", "deep-incomplete", /its price check/],
    ["a week old", deepOk(r, "2026-12-18T18:00:00Z"), "checking", "deep-outdated", /over 7 days old/],
    ["the price went up", deepOk(r, at, { price: 11_900 }), "checking", "deep-outdated", /price went up/],
    ["don't buy it as listed", deepOk(r, at, { report: { call: "not-as-listed" } }), "review", "deep-against", /don't buy it as listed/],
    ["its report says skip", deepOk(r, at, { report: { call: "skip" } }), "excluded", "deep-skip", /skip/],
    ["it says skip", deepOk(r, at, { decision: "skip" }), "excluded", "deep-skip", /skip/],
  ])("%s", (_n, deep, outcome, code, reason) => {
    const d = decide(r, { now: NOW, deep });
    expect(d).toMatchObject({ outcome, code });
    expect(d.reason).toMatch(reason);
    expect(d.action.length).toBeGreaterThan(0);
    expect(readyForDeep(d)).toBe(["deep-needed", "deep-incomplete", "deep-outdated"].includes(code));
    expect(bestAcross(items(r), 8, () => deep, { now: NOW })).toHaveLength(outcome === "best" ? 1 : 0);
  });

  it("is last: a car missing anything else says that, and a complete deep check clears none of it", () => {
    for (const x of [car(1, { track: null }), car(1, { car: { feesIncluded: null } }), car(1, { flags: [] }), car(1, { lastSeen: "2026-12-23T12:00:00Z" }), car(1, { car: { accident: "reported" } })]) {
      const [without, withIt] = [decide(x, { now: NOW }), decide(x, { now: NOW, deep: deepOk(x, at) })];
      expect(withIt.outcome).not.toBe("best");
      expect(without.code).toBe(withIt.code);
      expect(readyForDeep(without)).toBe(false);
    }
  });

  it("the board counts ready cars apart, and an empty list stays empty", () => {
    const g = boardGroups(items(car(1), car(2, { track: null })), undefined, { now: NOW });
    expect(g.counts).toMatchObject({ best: 0, checking: 2 });
    expect(g.ready.map((x) => x.r.id)).toEqual([1]);
  });
});

describe("whose answer it is", () => {
  it("any of the car's listings, the newest first", () => {
    const r = car(1, { alsoOn: [{ source: "x", url: "https://other.example.com/a", price: 12_000 }] });
    const elsewhere = deepOk(r, at, { key: listingKey("https://other.example.com/a") });
    expect(deepLookup([deepOk(r, YESTERDAY), elsewhere])(r)).toBe(elsewhere);
    expect(decide(r, { now: NOW, deep: deepLookup([elsewhere])(r) }).outcome).toBe("best");
  });
  it("never another car's at an address used again: its VIN, else its year or miles", () => {
    const r = car(1);
    expect(deepLookup([deepOk(r, at, { vin: V(2) })])(r)).toBeUndefined();
    expect(deepLookup([deepOk(r, at, { vin: null, miles: 60_000 })])(r)).toBeUndefined();
    expect(deepLookup([deepOk(car(2), at)])(r)).toBeUndefined();
  });
  it("`done` and the VIN survive the collector's round trip and his rules; only a real true counts", () => {
    const r = car(1);
    const real = { ...deepOk(r, at), vin: "4T1BD1FK2EU110362" };
    const back = withRules(cleanDeep(JSON.parse(JSON.stringify(real)))!, { maxAsking: 20_000, cleanTitle: false, noAccidents: false, models: [], preferColor: null });
    expect(back).toMatchObject({ done: ALL_DONE, vin: "4T1BD1FK2EU110362" });
    expect(cleanDeep({ ...real, done: { ...ALL_DONE, photos: "yes", priced: 1 } })!.done).toMatchObject({ photos: false, priced: false, pageRead: true });
    expect(cleanDeepList(Array.from({ length: 60 }, () => real))).toHaveLength(40);
  });
});

describe("what a deep check really did", () => {
  const VIN = "4T1BD1FK2EU110362";
  const text = `2014 Toyota Camry Hybrid XLE Price $11,278 VIN ${VIN} 106,055 miles`;
  const make = (o: Partial<Parameters<typeof deepDone>[0]> = {}, page = text) => {
    const id = pageIdentity(page);
    return deepDone({
      vin: VIN, price: 11_278, miles: 106_055, ad: { year: 2014, make: "Toyota", model: "Camry" }, priced: true, page: id, whole: wholePage(page), pageCheck: pageAgainstCard({ vin: VIN, price: 11_278 }, id),
      decoded: { year: 2014, make: "TOYOTA", model: "Camry Hybrid" }, decodedVin: VIN, vinOk: true, milesAgree: true, photosRead: 6, photosOnPage: null, ai: true, ...o,
    });
  };
  it("everything done and agreeing", () => expect(make()).toEqual(ALL_DONE));
  it("the page: not read, silent on the price or the VIN, or asking more", () => {
    expect(make({ page: null, pageCheck: null })).toMatchObject({ pageRead: false, pageAgrees: false });
    expect(make({}, `2014 Toyota Camry VIN ${VIN} call for price`).pageAgrees).toBe(false);
    // Cut in the middle of its own words, it wasn't read whole; cut among its other cars, it was.
    expect(make({}, `${text} ${"Great car. ".repeat(2_000)}`).pageRead).toBe(false);
    expect(make({}, `${text}\nSimilar vehicles\n${"2019 Toyota Camry $8,999\n".repeat(900)}`).pageRead).toBe(true);
    expect(make({}, "2014 Toyota Camry Price $11,278").pageAgrees).toBe(false);
    expect(make({}, text.replace("$11,278", "$12,900"))).toMatchObject({ pageRead: true, pageAgrees: false });
  });
  it("the VIN: no answer, another car, a bad check digit, or another VIN decoded", () => {
    for (const o of [{ decoded: null }, { decoded: { year: 2015, make: "TOYOTA", model: "Camry" } }, { decoded: { year: 2014, make: "TOYOTA", model: null } }, { vinOk: false }, { decodedVin: V(1) }, { vin: null }]) expect(make(o).vinDecoded, JSON.stringify(o)).toBe(false);
  });
  it("miles: unknown, disagreeing, or nobody looked", () => {
    for (const o of [{ miles: null }, { milesAgree: false }, { milesAgree: undefined }]) expect(make(o).milesAgree).toBe(false);
  });
  it("photos: a failed read is false; none only when the page is known to have none", () => {
    expect(make({ photosRead: 0 }).photos).toBe(false);
    expect(make({ photosRead: 0, photosOnPage: 9 }).photos).toBe(false);
    expect(make({ photosRead: 0, photosOnPage: 0 }).photos).toBe(true);
    expect(make({ photosRead: 0, photosOnPage: 0, page: null }).photos).toBe(false);
  });
  it("a copy with other miles is compared even when it's the fourth, or folded into another row", () => {
    const me = car(1);
    const copy = (id: number, miles: number) => car(id, { vin: V(1), car: { vin: V(1), miles } });
    const view = { worth: [], askTitle: [], left: [] };
    expect(deepCopies(view, me, [me, copy(2, 100_000), copy(3, 100_000), copy(4, 100_000), copy(5, 60_000)])[0].miles).toBe(60_000);
    expect(deepCopies(view, { ...me, merged: [copy(6, 60_000)] }, []).map((c) => c.miles)).toEqual([60_000]);
  });
});

describe("the phone, the run card and queued notes follow the same gate", () => {
  const SINCE = "2026-12-25T11:00:00Z";
  // A phone alert also needs a VIN with a right check digit and, for a Good deal, under 100,000 miles.
  const r = car(1, { vin: "4T1BD1FK2EU110362", car: { vin: "4T1BD1FK2EU110362", miles: 90_000 } });
  const fits = [{ url: r.url, label: "x", where: "w", search: "s" }];
  it("no deep check: to check, said nowhere as a deal; complete: the deal", () => {
    expect(worthLine(r)).toMatch(/^To check: .*not deep-checked yet$/);
    expect(worthLine(r, undefined, deepOk(r, at))).toBe("urgent");
    expect(phoneNotes([], runView(fits, [r]), SINCE).urgent).toEqual([]);
    expect(phoneNotes([deepOk(r, YESTERDAY)], runView(fits, [r]), SINCE).urgent).toHaveLength(1);
    expect(fastNotes([r], new Set([r.url]), {}, "America/New_York").urgent).toEqual([]);
    expect(backed(runView(fits, [r]))).toEqual([]);
    expect(backed(runView(fits, [r], undefined, allDeep(at)))).toHaveLength(1);
  });
  it("a queued recommendation needs it, and so does a note about the deep check itself, but for the report it carries", () => {
    const partial = () => deepOk(r, at, { done: { ...ALL_DONE, photos: false } });
    expect(notBacked([r.url], [r], partial).get(r.url)).toMatch(/Deep check incomplete/);
    expect(notBacked([r.url], [r], partial, true).size).toBe(1);
    expect(notBacked([r.url], [r], () => deepOk(r, at, { report: { call: "buy" } }), true).size).toBe(0);
    expect(notBacked([r.url], [car(1, { track: null })], partial, true).size).toBe(1);
    expect(notBacked([r.url], [r], () => deepOk(r, at, { report: { call: "not-as-listed" } }), true).size).toBe(1);
  });
});

describe("which car the next deep check is for", () => {
  const plan = (o: Partial<DeepPlanInput>) => deepPlan({ board: [], run: [], done: new Map(), answers: [], paid: true, now: NOW, ...o }).map((r) => r.id);
  const fact = car(9, { track: null, tier: "great" }); // a run candidate with no accident history
  const doneOf = (...ds: DeepShown[]) => new Map(ds.map((d) => [d.key, d.price] as const));

  it("ready cars of the whole board first, best priced first, then the run's own", () => {
    const board = [car(1, { tier: "fair" }), car(2, { below: 500 }), car(3, { below: 900 }), car(4, { tier: "great" }), fact];
    expect(readyCars(board, NOW).map((r) => r.id)).toEqual([4, 3, 2, 1]);
    expect(plan({ board, run: [fact, board[1]] })).toEqual([4, 3, 2, 1, 9]);
    // A stored Great deal is looked into though its history isn't known and no run found it (this line said the opposite
    // until 2026-12-26: the reason no recovered car was ever checked).
    expect(plan({ board: [fact], run: [] })).toEqual([9]);
  });
  it("one offer once under two searches; another seller's ad of the car is its own offer", () => {
    expect(plan({ board: [car(1), car(2, { url: car(1).url, vin: V(1), car: { vin: V(1) } })] })).toHaveLength(1);
    expect(plan({ board: [car(1), car(2, { vin: V(1), car: { vin: V(1), dealer: "Other" } })] })).toEqual([1, 2]);
  });
  it("checked in the last 7 days: skipped, unless its price dropped", () => {
    const r = car(1);
    const partial = deepOk(r, YESTERDAY, { done: { ...ALL_DONE, photos: false } });
    const full = deepOk(r, YESTERDAY);
    expect(plan({ board: [r], answers: [full], done: doneOf(full) })).toEqual([]);
    expect(plan({ board: [r], done: doneOf(partial) })).toEqual([]); // an older collector sends only this
    const lower = car(1, { price: 11_500 });
    expect(plan({ board: [lower], answers: [partial], done: doneOf(partial) })).toEqual([1]);
    expect(plan({ run: [car(9, { price: 11_500 })], done: new Map([[listingKey(car(9).url), 12_000]]) })).toEqual([9]);
  });
  it("ready, priced, but another part failed or its price rose: again once a day, after every other car", () => {
    const r = car(1);
    const partial = (when: string) => deepOk(r, when, { done: { ...ALL_DONE, photos: false } });
    const go = (d: DeepShown, o: Partial<DeepPlanInput> = {}) => plan({ board: [r], answers: [d], done: doneOf(d), ...o });
    expect(go(partial(YESTERDAY))).toEqual([1]);
    expect(go(partial(YESTERDAY), { board: [r, car(2)], run: [fact] })).toEqual([2, 9, 1]);
    expect(go(partial(at))).toEqual([]); // already today
    expect(go(partial(YESTERDAY), { paid: false })).toEqual([]);
    expect(go(partial(YESTERDAY), { tried: new Set([listingKey(r.url)]) })).toEqual([]);
    expect(go(deepOk(r, YESTERDAY), { board: [car(1, { price: 12_500 })] })).toEqual([1]);
    expect(go(deepOk(r, YESTERDAY, { report: { call: "not-as-listed" } }))).toEqual([]);
  });
  it("a complete answer isn't replaced by a free, unpriced one when the price drops", () => {
    const r = car(1, { price: 11_500 });
    const full = deepOk(car(1), YESTERDAY);
    expect(plan({ run: [r], answers: [full], done: doneOf(full), paid: false })).toEqual([]);
    expect(plan({ run: [r], answers: [full], done: doneOf(full) })).toEqual([1]);
  });
  it("its price check couldn't run: once more a day, only when it can now, only while ready", () => {
    const r = car(1);
    const unpriced = (when: string, o = {}) => deepOk(r, when, { priced: false, done: { ...ALL_DONE, priced: false }, ...o });
    const go = (d: DeepShown, o: Partial<DeepPlanInput> = {}) => plan({ board: [r], answers: [d], done: doneOf(d), ...o });
    expect(go(unpriced(YESTERDAY))).toEqual([1]);
    expect(go(unpriced(YESTERDAY), { paid: false })).toEqual([]);
    expect(go(unpriced(at))).toEqual([]); // already today
    expect(go(unpriced(YESTERDAY, { decision: "skip" }))).toEqual([]);
    expect(go(unpriced(YESTERDAY), { board: [car(1, { track: null })], run: [r] })).toEqual([]);
  });
  it("asked for twice today with no answer: not again today", () => {
    expect(plan({ board: [car(1), car(2)], tried: new Set([listingKey(car(1).url)]) })).toEqual([2]);
  });
  it("NHTSA is asked about a car only when the VIN is all that's left", () => {
    expect(almostReady([car(1, { flags: [] }), car(2, { flags: [], track: null }), car(3)], NOW).map((r) => r.id)).toEqual([1]);
  });
});

describe("history pages to re-open", () => {
  const tc = (id: number) => car(id, { track: null, below: 1_000 - id, url: `https://www.truecar.com/used-cars-for-sale/listing/${V(id)}/` });
  const reads = (ledger: Parameters<typeof recheckPlan>[1]) => recheckPlan(items(...Array.from({ length: 20 }, (_, i) => tc(i + 1))), ledger, 6, NOW).filter((x) => x.read === "history").map((x) => x.url);
  it("every car gets a turn: one never opened goes before one that showed no history days ago", () => {
    const seen = new Set<string>();
    const ledger = new Map<string, never>();
    for (let run = 0; run < 10; run++)
      for (const u of reads(ledger)) {
        seen.add(u);
        ledger.set(listedKey(u), { key: listedKey(u), url: u, state: "listed", at: "2026-12-20T00:00:00Z" } as never);
      }
    expect(seen.size).toBe(20);
  });
  it("one whose page failed is asked for again once its day's rest is over, not after every page never opened", () => {
    const at = (h: number, misses: number) => new Map([[listedKey(tc(1).url), { key: listedKey(tc(1).url), url: tc(1).url, state: "unknown", misses, at: new Date(NOW.getTime() - h * 3_600_000).toISOString() } as never]]);
    expect(reads(at(25, 1))).toContain(tc(1).url);
    expect(reads(at(20, 1))).not.toContain(tc(1).url);
    expect(reads(at(25, 2))).not.toContain(tc(1).url);
  });
});
