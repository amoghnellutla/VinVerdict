/**
 * AS-07: who may spend free quota, against a fake meter (no Supabase, no MarketCheck or Auto.dev call). The lines are
 * the documented ones (CLAUDE.md "Never spend money", lib/usage.ts): MarketCheck 500, Auto.dev 1,000, Tavily 1,000 a
 * month, 5% kept in reserve, so a call may bring the month to at most 475, 950 and 950; an unreadable meter refuses.
 * Run: npx vitest run src/lib/searches/replay
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The fake meter: this month's calls per provider (api_usage_total) and demo visitors' checks (guest_month_usage). */
const meter = { calls: { marketcheck: 0, autodev: 0, tavily: 0 } as Record<string, number>, guest: 0 as number | null, down: false, throws: false, full: false };
const db = {
  rpc: vi.fn(async (name: string, args?: { p_provider: string; p_calls: number }) => {
    // A real round trip: other claimants run while this one waits.
    await new Promise((r) => setTimeout(r, 1));
    if (meter.throws) throw new Error("network");
    if (name === "api_usage_total") return meter.down ? { data: null, error: { message: "down" } } : { data: Object.entries(meter.calls).map(([provider, calls]) => ({ provider, calls })), error: null };
    if (name === "guest_month_usage") return meter.guest == null ? { data: null, error: { message: "down" } } : { data: meter.guest, error: null };
    if (name === "add_api_usage") {
      if (meter.full) return { data: null, error: { message: "not stored" } };
      meter.calls[args!.p_provider] += args!.p_calls;
      return { data: null, error: null };
    }
    return { data: null, error: { message: "unknown" } };
  }),
  from: vi.fn(),
};
vi.mock("@/lib/supabase/server", () => ({ createSupabase: vi.fn(async () => db) }));

const { dealerAllowance, deepAllowance, MONTHLY_LIMIT, quotaBlock, claimUsage, collectorClaim, LAST_LINE } = await import("@/lib/usage");
const { metered } = await import("@/lib/meter");

beforeEach(() => {
  Object.assign(meter, { calls: { marketcheck: 0, autodev: 0, tavily: 0 }, guest: 0, down: false, throws: false, full: false });
});
const used = (mc: number, ad = 0, tv = 0) => Object.assign(meter.calls, { marketcheck: mc, autodev: ad, tavily: tv });

describe("AS-07: quotaBlock, each side of the 95% line", () => {
  it("MarketCheck: 471 used + a deep check's 4 is 475 (allowed); 472 + 4 is refused", async () => {
    expect(MONTHLY_LIMIT.marketcheck).toBe(500);
    used(471);
    expect(await quotaBlock({ marketcheck: 4 })).toBeNull();
    used(472);
    expect(await quotaBlock({ marketcheck: 4 })).toMatch(/free MarketCheck lookups are used up \(472 of 500\)/);
  });

  it("one call short and exactly at the line, for each provider", async () => {
    used(474, 949, 949);
    expect(await quotaBlock({ marketcheck: 1, autodev: 1, tavily: 1 })).toBeNull();
    used(475, 949, 949);
    expect(await quotaBlock({ marketcheck: 1 })).toMatch(/MarketCheck/);
    used(0, 950, 0);
    expect(await quotaBlock({ autodev: 1 })).toMatch(/Auto\.dev/);
    used(0, 0, 950);
    expect(await quotaBlock({ tavily: 1 })).toMatch(/Tavily/);
  });

  it("a step that needs nothing is never refused, even with the month used up", async () => {
    used(500, 1_000, 1_000);
    expect(await quotaBlock({ marketcheck: 0 })).toBeNull();
    expect(await quotaBlock({})).toBeNull();
  });

  it("demo visitors' checks count on top (2 MarketCheck + 2 Auto.dev each)", async () => {
    used(465);
    meter.guest = 3; // 465 + 6 + 4 = 475
    expect(await quotaBlock({ marketcheck: 4 })).toBeNull();
    meter.guest = 4; // 465 + 8 + 4 = 477
    expect(await quotaBlock({ marketcheck: 4 })).toMatch(/used up/);
  });

  it("an unreadable meter refuses (fails closed), and so does a thrown error", async () => {
    meter.down = true;
    expect(await quotaBlock({ marketcheck: 1 })).toMatch(/never risks a paid call/);
    meter.down = false;
    meter.throws = true;
    expect(await quotaBlock({ marketcheck: 1 })).toMatch(/never risks a paid call/);
  });

  it("an unreadable visitors' count refuses every MarketCheck or Auto.dev lookup, logged in or not (never counted as 0)", async () => {
    used(100);
    meter.guest = null;
    expect(await quotaBlock({ marketcheck: 1 }, { strict: true })).toMatch(/never risks a paid call/);
    // The owner's own price check (app/actions/price.ts), Search and the Hunt Pass path call it without `strict`:
    // CLAUDE.md "refuses a paid lookup when it can't read the meter" holds for them too.
    expect(await quotaBlock({ marketcheck: 4, autodev: 2 })).toMatch(/never risks a paid call/);
    expect(await quotaBlock({ autodev: 1 })).toMatch(/never risks a paid call/);
    // Visitors never use Tavily, so their count doesn't decide a web search (the meter itself still must be read).
    expect(await quotaBlock({ tavily: 1 })).toBeNull();
    meter.down = true;
    expect(await quotaBlock({ tavily: 1 })).toMatch(/never risks a paid call/);
  });
});

