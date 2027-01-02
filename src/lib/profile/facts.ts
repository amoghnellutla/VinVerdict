/**
 * One car as the nationwide profile's surfaces read it: the shared decision (lib/searches/eligibility `decide`) with its
 * gates, and what the money, evidence and ranking parts worked out for it. Nothing is decided here. The one rule added
 * can only hold a car back: a "best" that doesn't carry every one of the policy's gates, each passed, is still being
 * checked, so a surface built before a part is wired up shows less, never more. Pure.
 */
import type { Grouped } from "@/lib/searches/best";
import type { Decision, Outcome } from "@/lib/searches/eligibility";
import { fraudDoubt, newAccountDoubt, VIN_MATCH_TEXT, type Reviewed } from "@/lib/searches/review";
import type { Evidence, Gate, GateId, Money, Range } from "./types";

export type RankFacts = {
  /** Its reliability group, 1 the best supported; null when the evidence is too thin to place it. */
  reliability?: { group: number; text: string } | null;
  /** Supported remaining life, higher is longer; never a number of miles. */
  remainingLife?: { band: number; text: string } | null;
};
export type CarFacts = { money: Money | null; evidence: Evidence[]; rank: RankFacts | null };
export const NO_FACTS: CarFacts = { money: null, evidence: [], rank: null };

/** Every gate a pick needs, in the order a buyer cares about them. */
export const GATES: GateId[] = ["offer", "identity", "body", "year", "transmission", "mpg", "title", "accidents", "owners", "use", "auction", "service", "battery", "recalls", "mechanical", "value"];
/** What each gate is called on the page. */
export const GATE_NAME: Record<GateId, string> = {
  offer: "Offer", identity: "VIN and identity", body: "Body", year: "Model year", transmission: "Gearbox", mpg: "Combined MPG", title: "Title", accidents: "Accidents and damage",
  owners: "Previous owners", use: "Past use", auction: "Auction history", service: "Service records", battery: "Hybrid battery", recalls: "Recalls", mechanical: "Mechanical condition", value: "Price against similar cars",
};
/** The proof that settles each gate, as in "still missing: ...". */
export const PROOF: Record<GateId, string> = {
  offer: "a confirmed offer and cash price", identity: "a VIN that matches the ad", body: "the body style", year: "the model year", transmission: "the gearbox", mpg: "its EPA rating", title: "a dated title record",
  accidents: "a dated accident and damage report", owners: "the previous owner count", use: "how it was used", auction: "its auction history", service: "complete service records", battery: "a hybrid battery test",
  recalls: "its open recalls", mechanical: "its mechanical condition", value: "enough similar cars to compare",
};

/** The decision's gates; null while the policy hasn't been applied to it. */
export const gatesOf = (d: Decision): Gate[] | null => {
  const g = (d as Decision & { gates?: Gate[] | null }).gates;
  return Array.isArray(g) && g.length ? g : null;
};
const settled = (g: Gate) => g.state === "pass" || g.state === "na";
export const inOrder = (gates: Gate[]): Gate[] => [...gates].sort((a, b) => GATES.indexOf(a.id) - GATES.indexOf(b.id));
export const openGates = (d: Decision): Gate[] => inOrder(gatesOf(d) ?? []).filter((g) => !settled(g));

/** The shared decision's outcome under the policy: "best" only with every gate present and passed. */
export function outcomeOf(d: Decision): Outcome {
  if (d.outcome !== "best") return d.outcome;
  const gates = gatesOf(d) ?? [];
  return GATES.every((id) => gates.some((g) => g.id === id)) && gates.every(settled) ? "best" : "checking";
}

export const vinOf = (r: Reviewed): string | null => (r.vin ?? r.car.vin ?? null)?.toUpperCase() || null;

/** What this seller's own page can show (that it's for sale, at what price), and what a list of every version of a car can. */
const OF_THE_OFFER: GateId[] = ["offer", "mechanical", "value"];
const OF_THE_MODEL: GateId[] = ["mpg", "body", "transmission"];
/**
 * Whether a passed gate rests on something read, not on a seller's word: only then is it shown in green. Evidence about
 * the car has to name this VIN itself, whoever printed it. Two copies of one record have one id ("...", "...~2").
 */
export function proven(g: Gate, evidence: Evidence[], vin: string | null): boolean {
  const speaks = (e: Evidence) => (e.scope === "vehicle" ? !!e.vin && e.vin.toUpperCase() === vin : e.scope === "offer" ? OF_THE_OFFER.includes(g.id) : e.scope === "model" && OF_THE_MODEL.includes(g.id));
  return g.state === "pass" && evidence.some((e) => e.retrieval === "ok" && g.evidence.includes(e.id.replace(/~\d+$/, "")) && speaks(e));
}

export type Lead = { state: "promising" | "research" | "no"; missing: string[]; why: string };
/** The gates an unfinished car has to have passed already before it's worth a note. */
const BASIC: GateId[] = ["offer", "identity", "body", "year", "mpg"];
/**
 * Whether an unfinished car is worth telling him about now. A flag only: it never changes the decision. It needs a live
 * offer, a VIN that matches, the basic filters, nothing known against it, the first fraud checks done, and a cost clearly
 * under comparable cars on the same terms. With too few of those it goes on being researched, without a note.
 */
export function leadOf(x: Pick<Grouped, "r" | "decision"> & Partial<Pick<Grouped, "deep">>, money: Money | null): Lead {
  const { r, decision: d } = x;
  const no = (why: string): Lead => ({ state: "no", missing: [], why });
  const gates = gatesOf(d);
  if (outcomeOf(d) !== "checking") return no("It isn't waiting on a check");
  // Known or disputed accident, whatever gate it came through: never near a pick (the owner, 2027-01-02).
  if (d.accident.state === "reported" || d.accident.state === "conflict") return no(d.accident.text);
  if (x.deep?.decision === "skip") return no("Its deep check says skip");
  if (!gates) return no("The nationwide rules haven't been applied to it yet");
  const bad = inOrder(gates).find((g) => g.state === "fail" || g.state === "conflict");
  if (bad) return no(bad.text);
  const basic = BASIC.find((id) => gates.find((g) => g.id === id)?.state !== "pass");
  if (basic) return no(`Not confirmed yet: ${PROOF[basic]}`);
  // The first fraud checks: NHTSA's decode of its VIN, the ad's own words, and the seller's.
  if (!r.flags.some((f) => f.text === VIN_MATCH_TEXT) || !r.listing) return no("Its first fraud checks aren't done");
  if (r.stop || r.listing.serious.length || fraudDoubt(r) || newAccountDoubt(r) || r.titleRisk || d.concerns.length || r.maybeSold || r.gone) return no("Something about the ad or the seller has to be settled first");
  const missing = GATES.filter((id) => !gates.some((g) => g.id === id && settled(g))).map((id) => PROOF[id]);
  if (!money || !money.comps.strong) return { state: "research", missing, why: money ? money.comps.text : "Its price hasn't been compared with similar cars yet" };
  return { state: "promising", missing, why: money.comps.text };
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
/** "$12,965", "$13,900 to $14,600", or "$13,900 or more" when nobody knows the top. */
export const rangeWords = (r: Range): string => (r.high == null ? `${usd(r.low)} or more` : Math.round(r.high) === Math.round(r.low) ? usd(r.low) : `${usd(r.low)} to ${usd(r.high)}`);
export const sentence = (t: string) => {
  const s = t.trim();
  return s && !/[.?!]$/.test(s) ? `${s}.` : s;
};
/** "a, b and c". */
export const list = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(", ")} and ${x[x.length - 1]}` : x[0] ?? "");
