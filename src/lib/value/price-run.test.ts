import { beforeEach, describe, expect, it, vi } from "vitest";

// No real calls: every outside service is a stub, and the quota guard is controlled per test.
const quota = vi.hoisted(() => ({ blocked: null as string | null, asked: [] as unknown[] }));
const calls = vi.hoisted(() => ({ live: 0, history: 0, prices: 0 }));
vi.mock("@/lib/usage", () => ({
  quotaBlock: async (needs: unknown, o: unknown) => {
    quota.asked.push({ needs, o });
    return quota.blocked;
  },
}));
vi.mock("@/lib/live/client", () => ({
  lookupLiveListing: async () => {
    calls.live++;
    return { listing: null, tried: ["Auto.dev", "MarketCheck"], failed: [] };
  },
}));
vi.mock("@/lib/history/client", () => ({
  fetchVinHistory: async () => {
    calls.history++;
    return [];
  },
}));
vi.mock("./client", () => ({
  fetchPriceSources: async () => {
    calls.prices++;
    return { predicted: 15_000, sold: null, active: null, zip: "08540", failed: [] };
  },
  fetchPredicted: async () => 15_000,
}));

import { OWNER_CHECK_CALLS, serverPriceCheck } from "./price-run";

const car = { vin: "4T1BD1FK5GU123456", year: 2016, make: "Toyota", model: "Camry", trim: "XLE", miles: 90_000, zip: "08540" };

describe("the price check from the server (the Auto search's deep check)", () => {
  beforeEach(() => {
    quota.blocked = null;
    quota.asked = [];
    calls.live = calls.history = calls.prices = 0;
    process.env.MARKETCHECK_API_KEY = "test";
  });

  it("asks the strict quota guard for a whole check first, and makes no call when it refuses", async () => {
    quota.blocked = "Can't confirm the free lookup quota right now";
    const recorded: unknown[] = [];
    const r = await serverPriceCheck(car, { strict: true, record: async (c) => void recorded.push(c) });
    expect(r).toEqual({ status: "error", message: "Can't confirm the free lookup quota right now" });
    expect(quota.asked).toEqual([{ needs: { ...OWNER_CHECK_CALLS }, o: { strict: true } }]);
    expect(calls).toEqual({ live: 0, history: 0, prices: 0 });
    expect(recorded).toEqual([]);
  });

  it("runs the same lookups as the page's button and counts every call", async () => {
    const recorded: Record<string, number>[] = [];
    const r = await serverPriceCheck(car, { strict: true, record: async (c) => void recorded.push(c as Record<string, number>) });
    expect(r.status).toBe("done");
    expect(calls).toEqual({ live: 1, history: 1, prices: 1 });
    // Live listing (Auto.dev + MarketCheck backup), history, price model, comps: never more than the guard was asked for.
    expect(recorded).toEqual([{ autodev: 2, marketcheck: 4 }]);
    expect(recorded[0].marketcheck).toBeLessThanOrEqual(OWNER_CHECK_CALLS.marketcheck);
    expect(recorded[0].autodev).toBeLessThanOrEqual(OWNER_CHECK_CALLS.autodev);
  });

  it("drops a ZIP that isn't a real US one", async () => {
    const r = await serverPriceCheck({ ...car, zip: "00000" }, { strict: true, record: async () => {} });
    expect(r.status === "done" && r.car?.year).toBe(2016);
  });
});
