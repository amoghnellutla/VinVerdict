import { describe, expect, it } from "vitest";
import { carsIn, entriesOf, firstOf, firstRows, isLive, listOf, partOf, readPrefs, refreshed, START, STALE, watchShown, writePrefs, type LookFilter, type LookList, type LookPrefs, type Part } from "./look-state";
import { SENT, type LookRow } from "./look-types";
import { lookRow, lookView } from "./fixtures/look";

const NOW = new Date("2026-12-30T18:00:00Z");
const row = (key: string, o: Partial<Omit<LookRow, "sort">> & { sort?: Partial<LookRow["sort"]> } = {}) => lookRow(key, o);
const prefs = (o: Partial<LookPrefs> = {}): LookPrefs => ({ ...START, ...o });
/** The list as words: a key for a car, "key: why" for one that left. */
const shown = (l: LookList, filters: LookFilter[] = [], part: Part = "main") => entriesOf(l, filters, part, NOW).map((e) => (e.row ? e.key : `${e.key}: ${e.gone.why}`));

describe("which cars are listed", () => {
  const view = lookView([row("B", { section: "best" }), row("L1", { cleanHistory: false }), row("L2", { privateSeller: true }), row("W", { section: "waiting", privateSeller: true }), row("I", { section: "investigating" }), row("P", { section: "investigating", group: "pending", titled: false }), row("U", { section: "investigating", group: "unconfirmed", check: "needed", cleanHistory: false, titled: false }), row("X", { section: "excluded" }), row("N", { titled: false })]);
  const l = listOf(view, "default");

  it("the default list is Have a look alone, and Waiting its own", () => {
    expect(shown(l)).toEqual(["L1", "L2", "N"]);
    expect(shown(l, [], "waiting")).toEqual(["W"]);
  });
  it("each car is in one list at most; the small groups have their own, and a held or excluded car has none", () => {
    expect(shown(l, [], "pending")).toEqual(["P"]);
    expect(shown(l, [], "unconfirmed")).toEqual(["U"]);
    expect(["B", "I", "X"].map((k) => partOf(l.view.rows.find((r) => r.key === k)!, []))).toEqual([null, null, null]);
  });
  it("200,000 miles or more, too few like it, and the ones to check first each have their place, in any order he picks", () => {
    const lead = (k: string, o: Parameters<typeof row>[1] = {}) => row(k, { section: "investigating", group: "unconfirmed", ...o });
    const v = lookView([row("V", { high: true }), lead("F", { first: true }), lead("G"), lead("N", { unpriced: true }), lead("H", { high: true })]);
    for (const sort of ["default", "miles", "cost", "new"] as const) {
      const at = (p: Part) => shown(listOf(v, sort), [], p);
      expect([at("main"), at("high"), at("first"), at("unconfirmed"), at("unpriced"), at("worn")]).toEqual([[], ["V"], ["F"], ["G"], ["N"], ["H"]]);
    }
  });
  it("the title filter narrows every list alike (it used to bring the others into the main one)", () => {
    expect(shown(l, ["titled"])).toEqual(["L1", "L2"]);
    expect(shown(l, ["titled"], "waiting")).toEqual(["W"]);
    expect(shown(l, ["titled"], "pending")).toEqual([]);
  });
  it("filters add up, and only narrow", () => {
    expect(shown(l, ["private"])).toEqual(["L2"]);
    expect(shown(l, ["private"], "waiting")).toEqual(["W"]);
    expect(shown(l, ["titled", "private"])).toEqual(["L2"]);
    expect(shown(l, ["clean", "private", "titled"])).toEqual(["L2"]);
  });
});

describe("the order", () => {
  const view = lookView([
    row("A", { sort: { cost: 9000, delivered: null, miles: 80_000, mpg: 33, found: "2026-12-28T00:00:00Z" } }),
    row("B", { sort: { cost: 8000, delivered: 9500, miles: null, mpg: null, found: "2026-12-30T00:00:00Z" } }),
    row("C", { sort: { cost: 9000, delivered: 9100, miles: 60_000, mpg: 40, found: "not a date" } }),
    row("D", { sort: { cost: 7000, delivered: null, miles: null, mpg: 52, found: "2026-12-29T00:00:00Z" } }),
  ]);
  it.each([
    ["default", "ABCD"], ["cost", "DBAC"], ["delivered", "CBAD"], ["miles", "CABD"], ["mpg", "DCAB"], ["new", "BDAC"],
  ] as const)("%s: unknown values last, ties as given", (sort, keys) => {
    expect(shown(listOf(view, sort)).join("")).toBe(keys);
  });
  it("Waiting keeps the server's order whatever he sorts by", () => {
    const w = lookView([row("P", { section: "waiting", sort: { cost: 9 } }), row("Q", { section: "waiting", sort: { cost: 1 } })]);
    expect(shown(listOf(w, "cost"), [], "waiting")).toEqual(["P", "Q"]);
  });
});

