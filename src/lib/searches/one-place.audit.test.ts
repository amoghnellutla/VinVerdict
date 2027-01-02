/**
 * The owner's own findings of 2027-01-02, as rules: a car is on the page once (a 2013 Camry was under Best so far and in Have
 * a look), a car with an accident on any record is near neither, the nationwide cars are apart from his own searches', and a
 * down payment is never said as a price. Every car here is made up.
 */
import { describe, expect, it } from "vitest";
import { input, type Spec } from "@/lib/profile/fixture";
import { leadOf } from "@/lib/profile/facts";
import { profileBoard } from "@/lib/profile/view";
import type { Grouped } from "./best";
import { carNames, lookView, ownAndNation } from "./look";
import { kept } from "./own-deep-size";
import type { DeepResult } from "./deep-result";

const where = () => ({ place: "", away: null, home: null });
const NOW = input([]).now;
const specs: Spec[] = Array.from({ length: 6 }, (_, k) => ({ serial: 700 + k, trim: `C${k}`, gates: { owners: "pending", accidents: "pending" } }));
const shownOn = (i: ReturnType<typeof input>) => { const b = profileBoard(i); return [b.best, ...b.others, ...b.groups.filter((g) => g.id === "promising").flatMap((g) => g.rows)].flatMap((r) => (r ? [r] : [])); };
/** The same car on another site, where no VIN is given. */
const twin = (x: Grouped): Grouped => ({ ...x, r: { ...x.r, id: 9_999, vin: null, car: { ...x.r.car, vin: null }, url: "https://other.example.com/listing/1", alsoOn: [{ url: x.r.url, source: "web", price: x.r.price }] } });

describe("a car is on the page once", () => {
  it("what Best so far shows isn't listed again below, by its VIN or by any address it's listed at", () => {
    const i = input(specs);
    const decided = [...i.decided, twin(i.decided[0])];
    const shown = shownOn(i);
    expect(shown.length).toBeGreaterThan(3);
    const keys = new Set(shown.map((r) => r.key));
    const above = new Set(decided.filter((x) => carNames(x.r).some((k) => keys.has(k))).flatMap((x) => carNames(x.r)));
    const free = lookView({ decided, now: NOW, where }), v = lookView({ decided, now: NOW, where, above });
    expect(free.rows.length).toBeGreaterThan(v.rows.length);
    for (const r of v.rows) expect(keys.has(r.key), r.name).toBe(false);
    expect(v.rows.some((r) => r.url === "https://other.example.com/listing/1")).toBe(false);
    expect(v.groups.unconfirmed + v.groups.pending).toBe(v.rows.filter((r) => r.group).length);
    // Nothing is lost: the counts by section are still of every car.
    expect(v.counts).toEqual(free.counts);
  });
  it("his own searches' cars and the nationwide ones never share one; a car both found is his own, whole", () => {
    const { decided } = input(specs);
    const mix = decided.map((x, k) => ({ ...x, search: { ...x.search, id: k % 2 ? 1 : 17 } }));
    const both = { ...twin(mix[0]), search: { ...mix[0].search, id: 1 } };
    const [own, nation] = ownAndNation([...mix, both], new Set([17]));
    expect(own).toHaveLength(5);
    expect(own).toContain(mix[0]);
    expect(nation.map((x) => x.r.url)).toEqual([mix[2].r.url, mix[4].r.url]);
  });
});

describe("an accident on any record", () => {
  it.each(["reported", "conflict"] as const)("%s: not near a pick, whatever else is right and whatever its gates say", (state) => {
    const i = input(specs);
    const bad = i.decided.map((x) => ({ ...x, decision: { ...x.decision, accident: { ...x.decision.accident, state, text: "1 accident reported (Carfax)" } } })) as Grouped[];
    expect(leadOf(i.decided[0], i.facts(i.decided[0]).money).state).toBe("promising");
    for (const x of bad) expect(leadOf(x, i.facts(i.decided[0]).money).state).toBe("no");
    expect(shownOn({ ...i, decided: bad, ranked: [], facts: () => i.facts(i.decided[0]) })).toEqual([]);
    for (const r of lookView({ decided: bad, now: NOW, where }).rows) expect(r.key).toBe("none");
  });
  it("an unknown history is said on the row, never left out", () => {
    for (const r of shownOn(input(specs))) expect([r.name, r.unproven]).toEqual([r.name, true]);
  });
});

describe("a number that can't be the price", () => {
  it("is listed apart as not stated, with what the ad shows, and never first", () => {
    const { decided } = input(specs);
    const low = decided.map((x) => ({ ...x, r: { ...x.r, price: 895, tier: null, typical: null, below: null, notPrice: { asked: 895, about: 15_000, high: false } } }));
    const v = lookView({ decided: low, now: NOW, where });
    expect(v.rows.length).toBeGreaterThan(0);
    for (const r of v.rows) {
      expect([r.noPrice, r.first, r.total, r.totalNote, r.sort.cost]).toEqual([true, false, "Price not stated", "the ad shows $895", null]);
      expect(r.words.map((w) => w.text)).toContain("Price not stated");
      expect(JSON.stringify([r.words, r.why])).not.toMatch(/fair price|under a typical/i);
      expect(r.fill).not.toContain("$895");
    }
  });
  it("its own report and the message to the seller never use it as a price either", () => {
    const i = input(specs);
    const low = i.decided.map((x) => ({ ...x, r: { ...x.r, price: 895, notPrice: { asked: 895, about: 15_000, high: false } } }));
    for (const row of profileBoard({ ...i, decided: low, ranked: [], facts: () => ({ ...i.facts(i.decided[0]), money: null }) }).groups.flatMap((g) => g.rows)) {
      expect(row.cash).toBe("Price not stated (the ad shows $895)");
      expect(row.message).toMatch(/Your ad shows \$895: is that a down payment\?\nWhat is the full cash price/);
    }
  });
});

describe("an answer kept with its car", () => {
  const long = "x".repeat(400);
  const d = { url: "https://a.example.com/1", headline: long, reasons: Array(12).fill(long), confirmed: Array(12).fill("y".repeat(80)), assumptions: Array(12).fill("z".repeat(80)), todo: Array(12).fill(long), changeMind: Array(4).fill(long), decision: "skip" } as unknown as DeepResult;
  it("fits the room there is, and its decision and its first reasons always stay", () => {
    const k = kept(d)!;
    expect(Buffer.byteLength(JSON.stringify(k))).toBeLessThanOrEqual(2_600);
    expect(k.decision).toBe("skip");
    expect(k.reasons.length).toBeGreaterThanOrEqual(3);
  });
});
