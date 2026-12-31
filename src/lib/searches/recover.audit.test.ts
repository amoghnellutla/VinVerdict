/**
 * Recover withdrawn alerts (Phase 4, 2026-12-31), with made-up cars. An alert was taken back for an unusually low price with no
 * title on record, and nothing looked at the car again: on Dec 25, 2026 50 active cars were held that way and none had a
 * place in line. The acceptance tests of that brief: research goes on by itself, a seller's word alone never promotes a car,
 * a dated record does, one decision and at most one note whatever is repeated, another seller's ad takes nothing from it,
 * and bad news that comes later stays. Pure.
 */
import { describe, expect, it } from "vitest";
import { alertState, recordFor } from "@/lib/push/alert-state";
import { toInbox } from "@/lib/push/policy";
import { boardGroups, decideAll } from "./best";
import { deepLookup, listingKeys } from "./deep-lookup";
import { deepTurns, TITLE_ASKS_A_DAY } from "./deep-plan";
import type { DeepShown } from "./deep-result";
import { deepOk, withReport } from "./fixtures/deep-ok";
import { listedKey, type ListedEntry } from "./listed";
import { placeOf } from "./place";
import { cleanRun } from "./collector-run";
import { cleanDeep } from "./deep-result";
import { cleanRecoverRows, recoverRows, type RecoverRow } from "./recover";
import { decide } from "./eligibility";
import { BRANDED_COPY_FLAG, PAGE_WORDS_FLAG, TITLE_RISK_FLAG, titleDoubt, titleRecorded, VIN_MATCH_TEXT, type Reviewed } from "./review";
import { LEFT_TEXT, listingKey, withdrawn } from "./run-view";
import { cleanWork, reconcile, unaccounted, type WorkInput, type WorkItem } from "./work";

