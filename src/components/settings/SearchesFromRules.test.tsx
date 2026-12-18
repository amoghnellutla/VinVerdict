import { describe, expect, it } from "vitest";
import type { RulesPlanState } from "@/app/actions/searches";
import { planFromRules } from "./SearchesFromRules";

// Found by the click-coverage ledger (tools/click_ledger.py): with the request dropped, the click replaced the whole
// Settings page with "This page couldn't load".
describe("Settings → Searches from My rules, when the server can't be reached", () => {
  it("answers with a message instead of throwing", async () => {
    const dropped = async (): Promise<RulesPlanState> => {
      throw new TypeError("Failed to fetch");
    };
    await expect(planFromRules(false, dropped)).resolves.toEqual({ ok: false, message: "Couldn't reach VinVerdict. Check your connection and try again." });
  });

  it("passes the server's answer through, and which step was asked for", async () => {
    const seen: boolean[] = [];
    const plan: RulesPlanState = { ok: true, done: false, create: ["Toyota Camry 2015+"], pause: [], keep: [] };
    const server = async (apply: boolean) => {
      seen.push(apply);
      return plan;
    };
    await expect(planFromRules(true, server)).resolves.toBe(plan);
    expect(seen).toEqual([true]);
  });
});
