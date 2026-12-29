import "server-only";

/**
 * A listing the owner pasted, judged by his buyer policy: the same review and the same decision as a found car
 * (lib/searches/review, eligibility `decide`), so a pasted ad and the board can't answer differently. It has no deep check
 * and no worked-out money, so it can show what fails and what's still open, and is never a pick by itself.
 */
import type { Analysis } from "@/lib/analyze";
import { cardToCar } from "@/lib/deal/collect";
import { decide, type Decision } from "@/lib/searches/eligibility";
import type { SavedSearch } from "@/lib/searches/match";
import { reviewFound, type VinInfo } from "@/lib/searches/review";
import { gatesOf, GATE_NAME, inOrder, openGates, outcomeOf, sentence } from "./facts";
import { stampFor } from "./stamp";

/** Where a paste without a link is said to come from. */
const PASTED = "https://your-pasted-listing/";

/** Null when the policy is off, or the paste has no make, model or price to judge. `stamp`: for tests. */
export function decisionForCheck(a: Pick<Analysis, "text" | "listing" | "vinCheck" | "decoded">, searches: Pick<SavedSearch, "make" | "model" | "active">[], now = new Date(), stamp = stampFor(searches)): Decision | null {
  if (!stamp) return null;
  const l = a.listing;
  const url = l.url && /^https?:\/\//.test(l.url) ? l.url : PASTED;
  const read = cardToCar({ u: url, t: a.text }, "pasted", now);
  // What he corrected on the result wins over the text.
  const [make, model, price] = [l.make ?? read?.make ?? null, l.model ?? read?.model ?? null, l.price ?? read?.price ?? null];
  if (!read || !make || !model || price == null || price <= 0) return null;
  const vin = l.vin ?? read.vin;
  const car = { ...read, vin, year: l.year ?? read.year, make, model, price, miles: l.miles ?? read.miles, adText: read.adText ?? a.text.slice(0, 4_000) };
  const d = a.decoded;
  const info: VinInfo = a.vinCheck && !a.vinCheck.ok ? { valid: false, status: "invalid" } : d ? { valid: true, status: d.year && d.make && d.model ? "decoded" : "partial", year: d.year, make: d.make, model: d.model, decoded: d } : { valid: true, status: "no-answer" };
  const at = now.toISOString();
  const [r] = reviewFound([{ id: 0, searchId: 0, url, source: "pasted", car, price, vin, prices: [{ p: price, at }], firstSeen: at, lastSeen: at, track: null }], { make, model, hybrid: null }, { vins: vin ? { [vin]: info } : {}, sightings: [], now, buyer: stamp });
  return r ? decide(r, { now }) : null;
}

/** That decision for the result page: what's against the car, then every proof still open. `status` is never a green light. */
export type PolicyAnswer = { status: "Ruled out" | "Needs review" | "Still checking"; against: string[]; open: string[] };
export function policyAnswer(d: Decision | null): PolicyAnswer | null {
  if (!d) return null;
  const gates = inOrder(gatesOf(d) ?? []);
  const against = gates.filter((g) => g.state === "fail" || g.state === "conflict").map((g) => sentence(g.text));
  const out = outcomeOf(d);
  return {
    status: out === "excluded" || gates.some((g) => g.state === "fail") ? "Ruled out" : out === "review" || against.length ? "Needs review" : "Still checking",
    against: against.length ? against : out === "excluded" || out === "review" ? [sentence(d.reason)] : [],
    open: openGates(d).filter((g) => g.state === "pending").map((g) => GATE_NAME[g.id].toLowerCase()),
  };
}
