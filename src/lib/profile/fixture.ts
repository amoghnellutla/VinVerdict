/**
 * Test-only: synthetic cars for the nationwide profile's surfaces. Each is a real row through `reviewFound` and the
 * shared decision, with the policy's gates laid on it as the decision service would (all passed unless said), so the
 * surfaces are tested before and apart from the parts that work the gates and the money out. Nothing in the app
 * imports it; no VIN here is a real car's.
 */
import type { Grouped } from "@/lib/searches/best";
import type { Decision, Outcome } from "@/lib/searches/eligibility";
import { decide } from "@/lib/searches/eligibility";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import { obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, base, fakeDecode, REFERENCE, SEARCHES, synthVin, type Obs } from "@/lib/searches/replay/harness";
import { reviewFound } from "@/lib/searches/review";
import { foundFrom } from "@/lib/searches/store";
import { GATES, type CarFacts } from "./facts";
import { NATIONWIDE_SEDAN } from "./policy";
import type { Evidence, Gate, GateId, GateState, Money } from "./types";
import type { ProfileInput } from "./view";

export const NOW = new Date(at("09:00"));
export type GateSet = Partial<Record<GateId, GateState | Partial<Gate>>>;

const TEXT: Record<GateState, string> = { pass: "is confirmed", fail: "is against the rules", conflict: "is told two ways", pending: "isn't known yet", na: "doesn't apply" };
export function gates(vin: string, o: GateSet = {}): Gate[] {
  return GATES.map((id) => {
    const x = o[id];
    const given: Partial<Gate> = typeof x === "string" ? { state: x } : x ?? {};
    const state = given.state ?? (id === "battery" ? "na" : "pass");
    return { id, state, text: `The ${id} ${TEXT[state]}`, next: state === "pending" || state === "conflict" ? `Settle the ${id}` : null, evidence: state === "pass" ? [`${vin}:${id}`] : [], ...given };
  });
}
export const evidence = (vin: string, id: GateId, o: Partial<Evidence> = {}): Evidence => ({
  id: `${vin}:${id}`, field: id, value: id === "mpg" ? 36 : id === "accidents" ? 0 : "ok", vin, origin: id === "mpg" ? "EPA" : "AutoCheck", url: null, observedAt: at("08:30"), effectiveAt: "2026-12-10", scope: id === "mpg" ? "model" : "vehicle", retrieval: "ok", ...o,
});
export const money = (cash: number, o: Partial<Money> = {}): Money => ({
  cash: { low: cash, high: cash }, delivered: { low: cash + 1_200, high: cash + 1_900 }, routes: [], cheaper: "ship",
  lines: [{ id: "price", label: "Price", amount: { low: cash, high: cash }, basis: "stated", note: "The ad's cash price", source: null }, { id: "ship", label: "Shipping", amount: { low: 700, high: 1_400 }, basis: "estimate", note: "No quote yet", source: null }],
  fiveYear: { low: { low: 9_000, high: 11_000 }, base: { low: 12_000, high: 15_000 }, high: { low: 17_000, high: null }, unresolved: ["insurance"] },
  comps: { n: 8, q1: cash + 3_000, median: cash + 4_000, range: [cash + 1_500, cash + 6_000], asOf: "2026-12-17", basis: "asks", strong: true, text: `Delivered, it costs less than the lowest quarter of 8 cars like it` }, ...o,
});

export type Spec = { serial: number; trim: string; price?: number; gates?: GateSet; outcome?: Outcome; code?: Decision["code"]; money?: Money | null; evidence?: Evidence[]; obs?: Partial<Obs>; facts?: Partial<CarFacts> };

/** The cars, decided together (so copies of one VIN are each other's twins), and their facts. */
export function cars(specs: Spec[], now = NOW): { decided: Grouped[]; facts: (x: Grouped) => CarFacts } {
  const st = apply(arrival(specs.map((c, k) => obs(base({ id: `P${c.serial}${specs.findIndex((x) => x.serial === c.serial) === k ? "" : `-${k}`}`, price: c.price ?? 12_000, observed: at("08:30"), ...c.obs, car: { vin: synthVin(c.serial), trim: c.trim, ...c.obs?.car } })))));
  const found = [...st.rows.get(1)!.values()].map(foundFrom);
  const reviewed = reviewFound(found, SEARCHES.A, { vins: fakeDecode(found.map((f) => f.vin ?? f.car.vin).filter((v): v is string => !!v)), sightings: [], now, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} });
  const made = new Map<Grouped, CarFacts>();
  const decided = reviewed.map((r): Grouped => {
    const c = specs.find((x) => x.trim === r.car.trim)!;
    const vin = (r.vin ?? r.car.vin ?? r.url).toUpperCase();
    const g = gates(vin, c.gates);
    const state = g.some((x) => x.state === "fail") ? "excluded" : g.some((x) => x.state === "conflict") ? "review" : g.some((x) => x.state === "pending") ? "checking" : "best";
    const d = decide(r, { now, deep: deepOk(r, now) });
    const outcome = c.outcome ?? state;
    const worst = g.find((x) => x.state !== "pass" && x.state !== "na");
    const decision = { ...d, outcome, code: c.code ?? (outcome === "best" ? "best" : d.code), reason: worst?.text ?? d.reason, action: worst?.next ?? d.action, gates: g } as Decision;
    const x: Grouped = { search: { id: 1, name: "A" }, r, decision };
    made.set(x, { money: c.money === undefined ? money(r.price) : c.money, evidence: c.evidence ?? GATES.map((id) => evidence(vin, id)), rank: null, ...c.facts });
    return x;
  });
  // In the order they were asked for, whatever the review sorted them into.
  decided.sort((a, b) => specs.findIndex((c) => c.trim === a.r.car.trim) - specs.findIndex((c) => c.trim === b.r.car.trim));
  return { decided, facts: (x) => made.get(x)! };
}

/** The board's input: picks ranked in the order given. */
export function input(specs: Spec[], o: Partial<ProfileInput> = {}): ProfileInput {
  const { decided, facts } = cars(specs, o.now);
  return {
    policy: NATIONWIDE_SEDAN, now: NOW, decided, facts, ranked: decided.filter((x) => x.decision.outcome === "best"), options: (r) => ({ fill: r.url, deepLink: null, taken: false, place: null }), until: () => null,
    scan: { at: at("07:00"), pages: 151, failed: 0 }, sources: null, coverage: [], ...o,
  };
}
