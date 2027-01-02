import { afterEach, describe, expect, it, vi } from "vitest";
import { keptFor } from "./kept";

describe("work kept between requests", () => {
  afterEach(() => { vi.useRealTimers(); });
  const counter = (answer: unknown = "a") => { let n = 0; return { make: async () => { n++; return answer; }, n: () => n }; };

  it("is done once while nothing changed, again when something did, and never shared between logins", async () => {
    const c = counter();
    await keptFor("one|amy", "s1", c.make, () => 60_000);
    await keptFor("one|amy", "s1", c.make, () => 60_000);
    expect(c.n()).toBe(1);
    await keptFor("one|amy", "s2", c.make, () => 60_000);
    expect(c.n()).toBe(2);
    await keptFor("one|ben", "s2", c.make, () => 60_000);
    expect(c.n()).toBe(3);
  });

  it("lets a running search add cars for two minutes, and never his own change", async () => {
    vi.useFakeTimers();
    const c = counter();
    await keptFor("soft", "his", c.make, () => 600_000, "cars 1");
    await keptFor("soft", "his", c.make, () => 600_000, "cars 2");
    expect(c.n()).toBe(1);
    vi.advanceTimersByTime(121_000);
    await keptFor("soft", "his", c.make, () => 600_000, "cars 2");
    expect(c.n()).toBe(2);
    await keptFor("soft", "his mark", c.make, () => 600_000, "cars 2");
    expect(c.n()).toBe(3);
  });

  it("is shared by two pages asking at once", async () => {
    const c = counter();
    await Promise.all([keptFor("two", "s", c.make, () => 60_000), keptFor("two", "s", c.make, () => 60_000)]);
    expect(c.n()).toBe(1);
  });

  it("is never kept when it isn't whole or failed, and runs out", async () => {
    const c = counter();
    await keptFor("three", "s", c.make, () => 0);
    await keptFor("three", "s", c.make, () => 0);
    expect(c.n()).toBe(2);
    await expect(keptFor("four", "s", async () => { throw new Error("down"); }, () => 60_000)).rejects.toThrow("down");
    expect(await keptFor("four", "s", async () => "up", () => 60_000)).toBe("up");
    vi.useFakeTimers();
    const d = counter();
    await keptFor("five", "s", d.make, () => 60_000);
    vi.advanceTimersByTime(61_000);
    await keptFor("five", "s", d.make, () => 60_000);
    expect(d.n()).toBe(2);
  });
});
