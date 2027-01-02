/**
 * "Have a look" for a patient buyer (2027-01-01): the acceptance table he approved, one block a row, with a fixed clock.
 * The cars go through the app's own store, review and decision, and every list that names them is asked: the board, its
 * filters, "Ask about your cars", and the words a car's own report and PDF use. Every car is made up.
 */
import { describe, expect, it } from "vitest";
import { answerCars, readCarsQuestion } from "@/lib/assistant/cars";
import { askedCars } from "@/lib/assistant/cars-from";
import type { Grouped } from "./best";
import { boardOf, CLEAN, decideOn, noHome, NOW, ready, reviewed, TITLED, urlOf, type DeepFor, type Spec } from "./fixtures/look-cars";
import { byCar, emptyBest, lookView, reportOf, statusWords, type LookInput } from "./look";
import { entriesOf, listOf, readPrefs, refreshed, START, type Part } from "./look-state";
import type { LookRow } from "./look-types";
import { placeOf } from "./place";
import { readAll } from "./read-all";
import { at, synthVin } from "./replay/harness";
import type { Reviewed } from "./review";
import { listingKey } from "./run-view";

const view = (d: Grouped[], o: Partial<LookInput> = {}) => lookView({ decided: d, now: NOW, where: noHome, ...o });
const show = (specs: Spec[], deep?: DeepFor) => view(boardOf(specs, deep));
const keys = (rows: LookRow[], f: (r: LookRow) => boolean) => rows.filter(f).map((r) => r.key);
const inPart = (d: Grouped[], part: Part) => entriesOf(listOf(view(d), "default"), [], part, NOW).filter((e) => e.row).map((e) => e.key);
const v = synthVin;
/** What every surface says about a car must come from one state. */
function agree(d: Grouped[]) {
  const board = view(d);
  const asked = askedCars(d, NOW, noHome);
  const rows = new Map(board.rows.map((r) => [r.key, r]));
  const listed = asked.filter((c) => rows.has(c.key) && c.section !== "waiting");
  expect(listed.map((c) => c.key)).toEqual(board.rows.filter((r) => r.section !== "waiting").map((r) => r.key));
  for (const c of listed) expect([c.key, c.section, c.group, c.first, c.high]).toEqual([c.key, rows.get(c.key)!.section, rows.get(c.key)!.group, rows.get(c.key)!.first, rows.get(c.key)!.high]);
  for (const [o] of byCar(d, NOW)) {
    const r = rows.get((o.x.r.vin ?? "").toUpperCase());
    // The report and its PDF say where a car is from the same place, by the same rule.
    if (r) expect(statusWords(o.p)).toMatch(r.group === "pending" ? /^No accidents reported, other checks pending: / : r.group === "unconfirmed" ? /^History unconfirmed: / : r.section === "look" ? /^Have a look/ : /^Waiting for a better price/);
  }
  expect(Object.values(board.counts).reduce((a, b) => a + b)).toBe(byCar(d, NOW).length);
  expect(new Set(board.rows.map((r) => r.key)).size).toBe(board.rows.length);
  return board;
}
const words = (r: LookRow) => r.words.map((w) => w.text);
const ACCORD: Spec = { n: 1, price: 4_699, fee: { amount: 699, source: "ad" }, miles: 269_000, year: 2014, make: "Honda", model: "Accord", trim: "Touring", typical: 5_600, history: TITLED };

describe("1. the car in the picture: 269,000 miles, its history unknown after a check", () => {
  it("$5,398 with its fee, unconfirmed, with the high-mileage ones, and no praise", () => {
    const d = boardOf([ACCORD]);
    const b = agree(d);
    expect(b.counts).toMatchObject({ look: 0, investigating: 1 });
    expect(b.rows[0]).toMatchObject({ total: "$5,398", totalNote: "before taxes and registration", group: "unconfirmed", check: "done", high: true, first: false, cleanHistory: false });
    expect(words(b.rows[0])[0]).toBe("History unconfirmed");
    expect(inPart(d, "worn")).toEqual([v(1)]);
    expect(emptyBest(b)).toBe("No verified bargains yet.");
  });
  it("a fee already in the price is counted once", () => {
    expect(show([{ ...ACCORD, fee: undefined }]).rows[0].total).toBe("$4,699");
  });
});

