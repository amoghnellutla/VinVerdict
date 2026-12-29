/**
 * The ten roles of the owner's profile (section 4): what each one produces, from which observations, who checks it, and
 * the code that really does the work. Ten roles aren't ten sources: they read the same records, and a record counts once
 * however many roles read it (./evidence `independentOrigins`). `rolesFor` goes through them for one car and says what
 * each has, what it lacks, and what its check found; a check that couldn't be done says so and never counts as passed.
 */
import { reviewEvidence, skeptic, type Alternative } from "./reviewers";
import { groupEvents, independentOrigins, tidy, type Observation } from "./evidence";
import { independentCheck } from "./independent";
import type { BuyerPolicy } from "./policy";
import type { Mismatch } from "./recompute";
import type { Money } from "./types";

export type RoleId = "discovery" | "identity" | "history" | "mechanical" | "finance" | "fraud" | "evidence" | "skeptic" | "decision" | "auditor";
/** "path#export": a test opens each one, so a role can't name code that isn't there. */
type Code = `src/${string}#${string}` | `tools/${string}#${string}`;
export type Role = {
  n: number;
  id: RoleId;
  name: string;
  produces: string;
  /** The observation fields it answers for. */
  fields: string[];
  code: Code[];
  challenge: { by: RoleId[]; how: string; code: Code[] };
};

export const ROLES: Role[] = [
  { n: 1, id: "discovery", name: "Discovery", produces: "Listings, each tied to one offer, with when it was last seen and which sources were really read", fields: ["offer", "listed", "miles"],
    code: ["tools/auto_collect.py#run", "src/lib/searches/listed.ts#classifyListingPage", "src/lib/searches/match.ts#matches"],
    challenge: { by: ["identity", "auditor"], how: "Identity has to show the listing is about this VIN. The nightly audit opens a sample of what was left out, blocked or missing", code: ["src/lib/profile/reviewers.ts#reviewEvidence", "src/lib/profile/auditor.ts#planAudit"] } },
  { n: 2, id: "identity", name: "Identity", produces: "The VIN checked with NHTSA, its year, body, engine and gearbox, and the EPA versions it can be", fields: ["identity", "year", "body", "transmission", "powertrain", "mpg"],
    code: ["src/lib/nhtsa/client.ts#decodeVin", "src/lib/vin.ts#vinCheckDigit", "src/lib/searches/review.ts#reviewFound"],
    challenge: { by: ["history", "mechanical"], how: "Each history or service record is held to the VIN it names itself, apart from what the ad says", code: ["src/lib/profile/reviewers.ts#reviewEvidence"] } },
  { n: 3, id: "history", name: "History", produces: "Title, accidents and damage, owners, use, loans, auctions and dated odometer readings", fields: ["title", "accidents", "damage", "owners", "use", "auction", "lien", "reading", "odometer", "history", "report"],
    code: ["src/lib/evidence/history-facts.ts#readHistoryFacts", "src/lib/searches/eligibility.ts#decide"],
    challenge: { by: ["evidence"], how: "Every record is traced to who made it and its own date, and its copies are counted once", code: ["src/lib/profile/reviewers.ts#reviewEvidence", "src/lib/profile/evidence.ts#groupEvents"] } },
  { n: 4, id: "mechanical", name: "Mechanical", produces: "What its model is known to break, its service on record, a hybrid's battery test and open recalls", fields: ["service", "battery", "recalls"],
    code: ["src/lib/profile/reliability.ts#reliabilityOf", "src/lib/searches/deep-check.ts#deepCheck"],
    challenge: { by: ["finance", "skeptic"], how: "Finance puts a price on known work. The skeptic doesn't take the seller's word for a warranty, a service or a battery", code: ["src/lib/profile/money.ts#moneyFor", "src/lib/profile/reviewers.ts#skeptic"] } },
  { n: 5, id: "finance", name: "Finance", produces: "The cash price with each fee once, the cost at home, five years of owning it, and what similar cars ask", fields: ["fees", "charge"],
    code: ["src/lib/profile/money.ts#moneyFor", "src/lib/profile/comps.ts#compare"],
    challenge: { by: ["auditor"], how: "The money is worked out a second time from the source amounts, by code written apart", code: ["src/lib/profile/recompute.ts#recompute"] } },
  { n: 6, id: "fraud", name: "Fraud", produces: "Whether the seller may sell it, copied ads, prices too good to be true and two sellers with one VIN", fields: ["seller-doubt", "title-holder"],
    code: ["src/lib/searches/review.ts#fraudDoubt", "src/lib/searches/eligibility.ts#suspicious", "src/lib/scam/rules.ts#evaluateScamRules"],
    challenge: { by: ["evidence"], how: "A doubt about one seller stays with that seller's offer: it never becomes a fact about the VIN", code: ["src/lib/profile/evidence.ts#evidenceOf"] } },
  { n: 7, id: "evidence", name: "Evidence reviewer", produces: "For every claim: who made it, how fresh it is, what contradicts it and what's missing", fields: [],
    code: ["src/lib/profile/reviewers.ts#reviewEvidence", "src/lib/profile/evidence.ts#standing"],
    challenge: { by: ["auditor"], how: "Records of another VIN, and our own conclusions handed back as proof, are refused", code: ["src/lib/profile/independent.ts#independentCheck"] } },
  { n: 8, id: "skeptic", name: "Skeptical reviewer", produces: "The strongest recorded reason to say no, the cheaper car that was overlooked, and what would show each to be wrong", fields: [],
    code: ["src/lib/profile/reviewers.ts#skeptic", "src/lib/profile/skeptic-ai.ts#reviewSkeptically"],
    challenge: { by: ["evidence"], how: "It isn't shown the recommendation. A reason needs a record behind it: a guess has no veto", code: ["src/lib/profile/reviewers.ts#skeptic"] } },
  { n: 9, id: "decision", name: "Decision engine", produces: "One answer for the car, with its reasons, used by every page and alert", fields: [],
    code: ["src/lib/searches/eligibility.ts#decide", "src/lib/profile/rank.ts#rankCars"],
    challenge: { by: ["auditor"], how: "A second, small check written apart answers the same question from the records alone", code: ["src/lib/profile/independent.ts#independentCheck"] } },
  { n: 10, id: "auditor", name: "Quality auditor", produces: "Missed deals, wrong picks, broken readers and failures, always as so many out of so many", fields: [],
    code: ["src/lib/profile/auditor.ts#auditCars", "src/lib/profile/drift.ts#driftOf"],
    challenge: { by: ["decision"], how: "It's tested against cars labelled by hand, and it never uses the site's own answer as the truth", code: ["src/lib/profile/independent.ts#independentCheck"] } },
];
export const ROLES_NOTE = "Ten roles read the same records. They aren't ten sources: one record counts once, however many roles read it.";

