import { describe, expect, it, vi } from "vitest";

// The meter, stubbed: what Supabase answers is set per test. No MarketCheck or Auto.dev call is ever made.
const db = vi.hoisted(() => ({ total: null as { provider: string; calls: number }[] | null, guest: 0 as number | null }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (name: string) =>
      name === "api_usage_total" ? (db.total ? { data: db.total, error: null } : { data: null, error: { message: "no" } })
        : name === "guest_month_usage" ? (db.guest == null ? { data: null, error: { message: "no" } } : { data: db.guest, error: null })
          : { data: null, error: { message: "no" } },
  }),
}));

import { DEEP_CHECK_CALLS, DEEP_KEPT_PER_DAY, dealerAllowance, dealerBlock, deepAllowance, deepBudget, deepGate, MONTHLY_LIMIT, type Provider } from "./usage";

// Dec 11 of a 31-day month: 21 days left, today included. MarketCheck: 475 usable under the 5% margin.
const now = new Date("2026-12-11T15:00:00Z");
const meter = (marketcheck: number, autodev = 100): Record<Provider, number> => ({ marketcheck, autodev, tavily: 0 });

describe("deep checks come first, spread over the rest of the month", () => {
  it("gives the day's even share of what's left, with nothing held back for the dealer searches", () => {
    // (475 - 120) / 21 days / 4 calls = 4.2: four deep checks today.
    const r = deepAllowance({ used: meter(120), now, today: 0 });
    expect(r).toMatchObject({ left: 4, why: null });
    // The run log says how many and why, with the numbers.
    expect(r.note).toBe("Deep checks today: 4 (0 run, 4 left). 355 of this month's free MarketCheck lookups were left under the 5% margin before today's deep checks, spread over 21 days (today included) at 4 a check; deep checks come before the dealer searches.");
  });
  it("stops once today's share has run", () => {
    // Four run today (16 calls, in the meter): the share still reads (475 - 136 + 16) / 21 / 4 = 4.2.
    const r = deepAllowance({ used: meter(136), now, today: 4 });
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/Today's 4 deep checks from the free MarketCheck lookups have run; more tomorrow/);
    expect(r.note).toMatch(/Deep checks today: 4 \(4 run, 0 left\)/);
  });
  it("waits when what's left is under one check a day", () => {
    // (475 - 400) / 21 / 4 = 0.89.
    const r = deepAllowance({ used: meter(400), now, today: 0 });
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/The 75 free MarketCheck lookups left this month, spread over 21 days, are under one deep check a day/);
  });
  it("says used up when not even one check is left, and never goes past the 5% margin", () => {
    const r = deepAllowance({ used: meter(473), now: new Date("2026-12-31T12:00:00Z"), today: 0 });
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/used up \(2 left under the 5% margin, a deep check needs 4\)/);
    expect(deepAllowance({ used: meter(500), now, today: 0 }).left).toBe(0);
  });
  it("is bound by Auto.dev too", () => {
    const r = deepAllowance({ used: meter(0, 949), now, today: 0 });
    expect(r.left).toBe(0);
    expect(r.note).toMatch(/Auto\.dev/);
  });
});

