import { describe, expect, it } from "vitest";
import type { Reviewed } from "./review";
import { nextVisit, sinceLast } from "./since";

const NOW = new Date("2026-12-07T12:00:00Z");
const r = (id: number, o: Partial<Reviewed> & { firstSeen?: string }) =>
  ({ id, url: `https://x.example/${id}`, price: 15_000, car: { miss: null }, stop: false, maybeSold: false, tier: "fair", below: 0, prices: [], firstSeen: "2026-12-01T00:00:00Z", ...o }) as unknown as Reviewed;

describe("since your last look", () => {
  it("remembers the previous visit, and a reload within 30 minutes keeps it", () => {
    expect(nextVisit(null, NOW)).toEqual({ previous: null, current: NOW.toISOString() });
    const later = nextVisit({ previous: null, current: "2026-12-06T21:00:00Z" }, NOW);
    expect(later).toEqual({ previous: "2026-12-06T21:00:00Z", current: NOW.toISOString() });
    const reload = nextVisit(later, new Date(NOW.getTime() + 5 * 60_000));
    expect(reload).toEqual(later);
    expect(nextVisit({ current: "garbage" }, NOW).previous).toBeNull();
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
    expect(s.freshDeals.map((x) => x.id)).toEqual([2, 1]);
    expect(s.drops.map((d) => [d.r.id, d.amount])).toEqual([[5, 800]]);
  });
});
