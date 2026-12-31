/**
 * Auto.dev's national feed as a source for Auto search (Phase 4, 2026-12-31). Made-up cars. What it must hold to: a lead is never a
 * clean history, an accident is bad news, every page of the list gets its turn, no call past the free share, nothing without a VIN.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { feedModels, parseAutoDev } from "@/lib/deal/market";
import { DEEP_CHECK_CALLS, FEED_KEEPS_PER_DAY, feedAllowance, MONTHLY_LIMIT } from "@/lib/usage";
import { vinCheckDigit } from "@/lib/vin";
import type { SavedSearch } from "./match";
import { reviewFound } from "./review";
import type { FoundListing } from "./store";

type Page = { cars: ReturnType<typeof parseAutoDev>; total: number | null };
const st = vi.hoisted(() => ({ asked: [] as { page: number; newest: boolean }[], answer: (() => null) as unknown as (o: { page: number; newest: boolean }) => Page }));
vi.mock("@/lib/deal/client", () => ({
  FEED_PAGE: 20,
  fetchFeedPage: async (_: unknown, o: { page: number; newest: boolean }) => { st.asked.push(o); return st.answer(o); },
}));
import { FEED_CALLS, FEED_ROUND, feedNote, feedRows, feedRun, feedTurn } from "./feed-run";

const NOW = new Date("2027-01-05T12:30:00Z");
const V = (n: number) => { const v = `4T1BD1FK0FU${String(100_000 + n)}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const row = (n: number, o: { price?: number; miles?: number; year?: number; vdp?: string | null; vin?: string | null; history?: unknown; model?: string } = {}) => ({
  vin: o.vin === undefined ? V(n) : o.vin, vehicle: { year: o.year ?? 2015, make: "Toyota", model: o.model ?? "Camry Hybrid", trim: "LE", fuel: "Hybrid" },
  retailListing: { price: o.price ?? 9_500, miles: o.miles ?? 110_000, used: true, dealer: "Example Motors", city: "Dayton", state: "OH", vdp: o.vdp === undefined ? `https://dealer${n}.example.com/car/${n}` : o.vdp },
  history: o.history ?? null,
});
const cars = (...rows: unknown[]) => parseAutoDev({ data: rows });
const S = { id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000, maxMiles: null, maxPerYear: 15_000, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: "2027-01-05T06:00:00Z", lastCollectorRun: null, market: null } as unknown as SavedSearch;
const claim = async () => null;

beforeEach(() => { st.asked = []; st.answer = () => ({ cars: cars(row(1)), total: 240 }); });

describe("what the feed says", () => {
  it("an accident is kept as bad news; none, or no history, is never good news", () => {
    const [hurt, none, unsaid] = cars(row(1, { history: { accidents: true, accidentCount: 1 } }), row(2, { history: { accidents: false, accidentCount: 0, oneOwner: true } }), row(3));
    expect([hurt.accident, none.accident, unsaid.accident]).toEqual(["reported", null, null]);
    expect([hurt, none, unsaid].every((c) => c.cleanTitle === null && !c.oneOwner)).toBe(true);
  });
  it("a hybrid is asked for under both its names", () => {
    expect(feedModels("Camry", true)).toBe("Camry,Camry Hybrid");
    expect(feedModels("Accord Hybrid", true)).toBe("Accord,Accord Hybrid");
    expect([feedModels("Camry", false), feedModels("Camry", null)]).toEqual(["Camry", "Camry"]);
  });
  it("only cars the search wants, each once, with a VIN and a page of their own", () => {
    const rows = feedRows(cars(row(1), row(1, { price: 9_900 }), row(2, { vin: null }), row(3, { vdp: null }), row(4, { price: 25_000 }), row(5, { miles: 400_000 }), row(6, { year: 2009 })), S, NOW);
    expect(rows.map((r) => r.vin)).toEqual([V(1)]);
    expect(rows[0].source).toBe("dealer feed");
  });
});

describe("its turn", () => {
  it("every page of the round is read once in 20 runs, and the newest cars once a day", () => {
    const turns = Array.from({ length: FEED_ROUND }, (_, i) => feedTurn(new Date(NOW.getTime() + i * 6 * 3_600_000)));
    expect(new Set(turns.map((t) => t.page)).size).toBe(FEED_ROUND);
    expect(turns.filter((t) => t.newest)).toHaveLength(FEED_ROUND / 4);
  });
  it("a list shorter than the round reads one of its own pages instead of nothing, and never more calls than it asked for", async () => {
    st.answer = (o) => (o.page > 3 ? { cars: [], total: 50 } : { cars: cars(row(o.page)), total: 50 });
    for (let i = 0; i < FEED_ROUND; i++) {
      st.asked = [];
      const r = await feedRun(S, claim, new Date(NOW.getTime() + i * 6 * 3_600_000));
      expect(r.read).toBeGreaterThan(0);
      expect(st.asked.length).toBeLessThanOrEqual(FEED_CALLS);
    }
  });
  it("an empty list, a private-sellers search and an answer that failed do no harm", async () => {
    st.answer = () => ({ cars: [], total: 0 });
    expect(await feedRun(S, claim, NOW)).toMatchObject({ rows: [], read: 0, failed: false });
    st.asked = [];
    await feedRun({ ...S, seller: "private" }, claim, NOW);
    expect(st.asked).toEqual([]);
    st.answer = () => { throw new Error("HTTP 500"); };
    const r = await feedRun(S, claim, NOW);
    expect(feedNote(r, [], false)).toMatch(/didn't answer/);
  });
});

it("a slow answer never holds the run up: what came in time is kept", async () => {
  st.answer = (o) => (o.newest ? (new Promise(() => {}) as unknown as Page) : { cars: cars(row(1)), total: 240 });
  const midnight = new Date("2027-01-05T00:30:00Z");
  expect(feedTurn(midnight).newest).toBe(true);
  expect(await feedRun(S, claim, midnight, 60)).toMatchObject({ read: 1, failed: true, rows: [{ vin: V(1) }] });
});

describe("the free month", () => {
  const used = (autodev: number) => ({ marketcheck: 0, autodev, tavily: 0 });
  it("the deep checks' share is never read by the feed", () => {
    const first = new Date("2027-01-01T01:00:00Z"), last = new Date("2027-01-31T01:00:00Z");
    expect(feedAllowance({ used: used(0), now: first, calls: 3 })).toBeNull();
    const kept = 31 * FEED_KEEPS_PER_DAY * (DEEP_CHECK_CALLS.autodev ?? 0);
    expect(feedAllowance({ used: used(MONTHLY_LIMIT.autodev * 0.95 - kept - 3), now: first, calls: 3 })).toBeNull();
    expect(feedAllowance({ used: used(MONTHLY_LIMIT.autodev * 0.95 - kept - 2), now: first, calls: 3 })).toMatch(/kept for the deep checks/);
    expect(feedAllowance({ used: used(945), now: last, calls: 3 })).toMatch(/kept/);
  });
  it("a month of every run, three searches, fits", () => {
    let count = 0;
    for (let d = 0; d < 31; d++) for (let r = 0; r < 4; r++) for (let s = 0; s < 3; s++) {
      if (feedAllowance({ used: used(count), now: new Date(Date.UTC(2027, 0, d + 1, r * 6, 30)), calls: FEED_CALLS })) continue;
      count += r === 0 ? 3 : 2;
    }
    expect(count).toBeLessThanOrEqual(MONTHLY_LIMIT.autodev * 0.95);
  });
});

describe("on the board", () => {
  const found = (n: number, lastSeen: string, o: object = {}): FoundListing => {
    const r = feedRows(cars(row(n)), S, NOW)[0];
    return { id: n, searchId: 1, url: r.url, source: r.source, car: { ...r.car, ...o }, price: r.price, vin: r.vin, prices: [], firstSeen: "2027-01-01T00:00:00Z", lastSeen, track: null } as unknown as FoundListing;
  };
  it("a car the feed hasn't come round to again isn't called gone before its round is over, and is after", () => {
    const seen = (at: string) => reviewFound([found(1, at)], S, { vins: {}, sightings: [], now: NOW, lastDealerRun: S.lastDealerRun })[0].maybeSold;
    expect(seen("2027-01-01T00:00:00Z")).toBe(false);
    expect(seen("2026-12-29T00:00:00Z")).toBe(true);
  });
  it("the note counts what's new and the bad news, by name, and says when it's only counting", () => {
    const r = { rows: feedRows(cars(row(1, { history: { accidentCount: 2 } }), row(2), row(3)), S, NOW), read: 20, failed: false };
    const had = [{ url: "https://x.example.com/1", vin: V(1), car: { vin: V(1), accident: null } }, { url: "https://x.example.com/3", vin: V(3), car: { vin: V(3), accident: null } }];
    expect(feedNote(r, had, false)).toBe(`Dealer feed (Auto.dev, only counted for now): 20 read, 3 fit, 1 not seen before (2015 Camry Hybrid $9,500 ${V(2).slice(-6)}), an accident on record for 1 saved car.`);
  });
});