describe("dealer searches run with what the deep checks leave", () => {
  // Dec 11: 21 days x 2 deep checks x 4 MarketCheck = 168 kept; 475 - 168 = 307 for everything else.
  it("runs while the month's count plus its calls stays inside the dealer room", () => {
    expect(dealerAllowance({ used: meter(304), now, calls: 3 })).toBeNull();
    expect(dealerAllowance({ used: meter(305), now, calls: 3 })).toBe(
      "Kept for deep checks: 168 of this month's free MarketCheck lookups are held for 2 deep checks a day over the 21 days left, and 305 are used, so 2 are left for dealer searches (this one needs 3).",
    );
    // The last day keeps one day's 8.
    const end = new Date("2026-12-31T12:00:00Z");
    expect(dealerAllowance({ used: meter(464), now: end, calls: 3 })).toBeNull();
    expect(dealerAllowance({ used: meter(465), now: end, calls: 3 })).toMatch(/held for 2 deep checks a day over the 1 day left/);
  });
  it("never starves the deep checks: at the dealer line, the deep share is still the kept number a day", () => {
    for (let d = 1; d <= 31; d++) {
      const day = new Date(Date.UTC(2026, 11, d, 12));
      const daysLeft = 31 - d + 1;
      const line = MONTHLY_LIMIT.marketcheck * 0.95 - DEEP_CHECK_CALLS.marketcheck! * DEEP_KEPT_PER_DAY * daysLeft;
      expect(dealerAllowance({ used: meter(line - 3), now: day, calls: 3 })).toBeNull();
      expect(dealerAllowance({ used: meter(line - 2), now: day, calls: 3 })).not.toBeNull();
      expect(deepAllowance({ used: meter(line), now: day, today: 0 }).left).toBeGreaterThanOrEqual(DEEP_KEPT_PER_DAY);
    }
  });
  it("a whole month, dealer searches first each day as the collector runs them: deep checks every day, inside the free quota", () => {
    // Each day: every search's dealer run (3 MarketCheck calls) if it fits, then deep checks while there are best cars.
    const month = (searches: number, cars: number) => {
      const used = meter(0, 0);
      let deep = 0;
      let dealer = 0;
      let minDeep = Infinity;
      for (let d = 1; d <= 31; d++) {
        const day = new Date(Date.UTC(2026, 11, d, 12));
        for (let s = 0; s < searches; s++) {
          if (dealerAllowance({ used, now: day, calls: 3 })) continue;
          used.marketcheck += 3;
          dealer++;
        }
        let today = 0;
        while (today < cars && deepAllowance({ used, now: day, today }).left > 0) {
          used.marketcheck += 4;
          used.autodev += 2;
          today++;
        }
        deep += today;
        minDeep = Math.min(minDeep, today);
      }
      return { deep, dealer, minDeep, used };
    };
    // Two searches and two best cars a day: both fit all month (31 x 6 + 31 x 8 = 434).
    expect(month(2, 2)).toMatchObject({ deep: 62, dealer: 62, minDeep: 2, used: { marketcheck: 434, autodev: 124 } });
    // Three searches (9 a day) with three best cars a day: the deep checks keep their share, the dealer searches give way.
    const busy = month(3, 3);
    expect(busy.minDeep).toBeGreaterThanOrEqual(DEEP_KEPT_PER_DAY);
    expect(busy.dealer).toBeLessThan(93);
    expect(busy.used.marketcheck).toBeLessThanOrEqual(475);
  });
});

describe("the allowances from the meter", () => {
  it("counts every login and the demo visitors", async () => {
    db.total = [{ provider: "marketcheck", calls: 100 }, { provider: "autodev", calls: 100 }];
    db.guest = 10; // 20 more MarketCheck calls: 120 in all
    vi.useFakeTimers({ now, toFake: ["Date"] });
    expect(await deepBudget(0)).toMatchObject({ left: 4, why: null });
    db.guest = 70; // 140 more: 240 used, (475 - 240) / 21 / 4 = 2.8: the visitors' checks count
    expect((await deepBudget(0)).left).toBe(2);
    // The dealer room: 307 - 240 = 67.
    expect(await dealerBlock(3, { strict: true })).toBeNull();
    db.guest = 103; // 306 used: 1 left for dealer searches
    expect(await dealerBlock(3, { strict: true })).toMatch(/^Kept for deep checks/);
    // Past the 95% line, quotaBlock's own refusal comes first.
    db.total = [{ provider: "marketcheck", calls: 474 }];
    db.guest = 0;
    expect(await dealerBlock(3)).toMatch(/free MarketCheck lookups are used up/);
    vi.useRealTimers();
  });
  it("runs none when the meter or the visitors' count can't be read", async () => {
    db.total = null;
    db.guest = 0;
    expect((await deepBudget(0)).left).toBe(0);
    expect(await dealerBlock(1, { strict: true })).toMatch(/never risks a paid call/);
    db.total = [];
    db.guest = null;
    const r = await deepBudget(0);
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/never risks a paid call/);
    expect(r.note).toMatch(/never risks a paid call/);
    expect(await dealerBlock(1)).toMatch(/never risks a paid call/);
  });
});

// R14: past the day's share, the month's quota or a meter that can't be read, a free report says why it isn't priced.
describe("the next deep check: paid, free or none", () => {
  it("inside the day's share: the paid check", () => {
    expect(deepGate({ left: 1, why: null }, 0, 0, 2)).toEqual({ run: "paid" });
  });
  it("the month used up on the 31st: a free report that says so, never 'today's priced check has run'", () => {
    const b = deepAllowance({ used: meter(475), now: new Date("2026-12-31T23:30:00Z"), today: 0 });
    expect(b.left).toBe(0);
    const g = deepGate(b, 0, 0, 2);
    expect(g.run).toBe("free");
    expect(g.noPrice).toMatch(/used up/);
    expect(g.noPrice).not.toMatch(/today's priced/);
  });
  it("an unreadable meter: a free report that says so", () => {
    expect(deepGate({ left: 0, why: "Can't read the free lookup meter right now, so no deep check runs (VinVerdict never risks a paid call)." }, 1, 1, 2).noPrice).toMatch(/Can't read the free lookup meter/);
  });
  it("the day's free reports used (a restart re-sends the same counts): none", () => {
    expect(deepGate({ left: 0, why: "x" }, 3, 1, 2)).toEqual({ run: "none" });
    expect(deepGate({ left: 0, why: "x" }, 3, 1, 2)).toEqual({ run: "none" });
  });
});