export type RoleResult = {
  role: RoleId;
  /** The observations it brings, by id. */
  produced: string[];
  /** Its fields nothing was read for. */
  missing: string[];
  challenge: { state: "held" | "failed" | "not-done"; text: string };
};
export type RolesInput = {
  vin: string | null;
  observations: Observation[];
  policy: BuyerPolicy;
  now: Date;
  money?: Money | null;
  /** The second working-out of the money (./recompute); null when it couldn't be done. */
  mismatches?: Mismatch[] | null;
  mpg?: number | null;
  alternatives?: Alternative[];
  /** The site's own answer. Only the decision role's check reads it: the skeptic isn't handed it. */
  outcome?: "best" | "review" | "checking" | "excluded" | "unavailable" | null;
  /** The last audit, in cars checked and cars that were wrong; null when none ran. */
  audit?: { checked: number; wrong: number } | null;
};

/** What a field needs from a seller-only car is said by the evidence reviewer; here only whether anything was read. */
export function rolesFor(i: RolesInput): RoleResult[] {
  const all = tidy(i.observations);
  const review = reviewEvidence(all, i.vin, i.now);
  const read = new Set(review.usable.map((o) => o.field));
  const mine = (id: RoleId) => ROLES.find((r) => r.id === id)!.fields;
  const has = (id: RoleId) => ({ role: id, produced: all.filter((o) => mine(id).includes(o.field)).map((o) => o.id), missing: mine(id).filter((f) => !read.has(f)) });
  const held = (text: string) => ({ state: "held" as const, text }), failed = (text: string) => ({ state: "failed" as const, text }), undone = (text: string) => ({ state: "not-done" as const, text });
  const problems = (kinds: string[], fields?: string[]) => review.issues.filter((x) => kinds.includes(x.kind) && (!fields || fields.includes(x.field)));

  const named = review.usable.filter((o) => o.scope === "vehicle" && o.vin && !["NHTSA", "EPA"].includes(o.origin) && !o.origin.startsWith("VinVerdict"));
  const strangers = problems(["wrong-vin"]);
  const matched = review.usable.some((o) => o.field === "identity" && !o.adverse);
  const historyIssues = problems(["wrong-vin", "circular", "stale", "undated", "future", "contradiction", "seller-only", "bad-correction"], mine("history"));
  const makers = [...new Set(["title", "accidents", "owners"].flatMap((f) => independentOrigins(review.usable, f)))];
  const s = skeptic({ vin: i.vin, evidence: all, policy: i.policy, now: i.now, delivered: i.money?.delivered ?? null, mpg: i.mpg ?? null, alternatives: i.alternatives ?? [] });
  const second = independentCheck(all, i.policy, { vin: i.vin, now: i.now });
  const doubts = all.filter((o) => o.field === "seller-doubt");
  const ids = new Set(all.map((o) => o.id));
  const reasons = [s.reject, s.doubt, ...s.also].filter((x) => x != null);
  const sellerOnly = problems(["seller-only"], mine("mechanical"));
  return [
    { ...has("discovery"), challenge: matched && !strangers.length ? held("Its VIN is this car's") : matched ? failed(`${strangers.length} record${strangers.length === 1 ? " names" : "s name"} another VIN and ${strangers.length === 1 ? "isn't" : "aren't"} used`) : undone("Nothing official ties the listing to its VIN yet") },
    { ...has("identity"), challenge: strangers.length ? failed(strangers[0].text) : named.length ? held(`${[...new Set(named.map((o) => o.origin))].length} other record maker(s) name the same VIN`) : undone("No history or service record names its VIN yet") },
    { ...has("history"), challenge: historyIssues.length ? failed(historyIssues[0].text) : makers.length ? held(`Traced to ${makers.join(" and ")}: ${groupEvents(review.usable.filter((o) => mine("history").includes(o.field))).length} separate records`) : undone("No dated record by VIN to trace") },
    { ...has("mechanical"), challenge: sellerOnly.length ? failed(sellerOnly[0].text) : i.money?.fiveYear ? held("Known work is in the five-year cost") : undone("The five-year cost isn't worked out yet") },
    { ...has("finance"), challenge: !i.money ? undone("Its money isn't worked out yet") : i.mismatches == null ? undone("The second working-out wasn't done") : i.mismatches.length ? failed(`Two workings-out differ on ${i.mismatches.map((m) => m.field).join(", ")}`) : held("Worked out twice, with the same answer") },
    { ...has("fraud"), missing: [], challenge: doubts.some((o) => o.scope !== "seller" || o.vin) ? failed("A doubt about a seller was filed as a fact about the car") : held(doubts.length ? "The doubt stays with its seller" : "Nothing speaks against the seller") },
    { role: "evidence", produced: review.issues.flatMap((x) => x.ids).filter((x, k, xs) => xs.indexOf(x) === k).sort(), missing: [], challenge: review.usable.some((o) => (i.vin && o.vin && o.scope !== "model" && o.vin !== i.vin) || o.origin === "VinVerdict") ? failed("A record that isn't this car's was used") : held(`${review.usable.length} of ${all.length} observations may be used`) },
    { role: "skeptic", produced: [...new Set(reasons.flatMap((r) => r.evidence))].sort(), missing: [], challenge: reasons.every((r) => r.evidence.every((id) => ids.has(id))) && (!s.reject || s.reject.evidence.length) ? held(s.reject ? `Against it: ${s.reject.text}` : s.doubt ? `Not a reason to say no, but open: ${s.doubt.text}` : "No recorded reason against it") : failed("A reason names no record") },
    { role: "decision", produced: [], missing: [], challenge: i.outcome == null ? undone("No answer to compare") : i.outcome !== "best" ? held("It isn't recommended") : second.outcome === "best" ? held("The second check agrees") : failed(`The second check says ${second.outcome}: ${[...second.against, ...second.split, ...second.missing][0]?.text ?? "it's gone"}`) },
    { role: "auditor", produced: [], missing: [], challenge: !i.audit || !i.audit.checked ? undone("No audit has checked it yet") : i.audit.wrong ? failed(`${i.audit.wrong} of ${i.audit.checked} were wrong`) : held(`0 of ${i.audit.checked} were wrong`) },
  ];
}
