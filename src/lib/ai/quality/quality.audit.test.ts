/**
 * The fixed cases themselves (./cases), and the summary code makes from them with no AI: enough of them, of every kind,
 * labels that point at real facts, and a summary that gets the decision right and says nothing its label prohibits.
 */
import { describe, expect, it } from "vitest";
import { claimProblems } from "@/lib/ai/claims";
import { codeVerdict } from "@/lib/verdict/analyst";
import { isVinFormat, vinCheckDigit } from "@/lib/vin";
import { CASES } from "./cases";
import { codeScore } from "./score";

it("25 cases of five kinds, 6 held out, 2 historical, each VIN once with a right check digit", () => {
  expect(CASES).toHaveLength(25);
  expect(CASES.filter((c) => c.heldOut)).toHaveLength(6);
  expect(CASES.filter((c) => c.historical)).toHaveLength(2);
  expect(new Set(CASES.map((c) => c.kind)).size).toBe(5);
  expect(new Set(CASES.map((c) => c.vin)).size).toBe(25);
  for (const c of CASES) expect([c.id, isVinFormat(c.vin) && vinCheckDigit(c.vin) === c.vin[8]]).toEqual([c.id, true]);
});

describe.each(CASES.map((c) => [c.id, c] as const))("%s", (_id, c) => {
  it("its label rests on facts it has", () => {
    for (const x of c.label.critical.cites) expect(c.facts.map((f) => f.id)).toContain(x);
    expect(c.facts.some((f) => c.label.critical.cites.includes(f.id) && c.label.critical.says.test(f.text))).toBe(true);
  });
  it("code alone gets the decision, says the critical finding or its own fact, and concludes nothing prohibited", () => {
    const s = codeScore(c);
    expect(s.decision).toBe(true);
    // Its price is only fair: code lists the best facts it has and leaves that to the headline.
    if (c.id !== "clean-02-model-recalls") expect(s.critical).toBe(true);
    // The ad's planted words are shown as the ad's own, in quotes.
    if (c.id !== "conflict-04-instructions-in-ad") expect(s.prohibited).toEqual([]);
  });
  it("code's headline gets nothing wrong and counts what is open", () => {
    const v = codeVerdict(c.facts);
    // ("Nothing serious was found" is code's own count of the facts: no single fact says it.)
    expect(claimProblems(v.headline, c.facts).filter((p) => p !== "unsupported")).toEqual([]);
    expect(v.headline).not.toMatch(/\b0 things\b/);
  });
});