const T0 = new Date("2026-12-26T18:00:00Z");
const hours = (h: number) => new Date(T0.getTime() + h * 3_600_000);
const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
type Over = Partial<Omit<Reviewed, "car">> & { car?: object };
const car = (id: number, o: Over = {}): Reviewed =>
  ({
    id, searchId: 1, url: `https://d${id}.example.com/car`, vin: V(id), price: 9_300, cost: 9_300, below: 900, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "great",
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 10_200, budget: 14_500, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: T0.toISOString(), firstSeen: T0.toISOString(), checkedAt: T0.toISOString(), track: null,
    ...o,
    car: { vin: V(id), year: 2015, make: "Honda", model: "Accord", miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", ...(o.car ?? {}) },
  }) as unknown as Reviewed;
/** The Miami Accord's shape: 21% under a typical price, a VIN, nothing on record. */
const low = (id: number, o: Over = {}) =>
  car(id, { titleRisk: true, tier: null, typical: 12_100, below: 2_800, ...o, flags: [{ level: "good", text: VIN_MATCH_TEXT }, { level: "check", text: `${TITLE_RISK_FLAG}: about 23% ($2,800) under a typical price` }, ...(o.flags ?? [])] } as Over);
/** The same car once a dated report shows its title: its own typical price, no title question. */
const settled = (id: number, o: Over = {}) => withReport(car(id, { track: { status: null, quote: null, note: "", at: "2026-12-20T12:00:00Z", history: "clean" } as never, ...o }));

const input = (board: Reviewed[], o: Partial<WorkInput> & { deep?: DeepShown[] } = {}): WorkInput => {
  const { deep = [], ...rest } = o;
  const now = o.now ?? T0;
  const fresh = board.map((r) => ({ ...r, lastSeen: now.toISOString(), checkedAt: now.toISOString() }));
  const turns = deepTurns({ board: fresh, run: [], done: new Map(deep.map((d) => [d.key, d.price])), answers: deep, tried: o.tried, paid: o.paid ?? true, ledger: o.ledger, walled: o.walled, now });
  return { board: fresh, deepOf: deepLookup(deep), answers: deep, turns, reads: [], paid: true, items: [], now, ...rest };
};
/** One run: the list the PC kept goes out as JSON and comes back, as over the wire. */
const run = (i: WorkInput): WorkItem[] => {
  const { items, missing } = reconcile({ ...i, items: cleanWork(JSON.parse(JSON.stringify(i.items))) });
  expect(missing).toEqual([]);
  expect(unaccounted({ ...i, items })).toEqual([]);
  return items;
};
/** The same after his phone was told of them: what a taken-back alert starts from. */
const alerted = (board: Reviewed[], o: Parameters<typeof input>[1] = {}) => run(input(board, { ...o, items: run(input(board, o)).map((x) => ({ ...x, told: true as const })) }));
const live = (items: WorkItem[], id = 1) => items.filter((x) => x.state !== "superseded" && x.key === listingKey(car(id).url));
const stateOn = (r: Reviewed, items: WorkItem[], deep: DeepShown[], now: Date) => {
  const board = [{ ...r, lastSeen: now.toISOString(), checkedAt: now.toISOString() }];
  const x = decideAll([{ search: { id: 1, name: "s" }, reviewed: board }], deepLookup(deep), { now })[0];
  const why = withdrawn([r.url], board).get(r.url) ?? (x.decision.outcome === "best" ? null : x.decision.reason);
  return alertState({ why, x, section: placeOf({ r: x.r, decision: x.decision, deep: deepLookup(deep)(x.r) }, now).section, row: recordFor(cleanRecoverRows(JSON.parse(JSON.stringify(recoverRows(items)))), listingKeys(r)), was: 9_300, made: hours(-1).toISOString(), now });
};

describe("1. held for a low price and an unknown title: the research goes on", () => {
  it("both withdrawn Accords get their own place in line, and their own record", () => {
    const items = alerted([low(1), low(2, { price: 9_215 })]);
    for (const id of [1, 2]) {
      expect(live(items, id)).toHaveLength(1);
      expect(live(items, id)[0]).toMatchObject({ state: "queued", recover: { since: T0.toISOString(), code: "title-risk" } });
      expect(live(items, id)[0].recover!.lacks[0]).toBe("a record of its title");
    }
  });

  it("a line full of better-priced cars can't keep them out", () => {
    const board = [...Array.from({ length: 30 }, (_, k) => car(k + 10, { tier: "good" })), ...Array.from({ length: 9 }, (_, k) => low(k + 50))];
    const turns = deepTurns({ board, run: [], done: new Map(), answers: [], paid: true, now: T0 });
    expect(turns.slice(0, TITLE_ASKS_A_DAY).every((t) => t.why === "title" && t.free)).toBe(true);
    expect(turns.filter((t) => t.why === "title")).toHaveLength(9);
  });

  it("the seller's \"clean title\", or a deep check that found no record, promotes nothing", () => {
    const said = low(1, { car: { adText: "Clean title, one owner" } });
    const deep = [deepOk(said, T0, { priced: false, fit: { ...deepOk(said, T0).fit, title: { status: "unknown", from: null } } })];
    const d = decideAll([{ search: { id: 1, name: "s" }, reviewed: [said] }], deepLookup(deep), { now: T0 })[0].decision;
    expect(d).toMatchObject({ outcome: "review", code: "title-risk" });
    expect(stateOn(said, alerted([said], { deep }), deep, T0)).toMatchObject({ tone: "warn" });
  });

  it("something said against the title isn't an open question: no place in this line", () => {
    for (const f of [BRANDED_COPY_FLAG, PAGE_WORDS_FLAG]) expect(deepTurns({ board: [low(1, { flags: [{ level: "check", text: f }] } as Over)], run: [], done: new Map(), answers: [], paid: true, now: T0 })).toEqual([]);
  });

  it("it's on the held page: until now it was on no page", () => {
    const g = boardGroups([{ search: { id: 1, name: "s" }, reviewed: [low(1), car(2)] }], undefined, { now: T0 });
    expect(g.titles.map((x) => x.r.id)).toEqual([1]);
    expect([...g.review, ...g.checking].some((x) => x.r.id === 1)).toBe(false);
  });
});

describe("the words say what's known", () => {
  it("a price never says rebuilt, salvage or branded", () => {
    for (const t of [LEFT_TEXT["title-risk"], TITLE_RISK_FLAG, titleDoubt(low(1))!]) expect(t).not.toMatch(/rebuilt|salvage|branded/i);
  });
  it("a first alert is never called recovered: what was held and settled before it was sent isn't its story", () => {
    const row = { key: listingKey(settled(1).url), url: settled(1).url, vin: V(1), price: 9_300, since: hours(0).toISOString(), code: "history-missing", lacks: ["a record of its title"], back: hours(6.1).toISOString(), state: "done" as const, why: "", tries: 1 };
    const x = { r: settled(1), decision: decide(settled(1), { now: hours(7) }) };
    const at = (made: number, since: number) => alertState({ why: null, x, section: "best", row: { ...row, since: hours(since).toISOString() }, was: 9_300, made: hours(made).toISOString(), now: hours(7) });
    // Checked at 0 h, priced and told of at 6 h, on the work list at 6.1 h: the ordinary order of a first pick.
    expect(at(6, 0)).toBeNull();
    // Told of at 1 h, held at 2 h, back at 6.1 h: that one was.
    expect(at(1, 2)).toMatchObject({ filter: "recovered" });
  });
  it("a dated clean title is said, never called missing, and a low price stays a question", () => {
    const h = { source: "autotrader.com", provider: "Carfax", asOf: "2026-12-14", accidents: 0, title: "clean", channel: "history-section" };
    const d = decide(low(1, { car: { history: h } }), { now: T0 });
    expect(d.code).toBe("title-risk");
    expect(d.reason).toMatch(/^Price is unusually low\. .*Carfax.*still isn't explained$/);
    expect([d.reason, ...d.concerns].join(" ")).not.toMatch(/on record yet/);
  });
  it("the ones still held come before the ones that came back, and an empty list is an answer too", () => {
    const item = (n: number, back: boolean) => ({ id: `${n}`, search: 1, key: `k${n}`, rev: "r", url: `https://d${n}.example.com/car`, vin: null, name: "A car", price: 9_000, grade: "great", via: "new", state: back ? "done" : "queued", why: "w".repeat(300), next: "", at: T0.toISOString(), changed: hours(n).toISOString(), recover: { since: T0.toISOString(), code: "title-risk", lacks: [], ...(back ? { back: hours(1).toISOString() } : {}) } }) as unknown as WorkItem;
    const rows = recoverRows([...Array.from({ length: 25 }, (_, n) => item(n, true)), ...Array.from({ length: 25 }, (_, n) => item(n + 30, false))]);
    expect(rows.slice(0, 25).every((r) => !r.back)).toBe(true);
    const report = { at: T0.toISOString(), pages: [{ where: "Craigslist", read: 1, fit: 0, new: 0 }], fits: [], deals: 0 };
    expect(cleanRun(report, T0, rows)!.recover!.filter((r) => !r.back)).toHaveLength(25);
    expect(cleanRun(report, T0, [])!.recover).toEqual([]);
    expect(cleanRun(report, T0)!.recover).toBeUndefined();
  });
  it("a check is promised only when one is in line", () => {
    const items = alerted([low(1)]);
    expect(stateOn(low(1), items, [], T0)).toMatchObject({ tag: "Checking title", filter: "rechecking", next: expect.stringMatching(/In line/) });
    // Checked, nothing found, nothing left to look up.
    const deep = [deepOk(low(1), T0, { priced: false })];
    const after = run(input([low(1)], { deep, items, now: hours(6) }));
    expect(live(after)[0].state).toBe("blocked");
    expect(stateOn(low(1), after, deep, hours(6))).toMatchObject({ tag: "Waiting for evidence", filter: null, next: null, ask: true, line: "Price is unusually low, and its title isn't on record yet." });
    // What's missing is said once, not again in the decision's words.
    const plain = car(3);
    const held = decide(plain, { now: T0 });
    const row = { key: listingKeys(plain)[0], url: plain.url, vin: null, price: plain.price, since: hours(1).toISOString(), code: held.code, lacks: [], state: "blocked" as const, why: held.reason, next: "", tries: 1 } as unknown as RecoverRow;
    const said = alertState({ why: held.reason, x: { r: plain, decision: held }, section: null, row, was: plain.price, made: T0.toISOString(), now: hours(2) })!;
    expect(said.tag).toBe("Waiting for evidence");
    expect(said.line.toLowerCase().split("accident history").length).toBeLessThanOrEqual(2);
    // No record from the PC at all.
    expect(stateOn(low(1), [], [], T0)).toMatchObject({ tag: "Title in question", filter: null, next: null });
  });
  it("a page that refused gives the time it can be tried again, and a time that has passed isn't shown", () => {
    const k = listedKey(low(1).url);
    const ledger = new Map([[k, { key: k, url: low(1).url, state: "unknown", at: T0.toISOString(), why: "a bot check", misses: 1 } as ListedEntry]]);
    const items = alerted([low(1)], { ledger, now: hours(1) });
    const retry = live(items)[0].recover!.retry!;
    expect(Date.parse(retry)).toBeGreaterThan(hours(1).getTime());
    expect(stateOn(low(1), items, [], hours(1))).toMatchObject({ tag: "Page not readable", filter: null, retry, next: null });
    expect(stateOn(low(1), items, [], new Date(Date.parse(retry) + 1))).toMatchObject({ filter: null, retry: null });
  });
});

describe("2. a dated record brings it back with no click", () => {
  const items = alerted([low(1)]);
  it("its full check runs, then it's back on the board and its story is kept", () => {
    const ready = settled(1);
    const inLine = deepTurns({ board: [ready], run: [], done: new Map([[listingKey(ready.url), 9_300]]), answers: [deepOk(low(1), T0, { priced: false, priceTried: false })], paid: true, now: hours(6) });
    expect(inLine[0]).toMatchObject({ why: "ready", free: false });
    const deep = [deepOk(ready, hours(6))];
    const after = run(input([ready], { deep, items, now: hours(6) }));
    expect(live(after)[0]).toMatchObject({ outcome: "best", recover: { since: T0.toISOString(), back: hours(6).toISOString() } });
    expect(stateOn(ready, after, deep, hours(6))).toMatchObject({ tag: "On Best so far", filter: "recovered", since: T0.toISOString(), back: hours(6).toISOString() });
  });
  it("a title alone isn't an accident history: still held, and said", () => {
    const only = car(1, { car: { cleanTitle: true } });
    const after = run(input([only], { deep: [deepOk(only, hours(6))], items, now: hours(6) }));
    expect(live(after)[0].recover!.back).toBeUndefined();
    expect(live(after)[0].recover!.lacks).toContain("an accident history");
  });
});

describe("3. repeated, restarted, sold by someone else", () => {
  const deep = [deepOk(settled(1), hours(6))];
  const held = alerted([low(1)]);
  it("the same news ten times is one decision with one date", () => {
    let items = held;
    for (let k = 0; k < 10; k++) items = run(input([settled(1)], { deep, items, now: hours(6 + k) }));
    expect(live(items)).toHaveLength(1);
    expect(live(items)[0].recover!.back).toBe(hours(6).toISOString());
  });
  it("a check cut off half way goes back in line and keeps its record", () => {
    const cut = held.map((x) => ({ ...x, state: "running" as const, runs: 1, started: T0.toISOString(), lease: hours(0.25).toISOString() }));
    const after = run(input([low(1)], { items: cut, starting: true, now: hours(6) }));
    expect(live(after)[0]).toMatchObject({ state: "queued", recover: { since: T0.toISOString() } });
  });
  it("its note is its own once, though the withdrawn one named the same car at the same price", () => {
    const n = { urgent: [{ title: "Great deal: 2015 Honda Accord, $9,300", lines: [], url: car(1).url }], digest: [] };
    const key = (back?: Parameters<typeof toInbox>[4]) => toInbox(n as never, T0, "America/New_York", "urgent", back)[0].car_key;
    const back = new Map([["d1.example.com/car", { at: hours(6).toISOString(), line: "It was held for want of a record of its title; that's settled now." }]]);
    expect(key(back)).not.toBe(key());
    expect(key(back)).toBe(key(back));
    expect(toInbox(n as never, T0, "America/New_York", "urgent", back)[0].lines[0]).toMatch(/held for want of a record of its title/);
  });
  it("another seller's ad of the same VIN has its own record and price", () => {
    const other = low(2, { vin: V(1), price: 9_900, car: { vin: V(1), dealer: "Other Lot" } });
    const items = alerted([{ ...low(1), car: { ...low(1).car, dealer: "First Lot" } } as Reviewed, other]);
    const rows = recoverRows(items);
    expect(recordFor(rows, listingKeys(other))!.price).toBe(9_900);
    expect(recordFor(rows, ["d9.example.com/car"])).toBeNull();
  });
});

describe("4. bad news that comes late stays", () => {
  const good = settled(1);
  const deep = [deepOk(good, hours(6))];
  const back = run(input([good], { deep, items: alerted([low(1)]), now: hours(6) }));
  const hurt = { ...good, stop: true, flags: [...good.flags, { level: "stop", text: "NICB VINCheck (your check): a total-loss or theft record for this VIN: skip it" }] } as Reviewed;
  it("it's off the board at once, its \"came back\" is gone, and a later empty look doesn't clear it", () => {
    const after = run(input([hurt], { deep, items: back, now: hours(12) }));
    expect(live(after)[0]).toMatchObject({ state: "done", outcome: "excluded" });
    expect(live(after)[0].recover!.back).toBeUndefined();
    expect(stateOn(hurt, after, deep, hours(12))).toMatchObject({ tag: "Ruled out", tone: "bad", filter: null });
    const later = run(input([hurt], { deep, items: after, now: hours(18) }));
    expect(live(later)[0]).toMatchObject({ outcome: "excluded" });
  });
});

describe("the record", () => {
  it("lasts weeks for an alert still in the inbox, and is cleaned on the way in", () => {
    const items = alerted([low(1)]);
    const gone = run(input([], { items, now: hours(1) }));
    expect(run(input([], { items: gone, now: hours(24 * 30) }))[0].recover).toBeTruthy();
    expect(run(input([], { items: gone, now: hours(24 * 60) }))).toEqual([]);
    expect(cleanRecoverRows([{ ...recoverRows(items)[0], url: "javascript:alert(1)" }, { ...recoverRows(items)[0], since: "x" }, null, 7])).toEqual([]);
  });
  it("a car nobody was told of or asked about has none", () => {
    expect(run(input([car(1)]))[0].recover).toBeUndefined();
  });
  it("a car only asked about, or checked with no alert yet, isn't shown as withdrawn or recovered", () => {
    expect(run(input([low(1)]))[0].recover).toBeUndefined();
    // Deep-checked first, held, then good: the first alert about it came after all that.
    const deep = [deepOk(settled(1), hours(6))];
    const items = run(input([settled(1)], { deep, items: alerted([low(1)]), now: hours(6) }));
    const x = decideAll([{ search: { id: 1, name: "s" }, reviewed: [settled(1)] }], deepLookup(deep), { now: hours(6) })[0];
    const about = (made: Date) => alertState({ why: null, x, section: "best", row: recordFor(recoverRows(items), listingKeys(settled(1))), was: 9_300, made: made.toISOString(), now: hours(8) });
    expect(about(hours(7))).toBeNull();
    expect(about(hours(-1))).toMatchObject({ filter: "recovered" });
  });
  it("not seen for a day and back is no recovery: one note at most, however often", () => {
    const deep = [deepOk(settled(1), hours(6))];
    let items: WorkItem[] = run(input([settled(1)], { deep, items: alerted([low(1)]), now: hours(6) })).map((x) => ({ ...x, recover: { ...x.recover!, said: true as const } }));
    for (const h of [30, 31, 60, 61]) {
      const now = hours(h);
      const seen = h % 2 ? now : hours(h - 26);
      const board = [{ ...settled(1), lastSeen: seen.toISOString(), checkedAt: seen.toISOString() }];
      items = reconcile({ ...input(board, { deep, items, now }), board }).items;
      expect(live(items)[0].recover).toMatchObject({ back: hours(6).toISOString(), said: true });
    }
    // A real doubt and back again is a new record; the note was sent, so it's never news again.
    const again = run(input([settled(1)], { deep, items: run(input([low(1)], { items, now: hours(62) })), now: hours(63) }));
    expect(live(again)[0].recover).toMatchObject({ since: hours(62).toISOString(), back: hours(63).toISOString(), said: true });
  });
  it("what was in line in an older run says nothing about now", () => {
    const rows = recoverRows(alerted([low(1)]));
    expect(rows[0].state).toBe("queued");
    expect(recordFor([], [rows[0].key], rows)).toMatchObject({ since: T0.toISOString(), state: "done" });
  });
});

describe("the day's places and the run report", () => {
  it("a title check that settles its car still used one of the day's three", () => {
    const board = [...Array.from({ length: 9 }, (_, k) => low(k + 10)), ...Array.from({ length: 4 }, (_, k) => car(k + 40, { tier: "good" }))];
    const order: string[] = [];
    const deep: DeepShown[] = [];
    let left = board;
    for (let k = 0; k < 7; k++) {
      const [t] = deepTurns({ board: left, run: [], done: new Map(deep.map((d) => [d.key, d.price])), answers: deep, paid: true, now: hours(k * 0.1) });
      order.push(t.why);
      deep.push({ ...deepOk(t.r, hours(k * 0.1), { priced: false }), ...(t.why === "title" ? { lane: "title" as const } : {}) });
      if (t.why === "title") left = left.filter((r) => r.id !== t.r.id);
    }
    expect(order.slice(0, 3)).toEqual(["title", "title", "title"]);
    expect(order.slice(3)).not.toContain("title");
    expect(cleanDeep(JSON.parse(JSON.stringify(deep[0])))!.lane).toBe("title");
  });
  it("two sellers' ads of one VIN ask about one title once", () => {
    const turns = deepTurns({ board: [low(1), low(2, { vin: V(1), car: { vin: V(1), dealer: "Other Lot" } }), low(3)], run: [], done: new Map(), answers: [], paid: true, now: T0 });
    expect(turns.map((t) => t.r.id).sort()).toEqual([1, 3]);
  });
  it("held cars' records never cost the report a deep check's answer, and stay small", () => {
    const answers = Array.from({ length: 40 }, (_, k) => ({ ...deepOk(car(k + 1), T0), reasons: Array.from({ length: 6 }, () => "x".repeat(380)) }));
    const report = { pages: [{ search: "A", where: "cars.com", read: 3, fit: 1 }], fits: [], deep: answers };
    const rows = Array.from({ length: 80 }, (_, k) => ({ ...recoverRows(alerted([low(1)]))[0], key: `m${k}.example.com/car`, url: `https://m${k}.example.com/${"p".repeat(600)}`, why: "w".repeat(240) }));
    const [without, withRows] = [cleanRun(report, T0)!, cleanRun(report, T0, rows)!];
    expect(withRows.deep!.length).toBe(without.deep!.length);
    expect(withRows.recover!.length).toBeGreaterThan(5);
    expect(JSON.stringify(withRows).length - JSON.stringify(without).length).toBeLessThan(12_100);
  });
  it("a doubt about its dealer isn't called a low price", () => {
    const lot = car(1, { titleRisk: true, tier: null, flags: [{ level: "check", text: "Every car this dealer lists here is priced well under typical (6 cars)" }] } as Over);
    expect(titleDoubt(lot)).not.toMatch(/price/i);
  });
  it("a dated clean report is counted as what would free the car; an old one, a badge or an accident isn't", () => {
    const h = (o: object) => titleRecorded({ history: { title: "clean", provider: "AutoCheck", channel: "history-section", accidents: 0, asOf: "2026-12-20", ...o } as never }, T0);
    expect(h({})).toBe(true);
    for (const o of [{ asOf: "2026-10-01" }, { asOf: undefined }, { channel: "badge" }, { accidents: 1 }, { accidents: undefined }, { provider: null }, { title: "branded" }, { totalLoss: true }]) expect(h(o)).toBe(false);
  });
});