describe("the page is read again", () => {
  const before = listOf(lookView([row("A"), row("B"), row("C")]), "default");

  it("with a row open: nothing moves, what's new goes last", () => {
    const l = refreshed(before, lookView([row("N"), row("C"), row("B"), row("A")]), prefs({ open: "B" }));
    expect(shown(l)).toEqual(["A", "B", "C", "N"]);
    expect(l.added).toBe(1);
    expect(l.said).toBe("1 new car at the end of the list.");
  });
  it("with none open, or the open one not listed: the new order", () => {
    for (const open of [null, "not-here"]) {
      const l = refreshed(before, lookView([row("N"), row("C"), row("B"), row("A")]), prefs({ open }));
      expect(shown(l)).toEqual(["N", "C", "B", "A"]);
      expect(l.added).toBe(0);
    }
  });
  it("a car that left is gone at once, with the server's reason in its place, open or not", () => {
    const next = lookView([row("C"), row("A")], { left: { B: "A record now shows an accident" } });
    const l = refreshed(before, next, prefs({ open: "B" }));
    expect(shown(l)).toEqual(["A", "B: A record now shows an accident", "C"]);
    expect(l.said).toBe("2018 Toyota Yaris iA B left the list. A record now shows an accident.");
    expect(shown(refreshed(before, next, prefs()))).toEqual(["C", "A", "B: A record now shows an accident"]);
  });
  it("one that moved says where to, by the name of its list", () => {
    const next = lookView([row("A"), row("B", { section: "waiting" }), row("C", { section: "best" })]);
    const l = refreshed(before, next, prefs());
    expect(shown(l)).toEqual(["A", 'B: It\'s under "Waiting for a better price" now', 'C: It\'s under "Best so far" now']);
    expect(shown(l, [], "waiting")).toEqual(["B"]);
    const held = lookView([row("A"), row("B", { section: "investigating", group: "unconfirmed" }), row("C")]);
    expect(shown(refreshed(before, held, prefs()))).toEqual(["A", 'B: It\'s under "History unconfirmed" now', "C"]);
  });
  it("overtaken in the ones to check first isn't news; leaving the list is, with the reason", () => {
    const lead = (k: string, first: boolean) => row(k, { section: "investigating", group: "unconfirmed", first });
    const was = listOf(lookView([lead("A", true), lead("B", false)]), "default");
    expect(refreshed(was, lookView([lead("B", true), lead("A", false)]), prefs()).gone).toEqual([]);
    expect(refreshed(was, lookView([lead("B", true), lead("A", false)]), prefs({ open: "A" })).gone).toHaveLength(1);
    expect(shown(refreshed(was, lookView([lead("B", true)], { left: { A: "1 accident reported (Carfax, Dec 30, 2026)" } }), prefs()), [], "first")).toEqual(["A: 1 accident reported (Carfax, Dec 30, 2026)", "B"]);
  });
  it("no reason given: says only what's known. A car he'd filtered out, or in a closed Waiting, isn't mentioned", () => {
    expect(shown(refreshed(before, lookView([row("A"), row("B")]), prefs()))).toEqual(["A", "B", "C: It isn't in the latest results"]);
    const w = listOf(lookView([row("A"), row("W", { section: "waiting" })]), "default");
    expect(refreshed(w, lookView([row("A")]), prefs()).gone).toEqual([]);
    expect(refreshed(w, lookView([row("A")]), prefs({ shown: ["waiting"] })).gone).toHaveLength(1);
    expect(refreshed(w, lookView([]), prefs({ filters: ["private"] })).gone).toEqual([]);
  });
  it("the lines go at the next read with no row open, and one that's back is a car again", () => {
    const once = refreshed(before, lookView([row("A"), row("C")]), prefs({ open: "A" }));
    expect(shown(once)).toHaveLength(3);
    expect(shown(refreshed(once, lookView([row("A"), row("C")]), prefs({ open: "A" })))).toHaveLength(3);
    expect(shown(refreshed(once, lookView([row("A"), row("C")]), prefs()))).toEqual(["A", "C"]);
    expect(shown(refreshed(once, lookView([row("A"), row("B"), row("C")]), prefs({ open: "A" })))).toEqual(["A", "B", "C"]);
  });
});

