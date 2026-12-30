/**
 * Where every listing went on its way to the board (used by ./replay). Pure counting: it never decides anything about a
 * car, it only reads what the app decided. Three counts that are never mixed: observations (rows read from a source),
 * offers (one seller's offer, whichever sites show it) and VINs (each valid VIN once). What goes into a step equals
 * passed + excluded + pending + duplicates + errors, and an entrant nobody accounted for is an error by name.
 */
import type { GateId, GateState } from "@/lib/profile/types";

export const STEPS = ["found", "parsed", "identified", "matched", "evidence", "priced", "scored", "alerted", "shown"] as const;
export type Step = (typeof STEPS)[number];
/** excluded: a known reason. pending: something isn't known yet. duplicate: counted under another entrant. error: nobody can say. */
export type Stop = "excluded" | "pending" | "duplicate" | "error";
/** One thing in its way: where, how, and its code ("title:pending", "outside:body"). */
export type Block = { step: Step; stop: Stop; code: string };
/** `blocks`: everything in its way, any order. None: it passed every step. `of`: the entrant it's a copy of. */
export type Trace = { id: string; source: string; offer: string; vin: string | null; blocks: Block[]; of?: string };

const at = (s: Step) => STEPS.indexOf(s);
/** An exclusion is said before what's merely unknown at the same step. */
const WORST: Record<Stop, number> = { error: 0, duplicate: 1, excluded: 2, pending: 3 };
/** The first step it didn't pass, or null when it passed them all. */
export const firstStop = (t: Pick<Trace, "blocks">): Block | null => [...t.blocks].sort((a, b) => at(a.step) - at(b.step) || WORST[a.stop] - WORST[b.stop] || (a.code < b.code ? -1 : 1))[0] ?? null;

export type Row = { step: Step; in: number; passed: number; excluded: number; pending: number; duplicate: number; error: number };
export type Count = { unit: "observations" | "offers" | "vins"; in: number; rows: Row[]; out: number };

/** Each step's sum for these traces. */
export function count(unit: Count["unit"], traces: Pick<Trace, "blocks">[]): Count {
  const stops = traces.map(firstStop);
  let left = traces.length;
  const rows = STEPS.map((step): Row => {
    const here = stops.filter((s) => s?.step === step);
    const n = (x: Stop) => here.filter((s) => s!.stop === x).length;
    const row = { step, in: left, passed: left - here.length, excluded: n("excluded"), pending: n("pending"), duplicate: n("duplicate"), error: n("error") };
    left = row.passed;
    return row;
  });
  return { unit, in: traces.length, rows, out: left };
}

/** Every entrant with exactly one trace: one that has none gets an error of its own, so it can't vanish. */
export function complete(entrants: Pick<Trace, "id" | "source" | "offer" | "vin">[], traces: Trace[]): Trace[] {
  const by = new Map(traces.map((t) => [t.id, t]));
  return entrants.map((e) => by.get(e.id) ?? { ...e, blocks: [{ step: "found", stop: "error", code: "vanished" }] });
}

/** The offers behind the observations: every observation that isn't a copy of another. */
export const offersOf = (observations: Trace[]): Trace[] => observations.filter((t) => !t.blocks.some((b) => b.stop === "duplicate"));

/** Each valid VIN once, as far as its best offer got. */
export function vinsOf(offers: Trace[]): Trace[] {
  const by = new Map<string, Trace>();
  const depth = (t: Trace) => { const s = firstStop(t); return s ? at(s.step) : STEPS.length; };
  for (const t of offers) {
    if (!t.vin) continue;
    const had = by.get(t.vin);
    if (!had || depth(t) > depth(had) || (depth(t) === depth(had) && (t.blocks.length < had.blocks.length || (t.blocks.length === had.blocks.length && t.id < had.id)))) by.set(t.vin, t);
  }
  return [...by.values()];
}

/** What doesn't add up, in words. Empty when everything does. `valid`: the valid VINs among the entrants. */
export function audit(entrants: { id: string }[], observations: Trace[], valid: Set<string>): string[] {
  const out: string[] = [];
  const ids = new Map<string, number>();
  for (const t of observations) ids.set(t.id, (ids.get(t.id) ?? 0) + 1);
  const known = new Set(entrants.map((e) => e.id));
  const lost = entrants.filter((e) => !ids.has(e.id)).length;
  const twice = [...ids.values()].filter((n) => n > 1).length;
  const extra = [...ids.keys()].filter((id) => !known.has(id)).length;
  if (known.size !== entrants.length) out.push(`${entrants.length - known.size} entrants share an id`);
  if (lost) out.push(`${lost} observations have no trace`);
  if (twice) out.push(`${twice} observations have more than one trace`);
  if (extra) out.push(`${extra} traces have no observation`);
  for (const t of observations) if (t.blocks.some((b) => b.stop === "duplicate") && !(t.of && known.has(t.of) && t.of !== t.id)) out.push(`${t.id} is a duplicate of nothing here`);
  const vanished = observations.filter((t) => t.blocks.some((b) => b.code === "vanished")).length;
  if (vanished) out.push(`${vanished} observations vanished without a reason`);
  const offers = offersOf(observations);
  const vins = vinsOf(offers);
  const swapped = [...valid].filter((v) => !vins.some((t) => t.vin === v)).length;
  if (vins.length !== valid.size) out.push(`${valid.size} valid VINs went in, ${vins.length} are accounted for`);
  else if (swapped) out.push(`${swapped} of the valid VINs that went in came out as another`);
  for (const c of [count("observations", observations), count("offers", offers), count("vins", vins)]) {
    let left = c.in;
    for (const r of c.rows) {
      if (r.in !== left || r.in !== r.passed + r.excluded + r.pending + r.duplicate + r.error) out.push(`${c.unit}: ${r.step} doesn't add up`);
      left = r.passed;
    }
    if (left !== c.out) out.push(`${c.unit}: the last step doesn't match`);
  }
  return out;
}

