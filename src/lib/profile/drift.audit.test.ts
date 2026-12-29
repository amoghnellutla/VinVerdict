/** A site that changes its pages: seen within a day, set aside without losing bad news, and never learned as normal. */
import { describe, expect, it } from "vitest";
import type { FoundListing } from "@/lib/searches/store";
import { countDay, daysAfter, driftOf, KNOWN_PAGES, quarantineAfter, selfTest, setAside, type Days, type SourceDay } from "./drift";
import { auditCar, NOW, report, SEEN } from "./fixtures/audit-cars";

const day = (d: string, n: number, history: number): SourceDay => ({ day: d, n, got: { vin: n, miles: n, history, text: n } });
const week: Days = { "site-a": ["21", "22", "23", "24", "25", "26"].map((d) => day(`2026-12-${d}`, 20, 18)) };
const today = (n: number, history: number) => ({ "site-a": day("2026-12-27", n, history) });
const rows = (n: number, withHistory: number) => Array.from({ length: n }, (_, k) => ({ ...auditCar({ id: k, url: `https://a.example/${k}`, facts: null, car: k < withHistory ? { history: report() } : {} }), source: "site-a", firstSeen: SEEN }) as unknown as FoundListing);

describe("parser drift", () => {
  it("a sudden fall in one field raises one alarm, for that field and source", () => {
    expect(driftOf(countDay(rows(20, 1), NOW), week).map((a) => [a.source, a.field])).toEqual(expect.arrayContaining([["site-a", "history"]]));
    expect(driftOf(today(20, 1), week)).toHaveLength(1);
    expect(driftOf(today(20, 17), week)).toEqual([]);
  });
  it("says nothing from too few listings, and says when a source goes silent", () => {
    expect(driftOf(today(9, 0), week)).toEqual([]);
    expect(driftOf(today(20, 0), { "site-a": [day("2026-12-26", 15, 15)] })).toEqual([]);
    expect(driftOf({}, week)).toMatchObject([{ kind: "silent", field: null }]);
  });
  it("counts a listing once, and only the day's", () => {
    const r = rows(3, 0);
    expect(countDay([...r, ...r, { ...r[0], url: "https://a.example/old", firstSeen: "2026-12-20T00:00:00Z" }], NOW)["site-a"].n).toBe(3);
  });
  it("known pages read right today; one read wrong, or a reader that throws, is an alarm for every source", () => {
    expect(selfTest()).toEqual([]);
    expect(selfTest([{ ...KNOWN_PAGES[0], ok: () => { throw new Error("x"); } }])).toMatchObject([{ source: "*", kind: "known-page", field: "miles" }]);
  });
});

describe("quarantine", () => {
  const alarms = driftOf(today(20, 1), week);
  const q = quarantineAfter([], alarms, today(20, 1), week, NOW);
  it("covers the day that raised it, stays while it lasts, lifts when the source reads well again", () => {
    expect(q).toMatchObject([{ source: "site-a", field: "history", since: "2026-12-26T17:00:00.000Z" }]);
    const days = daysAfter(week, today(20, 1), q);
    expect(days["site-a"].at(-1)).toMatchObject({ off: true });
    const next = (h: number, n = 20) => ({ "site-a": day("2026-12-28", n, h) });
    const later = new Date("2026-12-28T17:00:00Z");
    expect(quarantineAfter(q, driftOf(next(2), days), next(2), days, later)).toEqual(q);
    // Half as good isn't well, and a quiet day proves nothing.
    expect(quarantineAfter(q, [], next(11), days, later)).toEqual(q);
    expect(quarantineAfter(q, [], next(4, 4), days, later)).toEqual(q);
    expect(quarantineAfter(q, [], next(18), days, later)).toEqual([]);
  });
  it("a broken fortnight never becomes the new normal", () => {
    let days = week, quarantine = q;
    for (let k = 27; k < 31; k++) {
      const t = { "site-a": day(`2026-12-${k}`, 20, 0) };
      quarantine = quarantineAfter(quarantine, driftOf(t, days), t, days, new Date(`2026-12-${k}T17:00:00Z`));
      days = daysAfter(days, t, quarantine);
    }
    expect(quarantine).toHaveLength(1);
    expect(driftOf({ "site-a": day("2026-12-31", 20, 0) }, days)).toHaveLength(1);
  });
  it("what the reader said since is not known; its bad news and older readings stay, and the stored row isn't changed", () => {
    const good = { ...auditCar({ facts: null, car: { cleanTitle: true, history: report({ channel: "history-section" }) } }), source: "site-a" };
    const before = JSON.stringify(good);
    expect(setAside(good, q).car).toMatchObject({ cleanTitle: null, history: { unread: true, provider: "AutoCheck" } });
    expect(setAside(good, q).car.history!.accidents).toBeUndefined();
    expect(JSON.stringify(good)).toBe(before);
    const hurt = { ...good, car: { ...good.car, history: report({ accidents: 2, channel: "history-section" }) } };
    expect(setAside(hurt, q).car.history).toMatchObject({ accidents: 2 });
    expect(setAside(hurt, q).car.history!.title).toBeUndefined();
    const inside = { ...good, car: { ...good.car, history: report({ channel: "history-section" }, { auctions: [{ date: "2022-01-01", sold: true }], serviceGap: "declined", damageDates: ["2020-02-02"] }) } };
    expect(setAside(inside, q).car.history).toMatchObject({ detail: { auctions: [{ sold: true }], serviceGap: "declined", damageDates: ["2020-02-02"] } });
    expect(setAside(inside, q).car.history).not.toHaveProperty("detail.service");
    expect(setAside({ ...good, lastSeen: "2026-12-25T00:00:00.000Z" }, q).car.history!.accidents).toBe(0);
    expect(setAside({ ...good, source: "site-b" }, q)).toMatchObject({ source: "site-b", car: { cleanTitle: true } });
  });
});

it("days a reader was broken never become what's normal", () => {
  const broken = ["22", "23", "24", "25", "26"].map((d) => ({ ...day(`2026-12-${d}`, 40, 1), off: true as const }));
  const days: Days = { "site-a": [day("2026-12-20", 20, 18), day("2026-12-21", 20, 18), ...broken] };
  expect(driftOf(today(20, 1), days)).toMatchObject([{ source: "site-a", kind: "fewer-fields", field: "history" }]);
});
