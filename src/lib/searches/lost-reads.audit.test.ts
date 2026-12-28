/** Well-priced cars the searches stopped showing are opened again (lib/searches/listed-plan `lostReads`, 2026-12-27). Every car here is made up. */
import { describe, expect, it } from "vitest";
import { listedKey, ledgerOf } from "./listed";
import { LOST_READS, lostReads, recheckPlan } from "./listed-plan";
import type { Reviewed } from "./review";

const NOW = new Date("2026-12-27T18:00:00Z");
const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
const url = (id: number) => `https://www.cargurus.com/details/${id}`;
const lost = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, searchId: 1, url: url(id), vin: V(id), price: 12_000, cost: 12_000, below: 2_000 - id * 10, typical: 14_000, tier: "good", stop: false, titleRisk: false, maybeSold: true, flags: [], alsoOn: [], source: "cargurus.com",
    lastSeen: "2026-12-20T12:00:00Z", firstSeen: "2026-12-10T12:00:00Z", prices: [], research: null, track: null,
    ...o,
    car: { vin: V(id), year: 2016, make: "Toyota", model: "Camry", miles: 90_000, hybrid: true, accident: null, seller: "dealer", feesIncluded: true, ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const board = (...reviewed: Reviewed[]) => [{ search: { id: 7, name: "Camry" }, reviewed }];
const urls = (xs: { url: string }[]) => xs.map((x) => x.url);

describe("a well-priced car the searches stopped showing", () => {
  it("has its page read for its search: Great first, then the best priced, a few a run", () => {
    const b = board(lost(1), lost(2), lost(3, { tier: "great" }), lost(4));
    expect(lostReads(b)[0]).toEqual({ url: url(3), expect: { year: 2016, model: "Camry", vin: V(3) }, search: 7, read: "page" });
    expect(urls(recheckPlan(b, new Map(), 6, NOW))).toEqual([url(3), url(1)]);
    expect(LOST_READS).toBe(2);
  });
  it("isn't opened when something already speaks against it, or it's still listed elsewhere", () => {
    const no = [
      lost(1, { tier: "fair" }), lost(2, { stop: true }), lost(3, { titleRisk: true }), lost(4, { vin: null, car: { vin: null } }), lost(5, { car: { accident: "reported" } }), lost(6, { car: { titleBranded: true } }),
      lost(7, { gone: { at: "2026-12-26T12:00:00Z", why: "sold" } as never }), lost(8, { url: "https://www.facebook.com/marketplace/item/123456" }), lost(9, { track: { status: "passed" } as never }),
    ];
    expect(lostReads(board(...no))).toEqual([]);
    expect(lostReads(board(lost(1), lost(2, { vin: V(1), car: { vin: V(1) }, maybeSold: false })))).toEqual([]);
  });
  it("opened in the last day, it leaves its place to the next one; taken down, it isn't opened again", () => {
    const e = (id: number, state: "unknown" | "listed" | "gone") => ({ key: listedKey(url(id)), url: url(id), state, at: "2026-12-27T12:00:00Z" });
    expect(urls(recheckPlan(board(lost(1), lost(2), lost(3), lost(4)), ledgerOf([[e(1, "listed"), e(2, "gone")]]), 6, NOW))).toEqual([url(3), url(4)]);
  });
});
