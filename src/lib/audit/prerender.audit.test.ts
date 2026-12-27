/**
 * The home page is built ahead of time, and Next.js stops the build when that reads the clock. `next build` is the only
 * other thing that notices, so a reader that starts to ask what day it is fails here first (2026-12-26: it did).
 */
import { afterEach, expect, it, vi } from "vitest";
import { playData } from "@/lib/demo/play";

afterEach(() => void vi.unstubAllGlobals());

it("the home page's examples never read the clock", () => {
  const Real = Date;
  class NoClock extends Real {
    constructor(...a: unknown[]) {
      if (!a.length) throw new Error("read the clock while the home page is built");
      super(...(a as [number]));
    }
    static now(): number {
      throw new Error("read the clock while the home page is built");
    }
  }
  vi.stubGlobal("Date", NoClock);
  expect(() => new Date()).toThrow();
  expect(playData()).toBeTruthy();
});
