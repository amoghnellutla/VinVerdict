import { describe, expect, it } from "vitest";
import { buildChecklist } from "./inspection";
import { checkItems, checkMarks, keptWalks, loadWalk, saveWalk, walkCounts, walkHits, walkItems, walkText } from "./walk";
import { decide } from "./decision";
import { EMPTY_REPORT } from "./history-report";
import { areaOf, severityOf } from "./decision";

const list = buildChecklist({ year: 2008, make: "Toyota", model: "Camry", displacementL: 2.4, cvt: false, complaintAreas: ["ELECTRICAL SYSTEM"], breaks: null });
const items = walkItems(list);

describe("the walk-around", () => {
  it("is this car's checklist: known issues first, then complaint areas, then every used car's (no VIN match: it has its own place)", () => {
    expect(items[0]).toMatchObject({ group: "known", title: "Oil burning (2.4 L 2AZ engine)" });
    expect(items.map((i) => i.group)).toEqual([...items.map((i) => i.group)].sort((a, b) => ["known", "breaks", "complaints", "general"].indexOf(a) - ["known", "breaks", "complaints", "general"].indexOf(b)));
    expect(items.some((i) => i.title === "VIN match")).toBe(false);
    expect(items.some((i) => i.title === "Cold start")).toBe(true);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    for (const i of items) expect(i.id).toMatch(/^[a-z]+-[a-z0-9-]{1,40}$/);
  });

  it("a hybrid gets the hybrid system check with its model's own items; a gas car doesn't", () => {
    const h = walkItems(buildChecklist({ year: 2016, make: "Toyota", model: "Camry", displacementL: 2.5, cvt: false, hybrid: true, complaintAreas: [], breaks: null }));
    expect(h[0]).toMatchObject({ group: "known", title: "Hybrid system" });
    expect(items.some((i) => i.title === "Hybrid system")).toBe(false);
  });

  it("a problem is a finding about the car with the buyer's note; OK never clears anything", () => {
    const oil = items[0];
    const hits = walkHits(items, { [oil.id]: { state: "problem", note: "  blue smoke at start  ", photo: false }, [items[1].id]: { state: "ok", note: "", photo: false } });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ id: `proof-walk-${oil.id}`, action: "flag", title: "You marked a problem: Oil burning (2.4 L 2AZ engine)" });
    expect(hits[0].reason).toContain('Your note: "blue smoke at start".');
    expect(severityOf(hits[0].id)).toBe("verify");
    expect(areaOf(hits[0].id)).toBe("car");
  });

  it("all checked and none a problem is only a note, and says a mechanic still finds more", () => {
    const all = Object.fromEntries(items.map((i) => [i.id, { state: "ok" as const, note: "", photo: false }]));
    const hits = walkHits(items, all);
    expect(hits.map((h) => h.id)).toEqual(["proof-walk-done"]);
    expect(severityOf("proof-walk-done")).toBe("note");
    expect(hits[0].reason).toContain("not a mechanic's");
    expect(walkHits(items, {})).toEqual([]);
  });

  it("saved marks are checked: unknown shapes, bad ids and long notes are dropped or cut", () => {
    expect(checkMarks({ "known-x": { state: "problem", note: "n".repeat(500), photo: true }, "BAD ID": { state: "ok" }, "general-y": { state: "maybe" } }))
      .toEqual({ "known-x": { state: "problem", note: "n".repeat(200), photo: true } });
    expect(checkMarks(null)).toEqual({});
  });

  it("marks are kept a week on the device", () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), key: (n: number) => [...mem.keys()][n] ?? null, get length() { return mem.size; } };
    const marks = { [items[0].id]: { state: "ok" as const, note: "", photo: false } };
    saveWalk("vv-told:X", marks, { name: "2008 Toyota Camry", items }, 1_000);
    expect(loadWalk("vv-told:X", 2_000)).toEqual(marks);
    // The offline page finds it, with its name and checklist.
    expect(keptWalks(2_000)).toEqual([{ key: "vv-told:X", name: "2008 Toyota Camry", items, marks, at: 1_000 }]);
    expect(keptWalks(1_000 + 8 * 86_400_000)).toEqual([]);
    expect(loadWalk("vv-told:X", 1_000 + 8 * 86_400_000)).toEqual({});
    saveWalk("vv-told:X", {});
    expect(mem.has("vv-told:X:walk")).toBe(false);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("a kept checklist is checked item by item", () => {
    expect(checkItems([items[0], { id: "BAD", title: "x", check: "y", group: "known" }, { ...items[1], group: "other" }, { ...items[2], title: "t".repeat(300) }]))
      .toEqual([items[0], { ...items[2], title: "t".repeat(120) }]);
    expect(checkItems("nope")).toEqual([]);
  });

  it("copies as plain text with each item's result", () => {
    const t = walkText("2008 Toyota Camry", items.slice(0, 2), { [items[0].id]: { state: "problem", note: "smoke", photo: true } });
    expect(t).toBe(`Walk-around: 2008 Toyota Camry\n\n- ${items[0].title}: PROBLEM (smoke)\n- ${items[1].title}: not checked`);
  });
  it("couldn't check is done but never OK, and doesn't apply leaves the list (the review's At the car states)", () => {
    const three = items.slice(0, 3);
    const marks = {
      [three[0].id]: { state: "ok" as const, note: "", photo: false },
      [three[1].id]: { state: "unsure" as const, note: "no lift", photo: false },
      [three[2].id]: { state: "na" as const, note: "", photo: false },
    };
    const done = walkHits(three, marks).find((h) => h.id === "proof-walk-done")!;
    expect(done.title).toBe("Walk-around done: 1 of 2 checks looked OK to you, 1 you couldn't check");
    expect(done.reason).toContain(`Couldn't check: ${three[1].title}.`);
    expect(walkHits(three, { [three[0].id]: marks[three[0].id], [three[2].id]: marks[three[2].id] }).find((h) => h.id === "proof-walk-done")).toBeUndefined();
    expect(checkMarks(marks)).toEqual(marks);
    expect(walkText("Car", three, marks)).toContain(`${three[1].title}: COULDN'T CHECK (no lift)`);
  });

  it("VV-075: neither 'couldn't check' nor 'doesn't apply' counts as a pass, in the counts, the verdict or the copied results", () => {
    const three = items.slice(0, 3);
    const unsureAll = Object.fromEntries(three.map((i) => [i.id, { state: "unsure" as const, note: "", photo: false }]));
    const naAll = Object.fromEntries(three.map((i) => [i.id, { state: "na" as const, note: "", photo: false }]));
    // The header counts: nothing was checked.
    expect(walkCounts(three, unsureAll)).toMatchObject({ live: 3, checked: 0, ok: 0, marked: 3, unsure: 3 });
    expect(walkCounts(three, naAll)).toMatchObject({ live: 0, checked: 0, ok: 0 });
    // The finding never says OK or "all", and a list that doesn't apply says nothing at all.
    const done = walkHits(three, unsureAll).find((h) => h.id === "proof-walk-done")!;
    expect(done.title).toBe("Walk-around: none of the 3 checks could be done there");
    expect(done.title).not.toMatch(/OK|all/);
    expect(walkHits(three, naAll)).toEqual([]);
    // The verdict: the walk-around never makes the car's condition "OK", whatever is marked.
    const base = { kind: "text" as const, hasVin: true, hasPrice: true, decoded: true, recalls: null, report: EMPTY_REPORT, checklist: {}, listingStatesHistory: false, priced: false, price: null };
    for (const marks of [unsureAll, naAll]) {
      const car = decide({ ...base, hits: walkHits(three, marks) }).areas.find((a) => a.area === "car")!;
      expect(car.status).toBe("unchecked");
    }
    // The copied results say which, never OK.
    expect(walkText("Car", three, unsureAll)).not.toMatch(/: OK/);
    expect(walkText("Car", three, naAll).match(/doesn't apply/g)).toHaveLength(3);
  });
});
