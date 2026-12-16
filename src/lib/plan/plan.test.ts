import { describe, expect, it } from "vitest";
import { isOwner, overPassCap, ownerIdsFrom, PASS_MONTHLY_CAP, planFrom } from "./plan";

const A = "11111111-2222-4333-8444-555555555555";
const B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("who is the owner (accounts for everyone, Phase 1)", () => {
  it("OWNER_USER_IDS first, else RESEARCH_USER_IDS (which already lists the owner); quotes, spaces and junk ignored", () => {
    expect(ownerIdsFrom(`"${A}", ${B.toUpperCase()}`, undefined)).toEqual([A, B]);
    expect(ownerIdsFrom(undefined, A)).toEqual([A]);
    expect(ownerIdsFrom("  ", A)).toEqual([A]);
    expect(ownerIdsFrom(B, A)).toEqual([B]);
    // Nothing set, or nothing well-formed: no owner at all (fails closed).
    expect(ownerIdsFrom(undefined, undefined)).toEqual([]);
    expect(ownerIdsFrom("amogh, 1234", undefined)).toEqual([]);
  });
});

describe("before and after sign-up opens", () => {
  it("every login is the owner until OPEN_SIGNUP=1 (accounts only exist when Amogh makes them); then only the listed ids", () => {
    expect(isOwner(B, {})).toBe(true);
    expect(isOwner(B, { open: "1", researchers: A })).toBe(false);
    expect(isOwner(A, { open: "1", researchers: A })).toBe(true);
    expect(isOwner(A.toUpperCase(), { open: "1", owners: A })).toBe(true);
    // Open with no owner listed: nobody is the owner (fails closed).
    expect(isOwner(A, { open: "1" })).toBe(false);
  });
});

describe("a Hunt Pass", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  it("is a pass until it ends; ended or missing is free", () => {
    expect(planFrom(new Date("2027-01-30T00:00:00Z"), now)).toBe("pass");
    expect(planFrom(new Date("2026-12-18T11:59:59Z"), now)).toBe("free");
    expect(planFrom(null, now)).toBe("free");
  });

  it("has a monthly cap of its own on paid lookups, and none for web research", () => {
    expect(overPassCap({ marketcheck: 30, autodev: 10 }, { marketcheck: 4, autodev: 2 })).toBeNull();
    expect(overPassCap({ marketcheck: 38 }, { marketcheck: 4 })).toMatch(/38 of 40 used/);
    expect(overPassCap({}, { tavily: 1 })).toBe("That lookup isn't part of the Hunt Pass.");
    expect(overPassCap({}, { marketcheck: 0 })).toBeNull();
    // Well under the shared free quota (500 MarketCheck, 1,000 Auto.dev a month).
    expect(PASS_MONTHLY_CAP.marketcheck).toBeLessThanOrEqual(50);
  });
});
