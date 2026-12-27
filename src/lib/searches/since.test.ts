import { describe, expect, it } from "vitest";
import type { Reviewed } from "./review";
import { nextVisit, sinceLast } from "./since";

const NOW = new Date("2026-12-07T12:00:00Z");
const r = (id: number, o: Partial<Reviewed> & { firstSeen?: string }) =>
  ({ id, url: `https://x.example/${id}`, price: 15_000, car: { miss: null }, stop: false, maybeSold: false, tier: "fair", below: 0, prices: [], firstSeen: "2026-12-01T00:00:00Z", ...o }) as unknown as Reviewed;

describe("since your last look", () => {
  it("remembers the previous visit; reloads during a visit keep it, however long the visit lasts", () => {
    expect(nextVisit(null, NOW)).toEqual({ previous: null, seen: NOW.toISOString() });
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
    const v1 = nextVisit({ previous: null, seen: "2026-12-06T21:00:00Z" }, NOW);
    expect(v1).toEqual({ previous: "2026-12-06T21:00:00Z", seen: NOW.toISOString() });
    // Reloads at +20 and +35 minutes: still the same visit (each within 30 minutes of the last load).
    const v2 = nextVisit(v1, at(20));
    const v3 = nextVisit(v2, at(35));
    expect(v3.previous).toBe("2026-12-06T21:00:00Z");
    // Back after an hour away: the last look is the latest load of the visit before.
    expect(nextVisit(v3, at(100)).previous).toBe(at(35).toISOString());
    // The older stored form still works; garbage starts fresh.
    expect(nextVisit({ previous: null, current: "2026-12-06T21:00:00Z" }, NOW).previous).toBe("2026-12-06T21:00:00Z");
    expect(nextVisit({ seen: "garbage" }, NOW).previous).toBeNull();
  });
  it("names new good deals and price drops after the last look, not before", () => {
    const since = "2026-12-06T21:00:00Z";
    const list = [
      r(1, { firstSeen: "2026-12-07T02:00:00Z", tier: "good", below: 1_000 }),
      r(2, { firstSeen: "2026-12-07T03:00:00Z", tier: "great", below: 3_000 }),
      r(3, { firstSeen: "2026-12-07T03:00:00Z", tier: "overpay" }),
      r(4, { firstSeen: "2026-12-07T03:00:00Z", tier: "great", stop: true }),
      r(5, { price: 14_200, prices: [{ p: 15_000, at: "2026-12-01T00:00:00Z" }, { p: 14_200, at: "2026-12-07T06:00:00Z" }] }),
      r(6, { price: 14_000, prices: [{ p: 14_900, at: "2026-12-01T00:00:00Z" }, { p: 14_000, at: "2026-12-05T00:00:00Z" }] }), // dropped before the last look
      r(7, { price: 13_000, maybeSold: true, prices: [{ p: 14_000, at: "2026-12-01T00:00:00Z" }, { p: 13_000, at: "2026-12-07T06:00:00Z" }] }),
    ];
    const s = sinceLast(list, since);
    expect(s.fresh.map((x) => x.id)).toEqual([1, 2, 3]);
    expect(s.freshDeals).toEqual([]); // a price label alone is never a deal
    expect(sinceLast(list, since, (x) => x.id !== 1).freshDeals.map((x) => x.id)).toEqual([2]);
    expect(sinceLast(list, since, () => true).freshDeals.map((x) => x.id)).toEqual([2, 1]);
    expect(s.drops.map((d) => [d.r.id, d.amount])).toEqual([[5, 800]]);
  });
});
