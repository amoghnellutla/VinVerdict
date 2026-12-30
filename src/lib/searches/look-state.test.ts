import { describe, expect, it } from "vitest";
import { carsIn, entriesOf, firstOf, isLive, listOf, readPrefs, refreshed, START, STALE, watchShown, type LookFilter, type LookList, type LookPrefs } from "./look-state";
import type { LookRow } from "./look-types";
import { lookRow, lookView } from "./fixtures/look";

const NOW = new Date("2026-12-30T18:00:00Z");
const row = (key: string, o: Partial<Omit<LookRow, "sort">> & { sort?: Partial<LookRow["sort"]> } = {}) => lookRow(key, o);
const prefs = (o: Partial<LookPrefs> = {}): LookPrefs => ({ ...START, ...o });
/** The list as words: a key for a car, "key: why" for one that left. */
const shown = (l: LookList, filters: LookFilter[] = [], part: "main" | "waiting" = "main") => entriesOf(l, filters, part, NOW).map((e) => (e.row ? e.key : `${e.key}: ${e.gone.why}`));

describe("which cars are listed", () => {
  const view = lookView([row("B", { section: "best" }), row("L1"), row("L2", { cleanHistory: true, privateSeller: true }), row("W", { section: "waiting", privateSeller: true }), row("I", { section: "investigating" }), row("X", { section: "excluded" }), row("N", { titled: false })]);
  const l = listOf(view, "default");

  it("the default list is Have a look alone, and Waiting its own", () => {
    expect(shown(l)).toEqual(["L1", "L2", "N"]);
    expect(shown(l, [], "waiting")).toEqual(["W"]);
  });
  it("the title filter reaches every part but Excluded, whatever the price, and never a car without a record", () => {
    expect(shown(l, ["titled"])).toEqual(["B", "L1", "L2", "W", "I"]);
    expect(shown(l, ["titled"], "waiting")).toEqual([]);
  });
  it("filters add up, and only narrow", () => {
    expect(shown(l, ["private"])).toEqual(["L2"]);
    expect(shown(l, ["private"], "waiting")).toEqual(["W"]);
    expect(shown(l, ["titled", "private"])).toEqual(["L2", "W"]);
    expect(shown(l, ["clean", "private", "titled"])).toEqual(["L2"]);
  });
});

describe("the order", () => {
  const view = lookView([
    row("A", { sort: { price: 9000, delivered: null, miles: 80_000, mpg: 33, found: "2026-12-28T00:00:00Z" } }),
    row("B", { sort: { price: 8000, delivered: 9500, miles: null, mpg: null, found: "2026-12-30T00:00:00Z" } }),
    row("C", { sort: { price: 9000, delivered: 9100, miles: 60_000, mpg: 40, found: "not a date" } }),
    row("D", { sort: { price: 7000, delivered: null, miles: null, mpg: 52, found: "2026-12-29T00:00:00Z" } }),
  ]);
  it.each([
    ["default", "ABCD"], ["price", "DBAC"], ["delivered", "CBAD"], ["miles", "CABD"], ["mpg", "DCAB"], ["new", "BDAC"],
  ] as const)("%s: unknown values last, ties as given", (sort, keys) => {
    expect(shown(listOf(view, sort)).join("")).toBe(keys);
  });
  it("Waiting keeps the server's order whatever he sorts by", () => {
    const w = lookView([row("P", { section: "waiting", sort: { price: 9 } }), row("Q", { section: "waiting", sort: { price: 1 } })]);
    expect(shown(listOf(w, "price"), [], "waiting")).toEqual(["P", "Q"]);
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
  it("one that moved says where to; the title filter keeps it listed", () => {
    const next = lookView([row("A"), row("B", { section: "waiting" }), row("C", { section: "best" })]);
    const l = refreshed(before, next, prefs());
    expect(shown(l)).toEqual(["A", 'B: It\'s under "Waiting for a better price" now', 'C: It\'s under "Best so far" now']);
    expect(shown(l, [], "waiting")).toEqual(["B"]);
    expect(shown(refreshed(before, next, prefs({ filters: ["titled"] })), ["titled"])).toEqual(["A", "B", "C"]);
  });
  it("no reason given: says only what's known. A car he'd filtered out, or in a closed Waiting, isn't mentioned", () => {
    expect(shown(refreshed(before, lookView([row("A"), row("B")]), prefs()))).toEqual(["A", "B", "C: It isn't in the latest results"]);
    const w = listOf(lookView([row("A"), row("W", { section: "waiting" })]), "default");
    expect(refreshed(w, lookView([row("A")]), prefs()).gone).toEqual([]);
    expect(refreshed(w, lookView([row("A")]), prefs({ waiting: true })).gone).toHaveLength(1);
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
    const p = prefs({ filters: ["clean", "titled"], sort: "mpg", open: "A", all: true, waiting: true });
    expect(readPrefs(JSON.stringify(p))).toEqual({ ...p, filters: ["titled", "clean"] });
  });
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