describe("2. 92,000 miles at $8,300 and 124,000 at $8,600, both with a record and a fair price", () => {
  const pair: Spec[] = [{ n: 2, price: 8_600, miles: 124_000 }, { n: 3, price: 8_300, miles: 92_000 }];
  it("fewer miles and less money comes first, whatever order they came in, and neither needs a bargain's badge", () => {
    for (const specs of [pair, [...pair].reverse()]) {
      const b = agree(boardOf(specs));
      expect(keys(b.rows, (r) => r.section === "look")).toEqual([v(3), v(2)]);
      expect(b.rows[0].why).toBe("32,000 fewer miles and $300 less than the next comparable option.");
      expect(words(b.rows[0])).toEqual(["No accidents reported", "Title documented", "Fair price"]);
    }
  });
  it("and when it costs a little more, the sentence says both halves", () => {
    expect(show([{ ...pair[1], price: 8_750 }, { ...pair[0], price: 8_300 }]).rows[0].why).toBe("32,000 fewer miles for $450 more than the next comparable option.");
  });
});

describe("3. 92,000 miles and overpriced, 124,000 and fair", () => {
  it("the fair one is on the list; the dear one stays in sight under the price watch", () => {
    const d = boardOf([{ n: 4, price: 11_500, miles: 92_000 }, { n: 5, price: 8_600, miles: 124_000 }]);
    const b = agree(d);
    expect(keys(b.rows, () => true)).toEqual([v(5), v(4)]);
    expect([b.rows[0].section, b.rows[1].section]).toEqual(["look", "waiting"]);
    expect(inPart(d, "waiting")).toEqual([v(4)]);
    expect(words(b.rows[1])[0]).toBe("Overpriced");
  });
});

describe("4. a no-accident record, and a fee or a title missing", () => {
  it("is in sight, with the one thing missing and what happens about it", () => {
    const d = boardOf([{ n: 6, price: 8_300, fee: null }, { n: 7, price: 8_400, history: { accidents: 0, provider: "Carfax", asOf: "2026-12-14", channel: "history-section" } }]);
    const b = agree(d);
    expect(b.groups).toMatchObject({ pending: 2, unconfirmed: 0 });
    const by = new Map(b.rows.map((r) => [r.key, r]));
    expect(words(by.get(v(6))!).slice(0, 2)).toEqual(["No accidents reported", "The dealer's fee isn't stated"]);
    expect(by.get(v(6))!.totalNote).toBe("plus a dealer fee nobody has stated");
    expect(words(by.get(v(7))!)[1]).toMatch(/^Title /);
    for (const r of b.rows) expect(r.answers.find((a) => a.q === "What happens next")!.a.length).toBeGreaterThan(10);
    expect(inPart(d, "pending").sort()).toEqual([v(6), v(7)].sort());
  });
});

describe("5. the seller's word, or a report with only a title", () => {
  it.each([
    ["a seller's \"no accidents\"", { history: null, car: { adText: "One owner, no accidents, clean title!", cleanTitle: true } }],
    ["a feed's zero", { history: null, car: { accident: "none" } }],
    ["a feed's zero in a history without a source", { history: { accidents: 0 } }],
    ["a report with only a clean title", { history: TITLED }],
  ])("%s never gives a verified label", (_, o) => {
    const b = agree(boardOf([{ n: 8, price: 8_300, ...o } as Spec]));
    expect(b.counts.look).toBe(0);
    expect(b.groups.pending).toBe(0);
    expect(b.records).toEqual([]);
    for (const r of b.rows) {
      expect(r.cleanHistory).toBe(false);
      expect(words(r)).not.toContain("No accidents reported");
    }
  });
});

it("5b. his own tick, with no report behind it, isn't one either", () => {
  const [r] = reviewed([{ n: 8, price: 8_300, history: null }]);
  const b = agree(decideOn([{ ...r, track: { status: null, quote: null, note: "", at: at("08:45"), history: "clean", historyAt: at("08:45") } } as Reviewed]));
  expect(b.rows[0]).toMatchObject({ group: "unconfirmed", cleanHistory: false });
  expect(words(b.rows[0]).slice(0, 2)).toEqual(["History unconfirmed", "Only your own check says no accidents"]);
  expect(b.records).toEqual([]);
});

