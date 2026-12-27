import { describe, expect, it } from "vitest";
import { DEEP_VALID_DAYS, deepState, type DeepDone } from "./deep-complete";

const NOW = new Date("2026-12-25T12:00:00Z");
const ALL: DeepDone = { priced: true, pageRead: true, pageAgrees: true, vinDecoded: true, milesAgree: true, photos: true, ai: true };
const deep = (over: object = {}) => ({ at: "2026-12-24T12:00:00Z", price: 12_000, decision: "strong" as const, report: { call: "buy-if" as const, saved: true }, by: "ai" as const, open: [] as string[], done: ALL, ...over });

describe("a deep check is complete only when every part really ran", () => {
  it("everything done, a week or less old, at this price or lower", () => {
    expect(deepState(deep(), 12_000, NOW).state).toBe("complete");
    expect(deepState(deep(), 11_500, NOW).state).toBe("complete");
  });
  it("no answer, or one from before the parts were recorded, is never complete", () => {
    expect(deepState(undefined, 12_000, NOW).state).toBe("none");
    expect(deepState(deep({ done: undefined }), 12_000, NOW).state).toBe("partial");
  });
  it.each(Object.keys(ALL) as (keyof DeepDone)[])("without %s it's incomplete, and says so", (k) => {
    const s = deepState(deep({ done: { ...ALL, [k]: false } }), 12_000, NOW);
    expect(s.state === "partial" && s.missing.length).toBe(1);
  });
  it("too old, undated, from the future, or the price went up: out of date", () => {
    const old = new Date(NOW.getTime() - DEEP_VALID_DAYS * 86_400_000).toISOString();
    for (const x of [deep({ at: old }), deep({ at: "" }), deep({ at: "2026-12-26T12:00:00Z" })]) expect(deepState(x, 12_000, NOW).state).toBe("outdated");
    expect(deepState(deep(), 12_001, NOW).state).toBe("outdated");
  });
  it("its own skip, or don't buy as listed, is against the car however complete", () => {
    for (const x of [deep({ decision: "skip" }), deep({ report: { call: "skip" } }), deep({ report: { call: "not-as-listed" } })]) expect(deepState(x, 12_000, NOW).state).toBe("against");
  });
});
