/** The work ledger: every promising offer has one outcome, whatever happens to it (P0, 2026-12-26). Pure, no clock. */
import { describe, expect, it, vi } from "vitest";
import { feesIncluded } from "@/lib/deal/offer";
import { readFee } from "@/lib/deal/page-fee";
import { deepLookup } from "./deep-lookup";
import { almostReady, deepTurns, openable } from "./deep-plan";
import type { DeepShown } from "./deep-result";
import { decide } from "./eligibility";
import { ALL_DONE, deepOk, withReport } from "./fixtures/deep-ok";
import { listedKey, type ListedEntry } from "./listed";
import { reviewFound, VIN_MATCH_TEXT, type Reviewed } from "./review";
import { listingKey } from "./run-view";
import { cleanCounts, cleanWork, LEASE_MS, reconcile, unaccounted, workCounts, type WorkInput, type WorkItem } from "./work";
// These tests are about how a page that shows a history is re-read. TrueCar's were the only ones, and its robots.txt closes them
// (./closed-pages, 2027-01-01): the rule is lifted here so the re-reading stays tested. closed-pages.test.ts tests the rule.
vi.mock("./closed-pages", () => ({ closedSite: () => null }));

const NOW = new Date("2026-12-26T18:00:00Z");
const at = "2026-12-26T12:00:00Z";
const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
type Over = Partial<Omit<Reviewed, "car">> & { car?: object };
/** A well-priced dealer car that lacks its accident history. */
const car = (id: number, o: Over = {}): Reviewed =>
  ({
    id, searchId: 1, url: `https://d${id}.example.com/car`, vin: V(id), price: 12_000, cost: 12_000, below: 900, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "great",
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 13_000, budget: 14_500, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(), track: null,
    ...o,
    car: { vin: V(id), year: 2015, make: "Toyota", model: "Camry", miles: 100_000, feesIncluded: true, cleanTitle: true, accident: null, seller: "dealer", ...(o.car ?? {}) },
  }) as unknown as Reviewed;
/** The same, with a dated report: it lacks only its deep check. */
const ready = (id: number, o: Over = {}) => withReport(car(id, { track: { status: null, quote: null, note: "", at: "2026-12-20T12:00:00Z", history: "clean" } as never, ...o }));

const input = (board: Reviewed[], o: Partial<WorkInput> & { deep?: DeepShown[] } = {}): WorkInput => {
  const { deep = [], ...rest } = o;
  const now = o.now ?? NOW;
  const turns = deepTurns({ board, run: [], done: new Map(deep.map((d) => [d.key, d.price])), answers: deep, tried: o.tried, paid: o.paid ?? true, ledger: o.ledger, walled: o.walled, now });
  return { board, deepOf: deepLookup(deep), answers: deep, turns, reads: [], paid: true, items: [], now, ...rest };
};
const one = (i: WorkInput) => {
  const { items, missing } = reconcile(i);
  expect(missing).toEqual([]);
  expect(unaccounted({ ...i, items })).toEqual([]);
  const live = items.filter((x) => x.state !== "superseded");
  expect(live).toHaveLength(1);
  return live[0];
};
const cleanWorkLike = (items: WorkItem[]) => [...new Map(items.map((x) => [x.id, x])).values()];
const TC = "https://www.truecar.com/used-cars-for-sale/listing/TSTVN000000000001/";
const refused = (url: string, when = at): [string, ListedEntry] => [listedKey(url), { key: listedKey(url), url, state: "unknown", at: when, why: "a bot check", misses: 1 }];