describe("6. bad news, and records that aren't this car's", () => {
  const spec: Spec = { n: 9, price: 8_300 };
  it("one accident: excluded, on no list", () => {
    const b = agree(boardOf([{ ...spec, history: { ...CLEAN, accidents: 1 } }]));
    expect(b.counts.excluded).toBe(1);
    expect([b.rows.length, b.records.length]).toEqual([0, 0]);
  });
  it("a zero that belongs to another car on the page: held apart, in no group", () => {
    const d = boardOf([{ ...spec, history: { ...CLEAN, vin: v(99) } }]);
    const b = agree(d);
    expect(placeOf(d[0], NOW)).toMatchObject({ section: "investigating", group: null, apart: true });
    expect([b.rows.length, b.groups.apart]).toEqual([0, 1]);
  });
  it("a report past its date is unconfirmed, and says it's old", () => {
    const b = agree(boardOf([{ ...spec, history: { ...CLEAN, asOf: "2026-10-01" } }]));
    expect(b.rows[0]).toMatchObject({ group: "unconfirmed", cleanHistory: false });
    expect(words(b.rows[0])[1]).toBe("Its report is too old");
  });
  it("damage found later, and then a page that says nothing: it stays out", () => {
    const [r] = reviewed([{ ...spec, history: null }]);
    const d = decideOn([{ ...r, past: [{ provider: "Carfax", asOf: "2026-12-10", accidents: 1 }] } as Reviewed]);
    expect(placeOf(d[0], NOW).section).not.toBe("look");
    const b = agree(d);
    expect(b.rows.filter((x) => x.cleanHistory || x.group === "pending" || x.section === "look")).toEqual([]);
  });
});

describe("7. a car with its papers and 269,000 miles, alone", () => {
  it("is in sight with the high-mileage ones, and the list above says it has no lower-mileage match", () => {
    const d = boardOf([{ ...ACCORD, history: CLEAN }]);
    const b = agree(d);
    expect(b.rows[0]).toMatchObject({ section: "look", high: true, first: false });
    expect(inPart(d, "main")).toEqual([]);
    expect(inPart(d, "high")).toEqual([v(1)]);
  });
  it("and always comes after a car with fewer, even a less cheap one", () => {
    expect(keys(show([{ ...ACCORD, history: CLEAN }, { n: 10, price: 9_300, miles: 180_000 }]).rows, () => true)).toEqual([v(10), v(1)]);
  });
});

describe("8. nothing, doubles, a cheaper copy, an old filter", () => {
  it("no cars: says so, and makes none up", () => {
    const b = view([]);
    expect([b.rows, b.records, emptyBest(b)]).toEqual([[], [], "No verified bargains yet."]);
  });
  it("two sellers of one car are one car, and each keeps its own price, fee and address", () => {
    const d = boardOf([{ n: 11, price: 8_300 }, { n: 11, site: "other", source: "other", price: 8_250, fee: { amount: 400, source: "ad" } }]);
    const b = agree(d);
    expect(Object.values(b.counts).reduce((a, x) => a + x)).toBe(1);
    const all = [{ url: b.rows[0].url, money: b.rows[0].total }, ...b.rows[0].others.map((o) => ({ url: o.url, money: o.money }))];
    expect(all).toHaveLength(2);
    // Neither price is ever shown with the other's address.
    for (const o of all) expect(o.url === urlOf(11) ? ["$8,300"] : ["$8,250", "$8,650"]).toContain(o.money);
  });
  it("filters kept from an older version are dropped, and his sort keeps its meaning", () => {
    expect(readPrefs(JSON.stringify({ filters: ["titled"], sort: "price", open: null, all: false, waiting: false }))).toMatchObject({ filters: [], sort: "cost" });
    expect(readPrefs(JSON.stringify({ v: 2, filters: ["nonsense"], sort: "gone" }))).toEqual(START);
  });
});

