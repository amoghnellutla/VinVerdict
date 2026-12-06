import { afterEach, describe, expect, it, vi } from "vitest";
import { withinBudget } from "./budget";

describe("a slow outside service doesn't hold the page", () => {
  afterEach(() => vi.useRealTimers());
  it("gives the answer when it's in time, null when it's late or fails", async () => {
    vi.useFakeTimers();
    const fast = withinBudget(new Promise<number>((r) => setTimeout(() => r(7), 1_000)), 4_000);
    const slow = withinBudget(new Promise<number>((r) => setTimeout(() => r(9), 30_000)), 4_000);
    const failed = withinBudget(Promise.reject(new Error("504")), 4_000);
    await vi.advanceTimersByTimeAsync(4_001);
    await expect(fast).resolves.toBe(7);
    await expect(slow).resolves.toBeNull();
    await expect(failed).resolves.toBeNull();
  });
});
