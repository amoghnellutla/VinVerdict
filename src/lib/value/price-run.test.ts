import { beforeEach, describe, expect, it, vi } from "vitest";

// No real calls: every outside service is a stub, and the quota guard is controlled per test.
const quota = vi.hoisted(() => ({ blocked: null as string | null, asked: [] as unknown[] }));
const calls = vi.hoisted(() => ({ live: 0, history: 0, prices: 0, historyFails: false }));
type C = import("@/lib/meter").Claim;
vi.mock("@/lib/usage", () => ({
  quotaBlock: async (needs: unknown, o: unknown) => {
    quota.asked.push({ needs, o });
    return quota.blocked;
  },
}));
vi.mock("@/lib/live/client", () => ({
  lookupLiveListing: async (_: string, claim: C) => {
    calls.live++;
    await claim({ autodev: 1 });
    await claim({ marketcheck: 1 });
    return { listing: null, tried: ["Auto.dev", "MarketCheck"], failed: [] };
  },
}));
vi.mock("@/lib/history/client", () => ({
  fetchVinHistory: async () => {
    calls.history++;
    if (calls.historyFails) throw new Error("timeout");
    return [];
  },
}));
vi.mock("./client", () => ({
  fetchPriceSources: async (claim: C) => {
    calls.prices++;
    await claim({ marketcheck: 2, autodev: 1 });
    return { predicted: 15_000, sold: null, active: null, zip: "08540", failed: [] };
  },
  fetchPredicted: async () => 15_000,
}));

import { OWNER_CHECK_CALLS, serverPriceCheck } from "./price-run";

const car = { vin: "4T1BD1FK5GU123456", year: 2016, make: "Toyota", model: "Camry", trim: "XLE", miles: 90_000, zip: "08540" };

const counter = () => {
  const total: Record<string, number> = { marketcheck: 0, autodev: 0 };
  return { total, claim: async (c: Record<string, number | undefined>) => { for (const [p, n] of Object.entries(c)) total[p] += n ?? 0; return null; } };
};

describe("the price check from the server (the Auto search's deep check)", () => {
  beforeEach(() => {
    quota.blocked = null;
    quota.asked = [];
    Object.assign(calls, { live: 0, history: 0, prices: 0, historyFails: false });
    process.env.MARKETCHECK_API_KEY = "test";
  });

  it("asks the strict quota guard for a whole check first, and makes no call when it refuses", async () => {
    quota.blocked = "Can't confirm the free lookup quota right now";
    const { claim, total } = counter();
    const r = await serverPriceCheck(car, { strict: true, claim });
    expect(r).toEqual({ status: "error", message: "Can't confirm the free lookup quota right now" });
    expect(quota.asked).toEqual([{ needs: { ...OWNER_CHECK_CALLS }, o: { strict: true } }]);
    expect(calls).toMatchObject({ live: 0, history: 0, prices: 0 });
    expect(total).toEqual({ marketcheck: 0, autodev: 0 });
  });

  it("runs the same lookups as the page's button and counts every call", async () => {
    const { claim, total } = counter();
    const r = await serverPriceCheck(car, { strict: true, claim });
    expect(r.status).toBe("done");
    expect(calls).toMatchObject({ live: 1, history: 1, prices: 1 });
    // Live listing (Auto.dev + MarketCheck backup), history, price model, comps: never more than the guard was asked for.
    expect(total).toEqual({ ...OWNER_CHECK_CALLS });
  });

  it("a lookup that fails half way is counted all the same", async () => {
    calls.historyFails = true;
    const { claim, total } = counter();
    await serverPriceCheck(car, { strict: true, claim });
    expect(total).toEqual({ ...OWNER_CHECK_CALLS });
  });

  it("refused by the meter in the middle: the history isn't asked for", async () => {
    await serverPriceCheck(car, { strict: true, claim: async () => "used up" });
    expect(calls.history).toBe(0);
  });

  it("drops a ZIP that isn't a real US one", async () => {
    const r = await serverPriceCheck({ ...car, zip: "00000" }, { strict: true, claim: async () => null });
    expect(r.status === "done" && r.car?.year).toBe(2016);
  });
});
