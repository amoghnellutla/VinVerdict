import { describe, expect, it } from "vitest";
import raw from "./nationwide-sedan.v1.json";
import { NATIONWIDE_SEDAN, isProfileSearch, parsePolicy, policyFor, policyRev, profileSearchInput } from "./policy";
import { readSearchForm } from "@/lib/searches/match";

describe("the buyer policy", () => {
  it("is the one versioned file, whole", () => {
    expect(parsePolicy(raw)).toEqual(raw);
    expect(policyRev(NATIONWIDE_SEDAN)).toBe("nationwide-sedan@1");
    expect(Object.isFrozen(NATIONWIDE_SEDAN)).toBe(true);
  });
  it.each(Object.keys(raw))("without %s it isn't a policy", (k) => {
    const p: Record<string, unknown> = { ...raw };
    delete p[k];
    expect(parsePolicy(p)).toBeNull();
  });
  it.each([{ automationSpendUsdPerMonth: 1 }, { paidReport: "auto" }, { sellerContact: "send" }, { epaCombinedMpgMin: 29.5 }, { bodyStyles: [] }, { ranking: ["price"] }, { excludeUses: ["rental", "rental"] }, { priorOwnersMax: -1 }])("refuses %o", (x) => {
    expect(parsePolicy({ ...raw, ...x })).toBeNull();
  });
  it("is on only while the owner's marker search is active", () => {
    const row = { ...profileSearchInput("08540"), active: true };
    expect(policyFor([row])).toBe(NATIONWIDE_SEDAN);
    expect(policyFor([{ ...row, active: false }])).toBeNull();
    expect(policyFor([{ make: "Toyota", model: "Camry", active: true }])).toBeNull();
    expect(policyFor([])).toBeNull();
    expect(isProfileSearch({ make: "any", model: "nationwide sedan" })).toBe(true);
  });
  it("its row passes the table's own limits", () => {
    const i = profileSearchInput(null);
    expect(i.make).toMatch(/^[A-Za-z][A-Za-z -]{1,39}$/);
    expect(i.model).toMatch(/^[A-Za-z0-9][A-Za-z0-9 .-]{0,59}$/);
    expect(i.maxYear - i.minYear).toBeLessThanOrEqual(15);
    expect(readSearchForm((k) => ({ make: i.make, model: i.model, minYear: "2010", maxYear: "2025" })[k] ?? null, new Date("2026-12-28")).ok).toBe(true);
  });
});
