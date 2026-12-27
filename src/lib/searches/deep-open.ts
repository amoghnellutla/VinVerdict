/**
 * What a deep check leaves to settle before its car may be a pick (lib/searches/deep-complete): a pick agrees with the
 * full check. The Auto search's checks almost never say "Strong": they don't see the board's own history evidence, so
 * his title and accident rules read "not known yet" there and hold every car at "Worth a closer look". Those two are the
 * board's to settle, from its own records. Every other warning is the full check's own, and holds the car. Pure.
 *
 * The report's "Buy only if these check out" rests on the same things: its conditions are his unknown rules (here), what
 * a "Buy it" needs on record (the parts in `DeepDone`, or the board's title and fee checks) and the standard steps before
 * any used car is paid for: a hybrid battery test, a look at the odometer, the price talked down.
 */
import type { Fact } from "@/lib/verdict/evidence";
import type { Fit } from "@/lib/rules/rules";

/** His rules the board answers from its own evidence. */
const BOARD_SETTLES = new Set(["title", "accidents"]);
/**
 * Warnings that ask only for a standard step or say how far away it is: the battery's warranty mileage (its test is part
 * of every hybrid's inspection), the trip, and miles a year (judged by his own limit).
 */
const STANDARD = new Set(["battery", "distance", "miles:per-year"]);

const first = (t: string) => {
  const end = /[.!?](?=\s)/.exec(t);
  const s = (end ? t.slice(0, end.index) : t).replace(/[.\s]+$/, "");
  return s.length > 160 ? `${s.slice(0, 157).trimEnd()}...` : s;
};

/** The full check's warnings a pick can't have, in its order. */
export function openQuestions(facts: Pick<Fact, "id" | "weight" | "text">[]): string[] {
  return facts
    .filter((f) => (f.weight === "warn" || f.weight === "bad") && !STANDARD.has(f.id) && !(f.id.startsWith("rule:") && BOARD_SETTLES.has(f.id.slice(5))))
    .map((f) => first(f.text))
    .slice(0, 6);
}

/** His saved rules this car isn't known to meet, but for the two the board settles. */
export const openRules = (fit: Fit | null | undefined): string[] => (fit?.items ?? []).filter((x) => x.status === "unknown" && !BOARD_SETTLES.has(x.id)).map((x) => `your rule "${x.rule}" isn't confirmed: ${x.detail}`);
