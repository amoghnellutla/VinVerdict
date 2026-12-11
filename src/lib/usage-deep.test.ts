import { describe, expect, it, vi } from "vitest";

// The meter, stubbed: what Supabase answers is set per test.
const db = vi.hoisted(() => ({ total: null as { provider: string; calls: number }[] | null, guest: 0 as number | null }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (name: string) =>
      name === "api_usage_total" ? (db.total ? { data: db.total, error: null } : { data: null, error: { message: "no" } })
        : name === "guest_month_usage" ? (db.guest == null ? { data: null, error: { message: "no" } } : { data: db.guest, error: null })
          : { data: null, error: { message: "no" } },
  }),
}));

import { deepAllowance, deepBudget } from "./usage";

// Dec 11 of a 31-day month; three searches' daily dealer runs (3 MarketCheck calls each).
const now = new Date("2026-12-11T15:00:00Z");
const dealerPerDay = { marketcheck: 9 };

describe("deep checks spread over the rest of the month", () => {
  // MarketCheck: 475 usable; 21 days left (Dec 11 to 31, today included), 9 calls a day kept for the dealer searches.
  it("gives the day's even share of what's left", () => {
    // (475 - 120 - 189) / 21 days / 4 calls = 1.98: one deep check today.
    expect(deepAllowance({ used: { marketcheck: 120, autodev: 100, tavily: 0 }, now, dealerPerDay, today: 0 })).toEqual({ left: 1, why: null });
    // Less used, more a day: (475 - 40 - 189) / 21 / 4 = 2.9.
    expect(deepAllowance({ used: { marketcheck: 40, autodev: 100, tavily: 0 }, now, dealerPerDay, today: 0 }).left).toBe(2);
  });
  it("stops once today's share has run", () => {
    const r = deepAllowance({ used: { marketcheck: 120, autodev: 100, tavily: 0 }, now, dealerPerDay, today: 1 });
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/Today's share/);
  });
  it("waits when what's left is under one check a day", () => {
    // (475 - 250 - 189) / 21 / 4 = 0.43.
    const r = deepAllowance({ used: { marketcheck: 250, autodev: 100, tavily: 0 }, now, dealerPerDay, today: 0 });
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/under one deep check a day/);
  });
  it("keeps the dealer searches covered to the month's end", () => {
    expect(deepAllowance({ used: { marketcheck: 300, autodev: 100, tavily: 0 }, now, dealerPerDay, today: 0 }).why).toMatch(/kept for the daily dealer searches/);
    const end = new Date("2026-12-31T12:00:00Z");
    expect(deepAllowance({ used: { marketcheck: 460, autodev: 100, tavily: 0 }, now: end, dealerPerDay, today: 0 }).left).toBe(1);
    expect(deepAllowance({ used: { marketcheck: 465, autodev: 100, tavily: 0 }, now: end, dealerPerDay, today: 0 }).left).toBe(0);
  });
  it("is bound by Auto.dev too", () => {
    expect(deepAllowance({ used: { marketcheck: 0, autodev: 949, tavily: 0 }, now, dealerPerDay, today: 0 }).left).toBe(0);
  });
});

describe("the allowance from the meter", () => {
  it("counts every login and the demo visitors", async () => {
    db.total = [{ provider: "marketcheck", calls: 100 }, { provider: "autodev", calls: 100 }];
    db.guest = 10; // 20 more MarketCheck calls: 120 in all
    vi.useFakeTimers({ now, toFake: ["Date"] });
    expect(await deepBudget(dealerPerDay, 0)).toEqual({ left: 1, why: null });
    db.guest = 70; // 140 more: 240 used, (475 - 240 - 189) / 21 / 4 = 0.55: the visitors' checks count
    expect((await deepBudget(dealerPerDay, 0)).left).toBe(0);
    vi.useRealTimers();
  });
  it("runs none when the meter or the visitors' count can't be read", async () => {
    db.total = null;
    expect((await deepBudget(dealerPerDay, 0)).left).toBe(0);
    db.total = [];
    db.guest = null;
    const r = await deepBudget(dealerPerDay, 0);
    expect(r.left).toBe(0);
    expect(r.why).toMatch(/never risks a paid call/);
  });
});