describe("AS-07: the month's turn, the deep-check share and the dealer room", () => {
  it("the last minute of December keeps the rest for one day; the first of January starts the new month spread over 31 days", () => {
    // Dec 31: 1 day left, 475 - 400 = 75 spare MarketCheck, 4 a check: 18 checks; Auto.dev (950 - 0) / 1 / 2 = 475.
    expect(deepAllowance({ used: { marketcheck: 400, autodev: 0, tavily: 0 }, now: new Date("2026-12-31T23:59:59Z"), today: 0 }).left).toBe(18);
    // Jan 1 (the meter is per month, so 0 used): 475 / 31 / 4 = 3.8: 3 a day.
    expect(deepAllowance({ used: { marketcheck: 0, autodev: 0, tavily: 0 }, now: new Date("2027-01-01T00:00:00Z"), today: 0 }).left).toBe(3);
    // February 2027 has 28 days: 475 / 28 / 4 = 4.2: 4.
    expect(deepAllowance({ used: { marketcheck: 0, autodev: 0, tavily: 0 }, now: new Date("2027-02-01T12:00:00Z"), today: 0 }).left).toBe(4);
  });

  it("deep checks come first: nothing is held back for the dealer searches, and today's checks come off the day's share", () => {
    // 17 days left on Dec 15: (475 - 100) / 17 / 4 = 5.5: 5 a day, 2 already run: 3.
    expect(deepAllowance({ used: { marketcheck: 100, autodev: 0, tavily: 0 }, now: new Date("2026-12-15T10:00:00Z"), today: 2 }).left).toBe(3);
    // The dealer searches wait instead: 17 x 2 deep checks x 4 = 136 kept, so they stop at 475 - 136 = 339.
    expect(dealerAllowance({ used: { marketcheck: 336, autodev: 0, tavily: 0 }, now: new Date("2026-12-15T10:00:00Z"), calls: 3 })).toBeNull();
    expect(dealerAllowance({ used: { marketcheck: 337, autodev: 0, tavily: 0 }, now: new Date("2026-12-15T10:00:00Z"), calls: 3 })).toMatch(/Kept for deep checks/);
  });
});

describe("AS-07: simultaneous claimants (check, then count each call before it's made)", () => {
  beforeEach(() => vi.stubEnv("MARKETCHECK_API_KEY", "test"));
  afterEach(() => vi.unstubAllEnvs());
  /** One claimant: asks, then makes its calls one by one, each counted first (lib/meter). How many went out. */
  const claimant = async (n: number) => {
    let made = 0;
    if (await quotaBlock({ marketcheck: n })) return made;
    for (let i = 0; i < n; i++) await metered(claimUsage, "marketcheck", async () => made++).catch(() => null);
    return made;
  };
  const together = async (k: number, n = 4) => (await Promise.all(Array.from({ length: k }, () => claimant(n)))).reduce((a, b) => a + b, 0);

  it("two deep checks at once at 471 both finish, inside the margin", async () => {
    used(471);
    expect(await together(2)).toBe(8);
  });

  it("one at a time, the second is refused", async () => {
    used(471);
    expect([await claimant(4), await claimant(4)]).toEqual([4, 0]);
  });

  it.each([8, 40, 120])("%i at once from 471 never make a call past the free limit", async (k) => {
    used(471);
    const made = await together(k);
    expect(471 + made).toBeLessThanOrEqual(MONTHLY_LIMIT.marketcheck * LAST_LINE);
    // A handful still gets its calls. A crowd in the same instant all see the full total, so all are refused: it errs on the safe side.
    if (k === 8) expect(made).toBeGreaterThan(0);
  });

  it("demo visitors' checks count here too", async () => {
    used(471);
    meter.guest = 2; // 475: nothing new starts
    expect(await together(3)).toBe(0);
  });

  it("a count that isn't stored, or a total that can't be read: no call", async () => {
    const call = vi.fn(async () => 1);
    meter.full = true;
    await expect(metered(claimUsage, "marketcheck", call)).rejects.toThrow(/so it wasn't made/);
    Object.assign(meter, { full: false, down: true });
    await expect(metered(claimUsage, "marketcheck", call)).rejects.toThrow(/so it wasn't made/);
    expect(call).not.toHaveBeenCalled();
  });

  it("a call that fails was counted", async () => {
    await expect(metered(claimUsage, "marketcheck", async () => { throw new Error("timeout"); })).rejects.toThrow("timeout");
    expect(meter.calls.marketcheck).toBe(1);
  });

  it("the PC collector's calls stop at the same line", async () => {
    used(490);
    const claim = collectorClaim(async (p, n) => { meter.calls[p] += n; return true; });
    expect(await claim({ marketcheck: 1 })).toMatch(/used up/);
    expect(await collectorClaim(async () => false)({ marketcheck: 1 })).toMatch(/so it wasn't made/);
  });
});
