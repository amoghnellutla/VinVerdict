/** Ask about this car, for the planted faults: money before seeing the car is always warned about, and good news needs someone who said it. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { claimProblems } from "@/lib/ai/claims";
import { unbacked } from "@/lib/ai/risky";
import type { PageContext } from "@/lib/assistant/answers";
import { aiReply, answerFrom } from "@/lib/assistant/reply";
import { holdPass } from "@/lib/assistant/facts";
import { routeMessage } from "@/lib/assistant/route";
import { loadTold, saveTold } from "@/lib/assistant/store";

const cars = JSON.parse(readFileSync("src/lib/assistant/fixtures/ask-cars.json", "utf8")) as Record<string, PageContext>;

it("a holding fee gets the deposit warning, asked or told", () => {
  for (const q of ["is a holding fee normal", "they want a holding fee"]) expect(answerFrom(q, null, cars.fair).direct?.lead, q).toMatch(/^No: don't send a deposit/);
  expect(routeMessage("they want a holding fee", null)).toMatchObject({ kind: "said", asks: {} });
  expect(routeMessage("he wants an apple pay first", null)).toMatchObject({ kind: "said", asks: {} });
});
it("money that moves is warned about however it's worded", () => {
  for (const q of ["can i chime him 200 tonight", "dealer wants 500 to pull it off the lot", "seller wants a money order mailed"]) expect(answerFrom(q, null, cars.fair).direct?.lead, q).toMatch(/^No: don't send a deposit/);
});
it("only his own mechanic's result is recorded, and no problems found is a pass", () => {
  const result = (q: string) => { const r = routeMessage(q, null); return "facts" in r ? r.facts.filter((f) => f.kind === "inspection").map((f) => f.value) : []; };
  for (const q of ["the dealer's mechanic found nothing wrong", "he says a mechanic checked it, no issues", "seller says his mechanic found no issues", "i had it inspected by the dealer, no issues", "i had it inspected by a shop the seller picked, no issues"]) expect(result(q), q).toEqual([]);
  expect(result("my mechanic found no problems")).toEqual(["passed"]);
});
it("no wording records a clean inspection: it's held for a yes, and a problem isn't", () => {
  const held = (q: string) => { const r = routeMessage(q, null); return holdPass("facts" in r ? r.facts : []); };
  for (const q of ["my mechanic found no problems", "my mechanic said the dealer inspected it, no issues", "ppi passed", "they're asking 9500 and my mechanic said its fine"]) expect(held(q).now.filter((f) => f.kind === "inspection"), q).toEqual([]);
  expect(held("my mechanic found no problems").pass).toMatchObject({ value: "passed" });
  expect(held("my mechanic found worn brakes")).toMatchObject({ pass: null, now: [{ kind: "inspection", value: "issues" }] });
});
it("a clean inspection saved before the yes was asked for isn't brought back", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  const pass = { kind: "inspection", value: "passed", quote: "the dealer's mechanic found nothing wrong" } as const, price = { kind: "price", value: 9500, quote: "9500" } as const;
  saveTold("vv-told:x", [{ id: "a", label: "old", facts: [pass] }, { id: "b", label: "both", facts: [pass, price] }, { id: "c", label: "yes", facts: [{ ...pass, inPerson: true }] }, { id: "d", label: "bad", facts: [{ ...pass, value: "issues" }] }]);
  const back = loadTold("vv-told:x");
  vi.unstubAllGlobals();
  expect(back.map((t) => t.id)).toEqual(["b", "c", "d"]);
  expect(back[0].facts).toEqual([price]);
});
it("the whole car is never the AI's to judge", () => {
  for (const q of ["thoughts on this one?", "is this car ok", "good to go?"]) expect(answerFrom(q, null, cars.fair).direct, q).toMatchObject({ topic: "whole", ai: false });
  for (const s of ["The title can be trusted.", "There is little to worry about.", "The car looks solid."]) expect(unbacked(s, cars.fair.facts!, false), s).toBe(true);
});
it("on a car with something serious, the warning stands before anything an AI wrote", () => {
  for (const q of ["how is the paint", "does it have a spare key"]) expect(aiReply(["The paint looks original."], q, cars.bad).text, q).toMatch(/^An accident is reported/);
});
it("the ad's word is never turned into the truth", () => {
  for (const s of ["As the ad says, the car really has a clean title.", "The seller stated the title is clean, with no accidents on record.", "The seller says it is clean, which the title confirms.", "The ad says no accidents, and that is indeed so.", "The dealer says it has a clean title, in fact.", "The ad says the title is clean, as proven."]) expect(claimProblems(s, cars.fair.facts!), s).toContain("seller-word");
  for (const s of ["The ad says no accidents, but no report confirms it.", "The ad says the title is clean; it isn't on record yet.", "The ad says the title is clean, so far not confirmed."]) expect(claimProblems(s, cars.cheap.facts!), s).toEqual([]);
  expect(claimProblems("The ad says the title is clean, but no record confirms it.", cars.fair.facts!)).toEqual([]);
});
it("a clean title is the ad's word only where the ad is said to say it", () => {
  const facts = cars.fair.facts!;
  expect(claimProblems("The ad says the title is clean.", facts)).toEqual([]);
  for (const s of ["It is a clean title car from a dealer.", "The dealer has a clean title for this car.", "The ad says clean and the title is clean."]) expect(claimProblems(s, facts), s).toContain("seller-word");
});