export type Tally = { code: string; n: number };
const tally = (xs: string[]): Tally[] => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].map(([code, n]) => ({ code, n })).sort((a, b) => b.n - a.n || (a.code < b.code ? -1 : 1));
/** Every blocking code, with how many carry it; and the first stop alone. */
export const codes = (traces: Trace[]): Tally[] => tally(traces.flatMap((t) => [...new Set(t.blocks.map((b) => `${b.step}/${b.stop}/${b.code}`))]));
export const firstCodes = (traces: Trace[]): Tally[] => tally(traces.map((t) => { const s = firstStop(t); return s ? `${s.step}/${s.stop}/${s.code}` : "passed"; }));

export type Blocked = { id: string; gates: { id: GateId; state: GateState }[] };
export type Zero = {
  /** Offers judged, and how many of them have no known fail or conflict: only something missing. */
  judged: number;
  onlyMissing: number;
  /** For each requirement: offers it stops (fail, conflict or missing), and those only it stops. */
  each: { gate: GateId; fail: number; conflict: number; pending: number; alone: number }[];
  /** The exact sets of requirements in the way, the commonest first. */
  sets: Tally[];
  distinctSets: number;
  /** DIAGNOSIS ONLY, nothing is stored: if this one missing fact came back good for every offer, how many would have no gate left. */
  oneFact: { gate: GateId; frees: number }[];
  /** The same, taking the most useful fact each time: how many facts it would take, and what each frees. */
  inTurn: { gate: GateId; freed: number }[];
};
const open = (s: GateState) => s !== "pass" && s !== "na";
/** What stands between the offers and a pick, requirement by requirement. */
export function zeroPicks(offers: Blocked[]): Zero {
  const sets = offers.map((o) => o.gates.filter((g) => open(g.state)));
  const ids = [...new Set(offers.flatMap((o) => o.gates.map((g) => g.id)))];
  const missing = sets.filter((s) => s.length && s.every((g) => g.state === "pending")).map((s) => new Set(s.map((g) => g.id)));
  const frees = (known: Set<GateId>) => missing.filter((s) => [...s].every((g) => known.has(g))).length;
  const inTurn: Zero["inTurn"] = [];
  const known = new Set<GateId>();
  while (known.size < ids.length && missing.length) {
    // The fact that frees the most now; when none frees any, the one the offers closest to done lack most often.
    const left = missing.map((s) => [...s].filter((g) => !known.has(g))).filter((s) => s.length);
    if (!left.length) break;
    const least = Math.min(...left.map((s) => s.length));
    const near = left.filter((s) => s.length === least);
    const best = ids.filter((g) => !known.has(g)).map((g) => ({ g, now: frees(new Set([...known, g])), near: near.filter((s) => s.includes(g)).length })).sort((a, b) => b.now - a.now || b.near - a.near || (a.g < b.g ? -1 : 1))[0];
    known.add(best.g);
    inTurn.push({ gate: best.g, freed: best.now });
  }
  return {
    judged: offers.length,
    onlyMissing: missing.length,
    each: ids.map((gate) => {
      const n = (s: GateState) => offers.filter((o) => o.gates.some((g) => g.id === gate && g.state === s)).length;
      return { gate, fail: n("fail"), conflict: n("conflict"), pending: n("pending"), alone: sets.filter((s) => s.length === 1 && s[0].id === gate).length };
    }).sort((a, b) => b.fail + b.conflict + b.pending - (a.fail + a.conflict + a.pending)),
    sets: tally(sets.filter((s) => s.length).map((s) => s.map((g) => `${g.id}:${g.state}`).sort().join(" + "))),
    distinctSets: new Set(sets.map((s) => s.map((g) => `${g.id}:${g.state}`).sort().join())).size,
    oneFact: ids.map((gate) => ({ gate, frees: frees(new Set([gate])) })).sort((a, b) => b.frees - a.frees || (a.gate < b.gate ? -1 : 1)),
    inTurn,
  };
}

/** Random numbers that are the same for the same seed (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
/** At most `n` of them, the same ones for the same seed whatever order they came in. */
export function sample<T extends { id: string }>(all: T[], n: number, seed: number): T[] {
  const next = seeded(seed);
  return [...all].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((x) => ({ x, r: next() })).sort((a, b) => a.r - b.r).slice(0, n).map(({ x }) => x);
}
