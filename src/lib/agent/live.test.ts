import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readLive, seenWords, wentQuiet } from "./live";
import { readStatus } from "./status";

const T = 1_798_880_400;
const row = {
  head: "Camry Hybrid", sub: "CarGurus page 4 of 70", at: T, done: false, plan: { yours: [12, 33], nationwide: [0, 37] }, n: { pages: 14, cars: 412, saved: 3, refused: 1 },
  bad: [["watch", "CarGurus", "The site refused automated visits, so its cars weren't read.", 1, 2, ""]], more: 0, last: [[T - 9, "TrueCar", "30 cars read"], [T, "CarGurus", "refused the visit"]],
};

describe("the live auditor's word, read safely", () => {
  it("reads a run as it goes, the newest event first", () => {
    const l = readLive(row)!;
    expect(l.plan).toEqual([{ name: "Your searches", done: 12, of: 33 }, { name: "Nationwide", done: 0, of: 37 }]);
    expect(l.troubles[0]).toMatchObject({ level: "watch", where: "CarGurus", times: 1, runsBefore: 2, back: false });
    expect(l.latest.map((e) => e.where)).toEqual(["CarGurus", "TrueCar"]);
  });
  it("drops what isn't understood instead of showing it", () => {
    for (const bad of [null, 5, "x", [], {}, { head: 7 }, { head: " " }]) expect(readLive(bad)).toBeNull();
    const l = readLive({ head: "x".repeat(900), plan: { yours: [99, 5], nationwide: "all", market: [1] }, n: { pages: -4, cars: 1e99, saved: "9" }, bad: [["panic", "a", "b"], null, ["fix", {}, "Real one", "many"]], last: [["now", "a", "b"]] })!;
    expect(l.head).toHaveLength(100);
    expect(l.plan).toEqual([{ name: "Your searches", done: 5, of: 5 }]);
    expect(l.n).toEqual({ pages: 0, cars: 0, saved: 0, refused: 0 });
    expect(l.troubles).toEqual([{ level: "fix", where: "", text: "Real one", times: 0, runsBefore: 0, back: false }]);
    expect(l.latest).toEqual([]);
  });
  it("says how often, and that a fixed one is back", () => {
    const t = readLive(row)!.troubles[0];
    expect(seenWords(t)).toBe("once in this run, and in 2 earlier runs");
    expect(seenWords({ ...t, runsBefore: 0, times: 3 })).toBe("3 times in this run, first time seen");
    expect(seenWords({ ...t, back: true })).toContain("is back");
  });
  it("a run that says it's going from a PC gone quiet isn't shown as going; a finished one is never quiet", () => {
    const l = readLive(row)!, seen = new Date(T * 1000).toISOString();
    expect(wentQuiet(l, seen, new Date((T + 170) * 1000))).toBe(false);
    expect(wentQuiet(l, seen, new Date((T + 190) * 1000))).toBe(true);
    expect(wentQuiet({ ...l, done: true }, seen, new Date((T + 9_000) * 1000))).toBe(false);
  });
  it("the status row tells a run's own word from the PC program's", () => {
    const at = new Date(T * 1000);
    expect(readStatus({ seen_at: at.toISOString(), status: { v: "run", running: true, live: row } }, at)).toMatchObject({ byRun: true, live: { head: "Camry Hybrid" } });
    expect(readStatus({ seen_at: at.toISOString(), status: { v: "1.0.0", running: true } }, at)).toMatchObject({ byRun: false, live: null });
  });
  it("the PC's three groups and levels are the ones read here", () => {
    const py = readFileSync("tools/live_audit.py", "utf8"), ts = readFileSync("src/lib/agent/live.ts", "utf8");
    const groups = /GROUPS = \(([^)]*)\)/.exec(py)![1].match(/\w+/g)!;
    for (const g of groups) expect(ts).toContain(`["${g}", `);
    expect(new Set([...py.matchAll(/^ {4}"[\w-]+": \("(\w+)", "/gm)].map((m) => m[1]))).toEqual(new Set(["stop", "fix", "watch"]));
  });
});
