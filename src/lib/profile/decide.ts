/**
 * The shared decision with the owner's policy handed to it, for every surface outside the board's own code, so none can
 * forget it. Without a policy it's exactly lib/searches/eligibility `decide`. With one, a "best" that doesn't carry the
 * policy's gates, all passed, is held back as still being checked (./facts `outcomeOf`). Pure.
 */
import { decide, type DecideContext, type Decision } from "@/lib/searches/eligibility";
import type { Reviewed } from "@/lib/searches/review";
import { gatesOf, openGates, outcomeOf, PROOF, sentence } from "./facts";
import type { BuyerPolicy } from "./policy";

/** A context with the policy in it (`policy`: lib/searches/eligibility reads it), or the same one when there's none. */
export const withPolicy = <T extends object>(policy: BuyerPolicy | null | undefined, ctx: T): T => (policy ? { ...ctx, policy } : ctx);

/** Under a policy, a "best" it can't vouch for is still being checked, and says which proof is missing. */
export function held(policy: BuyerPolicy | null | undefined, d: Decision): Decision {
  // While the profile is paused (./guard) every pick waits, on every surface. Bad news stays as it is.
  if (policy?.paused && d.outcome === "best") return { ...d, outcome: "checking", code: "records-unread", reason: policy.paused, action: "Nothing to do for this car: the pause is on your Auto search page" };
  if (!policy || outcomeOf(d) === d.outcome) return d;
  const g = openGates(d)[0];
  const reason = g ? g.text : gatesOf(d) ? "One of the nationwide rules hasn't been checked for it yet" : "The nationwide rules haven't been applied to it yet";
  return { ...d, outcome: "checking", code: "records-unread", reason, action: g?.next ?? (g ? sentence(`Get ${PROOF[g.id]}`) : "Nothing to do: the next search checks it") };
}

export const decideFor = (policy: BuyerPolicy | null | undefined, r: Reviewed, ctx: DecideContext = {}): Decision => held(policy, decide(r, withPolicy(policy, ctx)));