describe("9. a history found, then bad news", () => {
  const spec: Spec = { n: 12, price: 8_300, history: TITLED };
  const report = (accidents: number) => ({ facts: { ...TITLED, accidents }, at: at("08:45"), label: "your attached Carfax", vin: v(12) });
  const attach = (r: Reviewed, ...xs: ReturnType<typeof report>[]): Reviewed => ({ ...r, track: { ...r.track, status: null, quote: null, note: "", at: at("08:45"), reports: xs } as never });
  it("the report he adds moves it by itself; the next lead takes its place; a later accident takes it off every list", () => {
    const rs = reviewed([spec, ...[13, 14, 15, 16, 17].map((n): Spec => ({ n, price: 8_300 + n * 20, miles: 95_000 + n * 1_000, history: null }))]);
    const on = (r: Reviewed) => decideOn([r, ...rs.slice(1)]);
    const before = on(rs[0]);
    expect(inPart(before, "first")).toEqual([12, 13, 14, 15, 16, 17].map(v));
    const found = on(attach(rs[0], report(0)));
    expect(placeOf(found[0], NOW)).toMatchObject({ section: "look", group: null });
    expect(inPart(found, "main")).toEqual([v(12)]);
    expect(inPart(found, "first")).toEqual([]);
    expect(inPart(found, "unconfirmed")).toEqual([13, 14, 15, 16, 17].map(v));
    // Alone it rules the car out; next to the older clean one the two disagree, and the car is held apart. Listed by neither.
    expect(placeOf(on(attach(rs[0], report(1)))[0], NOW).section).toBe("excluded");
    const bad = on(attach(rs[0], report(0), report(1)));
    expect(placeOf(bad[0], NOW)).toMatchObject({ section: "investigating", group: null, apart: true });
    expect(agree(bad).rows.some((r) => r.key === v(12))).toBe(false);
    expect(inPart(bad, "first")).toEqual([13, 14, 15, 16, 17].map(v));
    // The page he has open drops it at once, and says why.
    const open = refreshed(listOf(view(found), "default"), view(bad), START);
    expect(open.gone).toMatchObject([{ key: v(12), part: "main" }]);
    expect(open.gone[0].why).toMatch(/accident/i);
  });
  it("with its fee unknown, the same report only makes it pending", () => {
    const [r] = reviewed([{ ...spec, fee: null }]);
    expect(placeOf(decideOn([attach(r, report(0))])[0], NOW)).toMatchObject({ section: "investigating", group: "pending" });
  });
  it("a report on another car changes nothing", () => {
    const [r] = reviewed([spec]);
    expect(placeOf(decideOn([attach(r, { ...report(0), vin: v(98) })])[0], NOW).group).not.toBe("pending");
  });
});

describe("10. 880 cars investigated, and the best one on the last page of the database", () => {
  it("every row is read and ordered before any is cut, so it comes up first once it qualifies", async () => {
    const LAST = 881;
    const rs = reviewed(Array.from({ length: LAST }, (_, k): Spec => ({ n: 1_000 + k, price: k === LAST - 1 ? 7_900 : 8_900, miles: k === LAST - 1 ? 61_000 : 110_000 + k * 20, history: k === LAST - 1 ? TITLED : null })));
    // The database gives a page at a time, by id: the strongest one is the last row of the last page.
    const ids = rs.map((r, k) => ({ id: k + 1, r }));
    const db = await readAll<{ id: number; r: Reviewed }>(async (after) => ({ data: ids.filter((x) => x.id > (after ?? 0)).slice(0, 100), error: null }));
    expect(db.rows).toHaveLength(LAST);
    const best = v(1_000 + LAST - 1);
    const deep: DeepFor = (r) => (r.vin === best ? ready(r) : undefined);
    const before = view(decideOn(db.rows!.map((x) => x.r), deep));
    expect(before.counts.investigating).toBe(LAST);
    expect(before.rows[0]).toMatchObject({ key: best, first: true, group: "unconfirmed" });
    const rows = db.rows!.map(({ r }) => (r.vin === best ? { ...r, car: { ...r.car, history: { ...CLEAN } } } as Reviewed : r));
    const d = decideOn(rows, deep);
    const after = view(d);
    expect(after.counts).toMatchObject({ look: 1, investigating: LAST - 1 });
    expect(after.rows[0]).toMatchObject({ key: best, section: "look" });
    expect(after.records.map((r) => r.key)).toEqual([best]);
    expect(askedCars(d, NOW, noHome)[0].key).toBe(best);
  }, 30_000);
});

