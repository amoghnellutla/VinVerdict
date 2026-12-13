import { describe, expect, it } from "vitest";
import { parseAsk, readStatus } from "./status";

const now = new Date("2026-12-13T06:00:00Z");
const T = 1_797_141_600; // 2026-12-13 06:00 UTC

describe("Your PC: what the agent said, read safely", () => {
  it("a PC heard from in the last 90 seconds is on, with its run times", () => {
    const s = readStatus({ seen_at: "2026-12-13T05:59:40Z", status: { v: "1.0.0", running: true, runSince: T - 300, next: T + 3 * 3600, upcoming: T + 4 * 3600, holdUntil: T + 4 * 3600, lastRun: T - 4 * 3600 } }, now)!;
    expect(s).toMatchObject({ online: true, running: true, runSince: T - 300, next: T + 10_800, upcoming: T + 14_400, holdUntil: T + 14_400, skip: false, lastRun: T - 14_400, version: "1.0.0", fast: null, problem: null });
  });
  it("a PC silent for longer is off, and a run it said was going isn't claimed", () => {
    const s = readStatus({ seen_at: "2026-12-13T05:50:00Z", status: { running: true } }, now)!;
    expect(s.online).toBe(false);
    expect(s.running).toBe(false);
  });
  it("odd values from the PC are dropped, never shown", () => {
    const s = readStatus({ seen_at: "2026-12-13T05:59:50Z", status: { running: "yes", next: "soon", upcoming: 1e20, lastRun: -5, problem: "x".repeat(500), fast: { on: 1, every: 9999, lastNew: -3 } } }, now)!;
    expect(s).toMatchObject({ running: false, next: null, upcoming: null, lastRun: null, fast: { on: false, every: 10, lastAt: null, lastNew: 0 } });
    expect(s.problem).toHaveLength(200);
    expect(readStatus({ seen_at: "not a date", status: {} }, now)).toBeNull();
    expect(readStatus(null, now)).toBeNull();
    expect(readStatus({ seen_at: "2026-12-13T05:59:50Z", status: null }, now)?.online).toBe(true);
  });
});

describe("what the phone may ask the PC", () => {
  it("only the known requests, and a snooze of 1 or 2 hours", () => {
    expect(parseAsk({ kind: "run" })).toEqual({ kind: "run" });
    expect(parseAsk({ kind: "snooze", minutes: 120 })).toEqual({ kind: "snooze", minutes: 120 });
    expect(parseAsk({ kind: "skip", extra: "rm -rf" })).toEqual({ kind: "skip" });
    for (const bad of [{ kind: "snooze", minutes: 5 }, { kind: "snooze", minutes: "60" }, { kind: "read" }, { kind: "exec" }, {}, null, "run"]) expect(parseAsk(bad)).toBeNull();
  });
});