describe("what each offer waits for", () => {
  const unpriced = (r: Reviewed, o = {}) => deepOk(r, at, { priced: false, priceTried: false, done: { ...ALL_DONE, priced: false }, ...o });
  it.each<[string, Reviewed, Partial<WorkInput> & { deep?: DeepShown[] }, Partial<WorkItem>, RegExp, RegExp]>([
    ["never checked", car(1), {}, { state: "queued" }, /^Not checked yet/, /place in line/],
    ["checked, its history still unknown", car(1), { deep: [deepOk(car(1), at)] }, { state: "blocked" }, /history/i, /another listing of this VIN shows a dated history/],
    ["its history page failed twice", car(1, { alsoOn: [{ source: "truecar", url: TC, price: 12_000 }] as never }), { deep: [deepOk(car(1), at)], ledger: new Map([[listedKey(TC), { ...refused(TC)[1], misses: 2 }]]) }, { state: "blocked" }, /history/i, /tried again from 2026-12-28, or another listing/],
    ["its history came: its price check is next", ready(1), { deep: [unpriced(ready(1))] }, { state: "queued" }, /price check and full review are next/, /./],
    ["the same with no free lookup left", ready(1), { deep: [unpriced(ready(1))], paid: false, noPaid: "used up" }, { state: "blocked" }, /Only its price check is left: used up/, /free lookup/],
    ["everything done", ready(1), { deep: [deepOk(ready(1), at)] }, { state: "done", outcome: "best" }, /./, /./],
    ["the check says skip", ready(1), { deep: [deepOk(ready(1), at, { decision: "skip" })] }, { state: "done", outcome: "excluded" }, /skip/, /./],
    ["the AI was busy", ready(1), { deep: [deepOk(ready(1), at, { by: "code", done: { ...ALL_DONE, ai: false } })] }, { state: "queued" }, /AI review pending/, /asks the free AI again/],
    ["asked for twice with no answer", car(1), { tried: new Set([listingKey(car(1).url)]) }, { state: "blocked" }, /started twice today/, /Tomorrow/],
    ["a plausible car whose site refused", car(1, { tier: "good" }), { ledger: new Map([refused(car(1).url)]) }, { state: "blocked" }, /couldn't be read/, /after the wait/],
    ["a plausible car with no VIN", car(1, { tier: "good", vin: null, car: { vin: null }, flags: [] }), {}, { state: "blocked" }, /No VIN/, /VIN on any listing/],
    ["four accidents and a taxi flag at a Great price", car(1, { car: { history: { accidents: 4, provider: "AutoCheck", asOf: "2026-10-24", channel: "history-section", use: ["taxi"] } } }), {}, { state: "done", outcome: "review" }, /4 accidents/, /./],
    ["a dealer fee that takes it over the limit", car(1, { price: 14_200, car: { feesIncluded: null, fee: { amount: 895, source: "dealer" } } }), {}, { state: "done", outcome: "review" }, /\$15,095, over your \$14,500 limit/, /./],
  ])("%s", (_n, r, o, want, why, next) => {
    const x = one(input([r], o));
    expect(x).toMatchObject(want);
    expect(x.why).toMatch(why);
    expect(x.next).toMatch(next);
  });

  it("a car that lacks only its check, with no page that opens, gets a free check and no paid one until a page opens", () => {
    const shut = new Map([refused(ready(1).url)]);
    const turns = (deep: DeepShown[], ledger?: WorkInput["ledger"]) => input([ready(1)], { deep, ledger }).turns.map((t) => t.free);
    expect(turns([], shut)).toEqual([true]);
    const day = "2026-12-25T12:00:00Z";
    const free = deepOk(ready(1), day, { priced: false, priceTried: false, done: { ...ALL_DONE, priced: false, pageRead: false } });
    expect(turns([free], shut)).toEqual([]);
    expect(turns([free])).toEqual([false]);
    expect(turns([deepOk(ready(1), day, { done: { ...ALL_DONE, pageRead: false } })], shut)).toEqual([]);
    expect(one(input([ready(1)], { deep: [free], ledger: shut }))).toMatchObject({ state: "blocked", why: expect.stringMatching(/page couldn't be read/) });
  });

  it("a fee already in the price is counted once, and a state's maximum isn't the dealer's fee", () => {
    const fee = (o: object) => decide(ready(1, { price: 14_200, typical: 15_000, car: o }), { now: NOW }).code;
    expect(fee({ feesIncluded: true, fee: { amount: 895, source: "dealer" } })).toBe("deep-needed");
    expect(fee({ feesIncluded: null, fee: { amount: 200, source: "dealer" } })).toBe("deep-needed");
    expect(fee({ feesIncluded: null, fee: { amount: 800, source: "cap" } })).toBe("fees-missing");
  });
});

describe("a blocked listing, then the dealer's own ad", () => {
  const blocked = "https://www.cargurus.com/details/1";
  const ledger = new Map([refused(blocked)]);
  const old = car(1, { url: blocked, car: { dealer: null } });
  const first = reconcile(input([old], { ledger })).items;
  it("another seller's ad is a recovered offer of its own", () => {
    const got = reconcile(input([old, car(2, { vin: V(1), car: { vin: V(1), dealer: "Hill Auto" } })], { ledger, items: first }));
    const dealer = got.items.find((x) => x.url.includes("d2."))!;
    expect(dealer).toMatchObject({ via: "recovered", state: "queued", grade: "great" });
    expect(got.missing).toEqual([]);
  });
  it("the blocked listing's check doesn't count as this ad's: it's in line at the same price", () => {
    const unread = deepOk(old, at, { priced: false, done: { ...ALL_DONE, pageRead: false, pageAgrees: false, photos: false, priced: false } });
    const ad = car(2, { vin: V(1), car: { vin: V(1), dealer: "Hill Auto" } });
    const go = (answers: DeepShown[], board = [old, ad]) => deepTurns({ board, run: [], done: new Map(answers.map((d) => [d.key, d.price])), answers, paid: true, ledger, now: NOW }).map((t) => t.r.url);
    expect(go([unread])).toEqual([ad.url]);
    // Folded into one row with it (the same seller), the ad still hasn't been checked.
    const folded = car(2, { vin: V(1), alsoOn: [{ source: "CarGurus", url: blocked, price: 12_000 }], merged: [old], car: { vin: V(1), dealer: "Hill Auto" } });
    expect(go([unread], [folded])).toEqual([ad.url]);
    // Two sellers' ads of the VIN that both open: each its own check.
    const other = car(3, { vin: V(1), car: { vin: V(1), dealer: "Lakeside" } });
    expect(go([], [ad, other]).sort()).toEqual([ad.url, other.url].sort());
    // Its own check does count.
    expect(go([unread, deepOk(ad, at)])).toEqual([]);
  });
  it("the same seller's ad takes over the blocked one's place, on its own link and price", () => {
    const row = car(2, { vin: V(1), alsoOn: [{ source: "CarGurus", url: blocked, price: 12_000 }], merged: [old], car: { vin: V(1), dealer: "Hill Auto" } });
    const got = reconcile(input([row], { ledger, items: first }));
    const dealer = got.items.find((x) => x.state !== "superseded")!;
    expect(dealer).toMatchObject({ via: "recovered", state: "queued", url: row.url });
    expect(got.items.find((x) => x.url === blocked)).toMatchObject({ state: "superseded", by: dealer.id });
    // Folded the other way round, the check still goes to the listing that opens, at that listing's price.
    expect(openable({ ...old, merged: [{ ...row, price: 12_300, merged: [] }], alsoOn: [{ source: "x", url: row.url, price: 12_300 }] }, NOW, ledger)).toMatchObject({ url: row.url, price: 12_300 });
  });
});

describe("which listing of one car is shown", () => {
  const raw = (id: number, url: string, o: object = {}) => ({ ...car(id, { url, vin: V(1), tier: null }), prices: [], track: null, car: { ...car(id).car, vin: V(1), dealer: "Hill Auto", url, price: 12_000, state: "NJ", ...o } }) as never;
  const S = { id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: null, minYear: 2013, maxYear: 2017, maxPrice: 14_500, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540", active: true, lastDealerRun: null, lastCollectorRun: null, market: null } as never;
  it("the one that opens, before one with a photo that was refused", () => {
    const blocked = "https://www.cargurus.com/details/1";
    const rows = [raw(1, blocked, { photo: "https://x.example.com/p.jpg" }), raw(2, "https://hillauto.example.com/c1")];
    for (const list of [rows, [...rows].reverse()]) {
      const got = reviewFound(list, S, { vins: {}, sightings: [], now: NOW, listed: new Map([refused(blocked)]) });
      expect(got.map((r) => r.url)).toEqual(["https://hillauto.example.com/c1"]);
      expect(got[0].alsoOn.map((a) => a.url)).toEqual([blocked]);
    }
  });
});

describe("a check counts only for the evidence it was made on", () => {
  const plan = (r: Reviewed, deep: DeepShown[], o: object = {}) => deepTurns({ board: [r], run: [], done: new Map(deep.map((d) => [d.key, d.price])), answers: deep, paid: true, now: NOW, ...o });
  const day = "2026-12-25T12:00:00Z";
  it("a potential Great deal is checked at once without the paid price check, which runs when the rest is known", () => {
    expect(plan(car(1), [])).toMatchObject([{ why: "great", free: true, extra: false }]);
    const [t] = plan(car(1), []);
    const first = deepOk(car(1), at, { rev: t.rev, priced: false, priceTried: false, done: { ...ALL_DONE, priced: false } });
    // Nothing new: not again. Its history came: the full check, the same day.
    expect(plan(car(1), [first])).toEqual([]);
    expect(plan(ready(1), [first])).toMatchObject([{ why: "ready", free: false }]);
  });
  it("a complete check made before the history was known doesn't make it a pick; one made after does", () => {
    const old = deepOk(ready(1), day, { rev: plan(car(1), [])[0].rev });
    expect(decide(ready(1), { now: NOW, deep: old })).toMatchObject({ outcome: "checking", code: "deep-outdated" });
    expect(plan(ready(1), [old])).toMatchObject([{ why: "ready", free: false }]);
    const now = deepOk(ready(1), at, { rev: plan(ready(1), [])[0].rev });
    expect(decide(ready(1), { now: NOW, deep: now }).outcome).toBe("best");
    expect(plan(ready(1), [now])).toEqual([]);
  });
  it("a question it left open doesn't hold the car after the answer arrives", () => {
    const old = deepOk(ready(1), day, { rev: plan(car(1), [])[0].rev, open: ["The dealer fee isn't stated"] });
    expect(plan(ready(1), [old])).toMatchObject([{ why: "ready", free: false }]);
    // Still the same evidence: the question stands, and nothing is spent on asking again.
    expect(plan(ready(1), [{ ...old, rev: plan(ready(1), [])[0].rev }])).toEqual([]);
  });
  it("a car checked long ago waits behind the ones never checked, however cheap it is", () => {
    const board = [car(1, { tier: "good", below: 2_000 }), car(2, { tier: "good", below: 100 })];
    const order = (before: string[]) => deepTurns({ board, run: [], done: new Map(), answers: [], paid: true, now: NOW, before: new Set(before) }).map((t) => t.r.id);
    expect(order([])).toEqual([1, 2]);
    expect(order([listingKey(board[0].url)])).toEqual([2, 1]);
  });
});

describe("it can't lose or double an offer", () => {
  it("the same evidence twice changes nothing; a new price is a new revision, linked", () => {
    const a = reconcile(input([car(1)]));
    const later = new Date(NOW.getTime() + 60_000);
    const b = reconcile(input([car(1)], { items: a.items, now: later }));
    expect(b.items).toEqual(a.items);
    const c = reconcile(input([car(1, { price: 11_500 })], { items: b.items, now: later }));
    expect(c.items.map((x) => x.state).sort()).toEqual(["queued", "superseded"]);
    expect(c.items.find((x) => x.state === "superseded")!.by).toBe(c.items.find((x) => x.state === "queued")!.id);
  });
  it("a pick he was told about isn't news again when its page is refused once; at a lower price it is", () => {
    const deep = [deepOk(ready(1), at)];
    const told = reconcile(input([ready(1)], { deep })).items.map((x) => ({ ...x, told: true as const }));
    const refusedNow = reconcile(input([ready(1)], { deep, items: told, ledger: new Map([refused(ready(1).url)]) })).items.find((x) => x.state === "done")!;
    expect(refusedNow.rev).not.toBe(told[0].rev);
    expect(refusedNow.told).toBe(true);
    const lower = ready(1, { price: 11_800 });
    expect(reconcile(input([lower], { deep: [deepOk(lower, at)], items: told })).items.find((x) => x.state === "done")!.told).toBeUndefined();
  });
  it("an address reused for another car: the old car's check, or its price, doesn't stand in the new one's way", () => {
    const sold = deepOk(car(9, { url: car(1).url, price: 9_000 }), at);
    expect(input([car(1)], { deep: [sold] }).turns.map((t) => t.r.url)).toEqual([car(1).url]);
    expect(one(input([car(1)], { deep: [sold] })).state).toBe("queued");
  });
  it("two cars listed at one address don't take turns for ever: the second is said as waiting", () => {
    const [a, b] = [car(1), car(2, { url: car(1).url })];
    const i = input([a, b], { deep: [deepOk(a, at)] });
    expect(i.turns).toEqual([]);
    const got = reconcile(i);
    expect(got.missing).toEqual([]);
    expect(got.items.some((x) => x.state === "blocked" && /same address/.test(x.why))).toBe(true);
  });
  it("an offer that was blocked for days and can be checked now isn't overdue at once", () => {
    const [x] = reconcile(input([car(1)])).items;
    const long = "2026-12-20T12:00:00.000Z";
    expect(one(input([car(1)], { items: [{ ...x, state: "blocked", at: long }] })).at).toBe(NOW.toISOString());
    expect(one(input([car(1)], { items: [{ ...x, state: "queued", at: long }] })).at).toBe(long);
  });
  it("how long it took to start and finish is measured from the first time in line, though its evidence changed since", () => {
    const min = (n: number) => new Date(NOW.getTime() + n * 60_000);
    const [x] = reconcile(input([car(1)])).items;
    // As the PC marks it: started after 2 minutes, answered after 5; then its history came, and it was in line anew.
    const checked: WorkItem = { ...x, state: "queued", runs: 1, started: min(2).toISOString(), finished: min(5).toISOString(), ended: min(5).toISOString() };
    const done = reconcile(input([car(1)], { deep: [deepOk(car(1), min(5).toISOString())], items: [checked], now: min(6) })).items;
    const next = cleanWork(JSON.parse(JSON.stringify(reconcile(input([ready(1)], { deep: [deepOk(car(1), min(5).toISOString())], items: done, now: min(60) })).items)));
    expect(next.filter((w) => w.state !== "superseded")).toHaveLength(1);
    expect(workCounts(next, 1, 0, min(60)).new).toMatchObject({ toStart: { median: 2, worst: 2 }, toFinish: { median: 5, worst: 5 } });
  });
  it("evidence that keeps changing doesn't start its wait again", () => {
    const old = reconcile(input([car(1)])).items.map((x) => ({ ...x, at: "2026-12-20T12:00:00.000Z" }));
    const next = reconcile(input([car(1, { price: 11_900 })], { items: old })).items.find((x) => x.state === "queued")!;
    expect(next.at).toBe("2026-12-20T12:00:00.000Z");
  });
  it("evidence that changes and changes back is one item again, and nothing is unaccounted for", () => {
    let items: WorkItem[] = [];
    for (const price of [12_000, 11_900, 12_000, 11_900, 12_000]) {
      items = reconcile(input([car(1, { price })], { items })).items;
      expect(new Set(items.map((x) => x.id)).size).toBe(items.length);
      // As the PC keeps them: by id, the last one winning.
      items = cleanWorkLike(items);
      expect(unaccounted({ ...input([car(1, { price })]), items })).toEqual([]);
    }
    expect(items.map((x) => x.state).sort()).toEqual(["queued", "superseded"]);
  });
  it("a check whose PC died goes back in line: at the next start, or when its lease runs out", () => {
    const [x] = reconcile(input([car(1)])).items;
    const running: WorkItem = { ...x, state: "running", started: NOW.toISOString(), runs: 1, lease: new Date(NOW.getTime() + LEASE_MS).toISOString() };
    const go = (o: Partial<WorkInput>) => one(input([car(1)], { items: [running], ...o }));
    expect(go({}).state).toBe("running");
    expect(go({ starting: true }).state).toBe("queued");
    expect(go({ now: new Date(NOW.getTime() + LEASE_MS + 1) })).toMatchObject({ state: "queued", runs: 1 });
  });
  it("an offer nothing explains is counted, not hidden: the plan forgot it, or the PC's file lost it", () => {
    const forgot = input([car(1)], { turns: [] });
    const got = reconcile(forgot);
    expect(got.missing).toHaveLength(1);
    expect(unaccounted({ ...forgot, items: got.items })).toHaveLength(1);
    const fine = input([car(1), car(2)]);
    const kept = reconcile(fine).items;
    expect(unaccounted({ ...fine, items: kept })).toEqual([]);
    expect(unaccounted({ ...fine, items: kept.slice(1) })).toHaveLength(1);
    expect(unaccounted({ ...input([car(1, { price: 11_000 }), car(2)]), items: kept })).toHaveLength(1); // the price moved since
  });
  it("a listing that leaves the searches is said as unavailable, and waiting too long is overdue", () => {
    const kept = reconcile(input([car(1)])).items;
    expect(reconcile(input([], { items: kept })).items[0]).toMatchObject({ state: "done", outcome: "unavailable" });
    const c = workCounts(kept, 1, 0, new Date(NOW.getTime() + 25 * 3_600_000));
    expect(c).toMatchObject({ overdue: 1, oldestHours: 25, unaccounted: 0 });
    expect(cleanCounts(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });
  it("what the PC sends back is kept whole, and junk isn't", () => {
    const kept = reconcile(input([car(1), ready(2)], { deep: [deepOk(ready(2), at)] })).items.map((x) => ({ ...x, vin: "4T1BD1FK2EU110362" }));
    expect(cleanWork(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(cleanWork([{ ...kept[0], url: "javascript:alert(1)" }, { ...kept[0], id: "x" }, null, 5, kept[1], kept[1]])).toEqual([kept[1]]);
  });
  it("every mix of evidence has an explanation", { timeout: 60_000 }, () => {
    const vary: Over[] = [
      {}, { tier: "good" }, { tier: null, typical: null }, { flags: [] }, { flags: [], vinStatus: "no-answer" }, { vin: null, flags: [], car: { vin: null } }, { car: { miles: null } }, { car: { feesIncluded: null } }, { unread: true },
      { lastSeen: "2026-12-24T12:00:00Z" }, { car: { history: { unread: true, provider: "AutoCheck", channel: "history-section" } } }, { car: { history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: "2026-09-01", channel: "history-section" } } },
      { car: { priceTerms: { charges: [], condition: "the dealer's financing" } } }, { alsoOn: [{ source: "x", url: "https://x.example.com/a", price: 13_900 }] }, { listing: null },
    ];
    const deeps = (r: Reviewed): DeepShown[][] => [[], [deepOk(r, at)], [deepOk(r, "2026-12-24T12:00:00Z", { done: { ...ALL_DONE, pageRead: false } })], [deepOk(r, at, { done: { ...ALL_DONE, photos: false } })], [deepOk(r, at, { open: ["x"] })], [deepOk(r, at, { report: { call: "buy-if" } })], [deepOk(r, at, { miles: 50_000 })], [deepOk(r, "2026-12-10T12:00:00Z")], [deepOk(r, at, { priced: false, priceTried: true, done: { ...ALL_DONE, priced: false } })]];
    let n = 0;
    for (const base of [car, ready]) for (const o of vary) for (const paid of [true, false]) for (const wall of [false, true]) {
      const r = base(1, o);
      for (const deep of deeps(r)) {
        const i = input([r], { deep, paid, ...(wall ? { ledger: new Map([refused(r.url)]) } : {}) });
        const { items, missing } = reconcile(i);
        expect(missing, JSON.stringify([o, paid, wall, deep[0]?.done, deep[0]?.at, decide(r, { now: NOW, deep: deep[0] }).code])).toEqual([]);
        expect(items.filter((x) => x.state !== "superseded").length).toBeLessThanOrEqual(1);
        expect(items.every((x) => x.why && x.next)).toBe(true);
        n++;
      }
    }
    expect(n).toBeGreaterThan(1_000);
  });
});

/** One window's books, by offer (a new revision of it is the same job): opening + new + reopened = completed + cancelled + closing. */
const books = (before: WorkItem[], after: WorkItem[]) => {
  const job = (x: WorkItem) => `${x.search}|${x.key}`;
  const live = (xs: WorkItem[]) => new Map(xs.filter((x) => x.state !== "superseded").map((x) => [job(x), x]));
  const waits = (x?: WorkItem) => !!x && x.state !== "done";
  const [was, is] = [live(before), live(after)];
  const n = (xs: Map<string, WorkItem>, f: (x: WorkItem, k: string) => boolean) => [...xs].filter(([k, x]) => f(x, k)).length;
  const gone = (k: string) => is.get(k)?.outcome === "unavailable" || (!is.has(k) && after.some((x) => x.state === "superseded" && job(x) === k && !!x.by && !x.by.startsWith(`${k}|`)));
  return {
    opening: n(was, waits), fresh: n(is, (x, k) => !was.has(k) && waits(x)), reopened: n(is, (x, k) => was.get(k)?.state === "done" && waits(x)),
    completed: n(was, (x, k) => waits(x) && is.get(k)?.state === "done" && !gone(k)), cancelled: n(was, (x, k) => waits(x) && gone(k)), closing: n(is, waits),
  };
};
const balanced = (b: ReturnType<typeof books>) => expect(b.opening + b.fresh + b.reopened, JSON.stringify(b)).toBe(b.completed + b.cancelled + b.closing);

describe("the queue's books, over several runs", () => {
  const H = 3_600_000;
  const on = (h: number) => new Date(NOW.getTime() + h * H);
  /** A free check's answer: its page was read, its price check waits. */
  const freeCheck = (r: Reviewed, when: Date, rev?: string) => deepOk(r, when, { rev, priced: false, priceTried: false, done: { ...ALL_DONE, priced: false } });
  /** One run: up to 8 checks, the plan asked again after each, and the list the PC keeps after it. */
  const run = (board: Reviewed[], s: { items: WorkItem[]; deep: DeepShown[] }, now: Date, most = 8) => {
    const checked: number[] = [];
    let deep = s.deep;
    for (let k = 0; k < most; k++) {
      const [t] = input(board, { deep, now }).turns;
      if (!t) break;
      checked.push(t.r.id);
      deep = [freeCheck(t.r, new Date(now.getTime() + k * 1000), t.rev), ...deep];
    }
    const i = input(board, { deep, items: s.items, now });
    const { items, missing } = reconcile(i);
    expect(missing).toEqual([]);
    expect(unaccounted({ ...i, items })).toEqual([]);
    return { items: cleanWork(JSON.parse(JSON.stringify(items))), deep, checked };
  };

  it("the 9th offer keeps its place when a run checks 8, through two runs the PC slept, and is checked in the next", () => {
    const board = Array.from({ length: 9 }, (_, k) => car(k + 1, { below: 2_000 - k }));
    const first = run(board, { items: [], deep: [] }, NOW);
    expect(first.checked).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const ninth = first.items.find((x) => x.key === listingKey(board[8].url))!;
    expect(ninth).toMatchObject({ state: "queued", at: NOW.toISOString() });
    const next = run(board, first, on(18));
    expect(next.checked).toEqual([9]);
    expect(next.items.find((x) => x.key === ninth.key)).toMatchObject({ id: ninth.id, state: "blocked", first: NOW.toISOString() });
    expect(books(first.items, next.items)).toEqual({ opening: 9, fresh: 0, reopened: 0, completed: 0, cancelled: 0, closing: 9 });
  });

  it("the 151st car is checked in its turn though NHTSA was never asked about its VIN, and is asked about first once that's all it lacks", () => {
    const vin = (id: number) => `TSTVN000000000${String(id).padStart(3, "0")}`;
    const good = (id: number): Over => ({ vin: vin(id), car: { vin: vin(id) }, tier: "good", below: 2_000 - id, flags: [], vinStatus: "no-answer" });
    const board = Array.from({ length: 151 }, (_, k) => car(k + 1, good(k + 1)));
    const order = input(board).turns.map((t) => t.r.id);
    expect(order).toHaveLength(151);
    expect(order[150]).toBe(151);
    expect(almostReady([...board.slice(0, 150), ready(151, good(151))], NOW).map((r) => r.id)).toEqual([151]);
  });

  it("opening + new + reopened = completed + cancelled + closing, whatever happens to each", () => {
    const deep = [deepOk(ready(5), at)];
    const a = reconcile(input([ready(1), ready(2), car(3), car(4), ready(5), car(6)], { deep })).items;
    // 1 is checked and picked, 2 checked and skipped, 3 sold, 4 found on another listing that opens, 5's check no longer counts (its miles changed), 6 still waits, 7 is new.
    const moved = car(8, { vin: V(4), alsoOn: [{ source: "x", url: car(4).url, price: 12_000 }], merged: [car(4)], car: { vin: V(4) } });
    const board = [ready(1), ready(2), moved, ready(5, { car: { miles: 60_000 } }), car(6), car(7)];
    const i = input(board, { deep: [deepOk(ready(1), at), deepOk(ready(2), at, { decision: "skip" }), ...deep], items: a, now: on(6) });
    const b = reconcile(i).items;
    expect(unaccounted({ ...i, items: b })).toEqual([]);
    const got = books(a, b);
    expect(got).toEqual({ opening: 5, fresh: 2, reopened: 1, completed: 2, cancelled: 2, closing: 4 });
    balanced(got);
  });

  it("an answer that comes after its lease ran out, from the run that died, or the same one twice, counts once", () => {
    const [x] = reconcile(input([ready(1)])).items;
    const dead: WorkItem = { ...x, state: "running", started: NOW.toISOString(), runs: 1, lease: new Date(NOW.getTime() + LEASE_MS).toISOString() };
    const back = reconcile(input([ready(1)], { items: [dead], now: on(1) })).items;
    expect(back).toMatchObject([{ id: x.id, state: "queued", runs: 1 }]);
    const good = deepOk(ready(1), on(1));
    const done = reconcile(input([ready(1)], { items: back, deep: [good], now: on(2) })).items;
    expect(done).toMatchObject([{ id: x.id, state: "done", outcome: "best" }]);
    const late = freeCheck(ready(1), new Date(NOW.getTime() + 60_000), x.rev);
    for (const deep of [[late, good], [good, late], [good, good]]) {
      const i = input([ready(1)], { items: done, deep, now: on(2) });
      expect(i.turns).toEqual([]);
      expect(reconcile(i).items).toEqual(done);
    }
    balanced(books(back, done));
  });

  it("an offer decided long ago and still listed stays on the list, and one no longer listed leaves it after a week", () => {
    const taxi = (now: Date) => car(1, { lastSeen: now.toISOString(), car: { history: { accidents: 4, provider: "AutoCheck", asOf: "2026-10-24", channel: "history-section", use: ["taxi"] } } });
    const [x] = reconcile(input([taxi(NOW)])).items;
    const now = on(8 * 24);
    expect(one(input([taxi(now)], { items: [{ ...x, runs: 1 }], now }))).toMatchObject({ id: x.id, state: "done", runs: 1, first: x.first });
    const left = reconcile(input([], { items: [x], now: on(1) })).items;
    expect(left).toMatchObject([{ outcome: "unavailable" }]);
    expect(reconcile(input([], { items: left, now })).items).toEqual([]);
  });
});

describe("a fee in the total isn't in the asking price", () => {
  it.each(["Out-the-door price includes all dealer fees", "Out-the-door price includes the $895 dealer documentation fee.", "$895 doc fee included in the total price."])("%s", (line) => {
    expect(feesIncluded(line)).toBe(false);
    expect(readFee(line).kind).toBe("conflict");
  });
  it("said in the sentence after it", () => {
    const two = "Advertised at $14,200. Drive-away price $15,095. That price includes the $895 doc fee.";
    expect(readFee(two).kind).toBe("conflict");
    expect(feesIncluded("Drive-away price $15,095. That price includes dealer fees.")).toBe(false);
    expect(feesIncluded("Advertised at $14,200. That price includes dealer fees.")).toBe(true);
  });
  it("control: in the advertised price it is", () => {
    expect(feesIncluded("Price includes dealer fees")).toBe(true);
    expect(readFee("The advertised price includes the $895 dealer documentation fee.").kind).toBe("included");
  });
});