describe("what to check first", () => {
  const leads = (n: number, o: Partial<Spec> = {}): Spec => ({ n, price: 8_300, miles: 92_000, history: null, ...o });
  it("ten at most, and only while nothing is verified", () => {
    const specs = Array.from({ length: 14 }, (_, k) => leads(30 + k, { miles: 90_000 + k * 2_000 }));
    expect(inPart(boardOf(specs, () => undefined), "first")).toEqual([30, 31, 32, 33, 34, 35, 36, 37, 38, 39].map(v));
    const d = boardOf([...specs, { n: 50, price: 8_300 }], (r) => (r.vin === v(50) ? ready(r) : undefined));
    expect(inPart(d, "first")).toEqual([]);
    expect(inPart(d, "main")).toEqual([v(50)]);
  });
  it("none over 130,000 miles, dear, without a price to compare, without its miles, or with two prices", () => {
    const d = boardOf([leads(40, { miles: 131_000 }), leads(41, { price: 11_900 }), leads(42, { typical: null }), leads(43, { miles: null }), leads(44)], () => undefined);
    expect(inPart(d, "first")).toEqual([v(44)]);
  });
  it("every one keeps its amber \"History unconfirmed\", and none is called good, clean or verified", () => {
    for (const r of show([leads(45), leads(46, { miles: 99_000 })], () => undefined).rows) {
      expect(r.words[0]).toEqual({ text: "History unconfirmed", tone: "warn" });
      expect(`${words(r)} ${r.why}`).not.toMatch(/great|good deal|verified|accident-free|clean/i);
    }
  });
  const carfax = (n: number) => ({ carfaxUrl: `https://www.carfax.com/vehiclehistory/ar20/${v(n)}` });
  it("among near-equals the one whose Carfax is a tap away; never ahead of a clearly better car", () => {
    expect(inPart(boardOf([leads(47, { miles: 92_000 }), leads(48, { miles: 93_000, car: carfax(48) })], () => undefined), "first")).toEqual([v(48), v(47)]);
    expect(inPart(boardOf([leads(47, { miles: 70_000 }), leads(48, { miles: 120_000, car: carfax(48) })], () => undefined), "first")).toEqual([v(47), v(48)]);
  });
  it("the link may sit on another offer of the car; one that names another car is never shown", () => {
    const two = byCar(boardOf([leads(49), leads(49, { site: "other", source: "other", price: 8_350, car: carfax(49) })], () => undefined), NOW)[0];
    expect(reportOf(two)).toMatchObject({ label: "Carfax" });
    expect(reportOf(byCar(boardOf([leads(49, { car: carfax(51) })], () => undefined), NOW)[0])).toBeNull();
  });
  it("\"Check queued\" is said only of a car with a job in line", () => {
    const d = boardOf([leads(52), leads(53, { miles: 95_000 })], () => undefined);
    const b = view(d, { queued: new Set([listingKey(urlOf(53))]) });
    expect(b.rows.map((r) => [r.key, r.check, words(r)[1]])).toEqual([[v(52), "needed", "Check needed"], [v(53), "queued", "Check queued"]]);
    expect(b.groups).toMatchObject({ queued: 1, needed: 1, checked: 0 });
  });
});

describe("what a row says is on file", () => {
  const order = (r: LookRow) => r.answers.find((a) => a.q === "Why this order?")!.a;
  it("a car above a higher score never claims a report it has no link to, or a score as good", () => {
    const b = show([{ n: 70, price: 9_900, miles: 125_000, typical: 9_900, history: TITLED }, { n: 71, price: 8_000, miles: 132_000, typical: 9_300, history: TITLED }]);
    expect(b.rows.map((r) => [r.key, r.first, r.free])).toEqual([[v(70), true, null], [v(71), false, null]]);
    expect(order(b.rows[0])).not.toMatch(/tap away|about the same/);
    expect(order(b.rows[0])).toContain("because that one has more than 130,000 miles.");
  });
  it("and with a link and a near-equal score it still says so", () => {
    const b = show([{ n: 72, price: 8_300, miles: 92_000, history: TITLED }, { n: 73, price: 8_300, miles: 93_000, history: TITLED, car: { carfaxUrl: `https://www.carfax.com/vehiclehistory/ar20/${v(73)}` } }]);
    expect(b.rows[0].key).toBe(v(73));
    expect(order(b.rows[0])).toContain("this one's history report is a tap away.");
  });
  it("a check that never read the page doesn't say no record was found", () => {
    const said = (pageRead: boolean) => words(show([{ n: 74, price: 8_300, history: TITLED }], (r) => { const d = ready(r); return { ...d, done: { ...d.done!, pageRead } }; }).rows[0])[1];
    expect(said(false)).toMatch(/^Checked .*, its page couldn't be read$/);
    expect(said(true)).toMatch(/^Checked .*, no accident record found$/);
  });
});

describe("the questions about them", () => {
  it("\"no reported accidents\" gives only cars with a record; the unconfirmed ones come only when asked for, as what they are", () => {
    const d = boardOf([{ n: 60, price: 8_300 }, { n: 61, price: 8_400, fee: null }, { n: 62, price: 8_000, history: TITLED }, { n: 63, price: 8_200, history: { ...CLEAN, accidents: 1 } }]);
    const pool = askedCars(d, NOW, noHome);
    const q = readCarsQuestion("Which lower-mileage cars have no reported accidents?", pool)!;
    expect(answerCars(q, pool, NOW).rows.map((r) => [r.key, r.status])).toEqual([[v(60), "Have a look"], [v(61), "No accidents reported, other checks pending"]]);
    const more = readCarsQuestion("Show unconfirmed leads too", pool, q)!;
    expect(answerCars(more, pool, NOW).rows.map((r) => [r.key, r.status])).toEqual([[v(60), "Have a look"], [v(61), "No accidents reported, other checks pending"], [v(62), "History unconfirmed"]]);
  });
});