describe("time on a page left open", () => {
  it("a car past its time is a line, not a car, and doesn't use up one of the first five", () => {
    const rows = ["A", "B", "C", "D", "E", "F", "G"].map((k) => row(k, k === "B" ? { until: NOW.toISOString() } : {}));
    const all = entriesOf(listOf(lookView(rows), "default"), [], "main", NOW);
    expect(carsIn(all)).toBe(6);
    expect(firstOf(all, 5).map((e) => (e.row ? e.key : e.gone.why))).toEqual(["A", STALE, "C", "D", "E", "F"]);
    expect(firstOf(all, 50)).toHaveLength(7);
  });
  it("a time that can't be read is over", () => expect(isLive(row("A", { until: "soon" }), NOW)).toBe(false));
});

describe("what the tab remembers", () => {
  it("comes back as it was left", () => {
    const p = prefs({ filters: ["clean", "titled"], sort: "mpg", open: "A", all: true, shown: ["waiting", "unconfirmed"] });
    expect(readPrefs(writePrefs(p))).toEqual({ ...p, filters: ["titled", "clean"], shown: ["unconfirmed", "waiting"] });
  });
  it("what the old board stored: its sort under the new name, its open lists, and no filter left over", () => {
    expect(readPrefs(JSON.stringify({ filters: ["titled"], sort: "price", open: "A", all: true, waiting: true }))).toEqual({ filters: [], sort: "cost", open: "A", all: true, shown: ["pending", "unconfirmed", "unpriced", "waiting"] });
    expect(readPrefs(JSON.stringify({ filters: [], sort: "miles", open: null, all: false, waiting: false }))).toEqual({ ...START, sort: "miles" });
  });
  it("a version it doesn't know starts fresh", () => expect(readPrefs(JSON.stringify({ v: 9, sort: "miles", filters: ["clean"] }))).toEqual(START));
  it.each([null, "", "{not json", "7", "[]", '{"filters":"titled","sort":"toString","open":4,"all":"yes"}'])("%s starts fresh", (raw) => {
    expect(readPrefs(raw)).toEqual(START);
  });
});

describe("watching a price", () => {
  const T = { at: "2026-12-30T18:00:00Z", text: "Watching for $8,000 or less" };
  it("his save shows before the page is read again, then the page's own answer does", () => {
    expect(watchShown(null, null)).toEqual({ on: false, stopped: false });
    expect(watchShown({ on: true, over: null }, null).on).toBe(true);
    expect(watchShown({ on: true, over: null }, T).on).toBe(true);
    // Stopped somewhere else since.
    expect(watchShown({ on: true, over: T.at }, null)).toEqual({ on: false, stopped: false });
  });
  it("stopping can be undone, before and after the page is read again", () => {
    expect(watchShown({ on: false, over: T.at }, T)).toEqual({ on: false, stopped: true });
    expect(watchShown({ on: false, over: T.at }, null)).toEqual({ on: false, stopped: true });
  });
});

describe("a long board sent in two goes", () => {
  const many = [
    ...Array.from({ length: 90 }, (_, k) => lookRow(`M${k}`)),
    ...Array.from({ length: 70 }, (_, k) => lookRow(`U${k}`, { section: "investigating", group: "unconfirmed" })),
    lookRow("LAST", { section: "waiting" }),
  ];
  const whole = lookView(many);
  const first = firstRows(whole);
  it("sends the first cars of every list, in order, and how many each one has", () => {
    expect(first.rows.map((r) => r.key)).toEqual(whole.rows.filter((r) => Number(r.key.slice(1)) < SENT || r.key === "LAST").map((r) => r.key));
    expect(first.sizes).toEqual({ main: 90, unconfirmed: 70, waiting: 1 });
    expect({ ...first, rows: 0, sizes: 0 }).toEqual({ ...whole, rows: 0, sizes: 0 });
  });
  it("a short one is sent whole", () => {
    const short = lookView(many.slice(0, 50));
    expect(firstRows(short)).toBe(short);
  });
  it("when the rest arrives nothing is called new or gone, whatever he sorts by or has open", () => {
    for (const sort of ["default", "cost"] as const) for (const open of [null, "M3"]) {
      const next = refreshed(listOf(first, sort), whole, { ...START, sort, open });
      expect(next).toEqual(listOf(whole, sort));
      expect([next.said, next.gone.length, next.added]).toEqual(["", 0, 0]);
    }
  });
});
