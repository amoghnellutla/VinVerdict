/**
 * The one place the nationwide profile's other parts are plugged into its surfaces (the board, the report, the alerts).
 * Each part may be missing: what it would have worked out is then said as not known, and nothing that needs it is
 * recommended or sent. A part that throws on one car counts as missing for that car only.
 */
import type { Grouped } from "@/lib/searches/best";
import type { CollectorRun } from "@/lib/searches/collector-run";
import { pageEvidence } from "./evidence";
import type { CarFacts, RankFacts } from "./facts";
import type { BuyerPolicy } from "./policy";
import { groupOf } from "./pick-order";
import { BAND_TEXT, lifeBand } from "./rank";
import { GROUPS, GROUP_TEXT } from "./reliability";
import { sourceStates } from "./sources";
import type { Evidence, Money, SourceState } from "./types";

export type PartContext = {
  policy: BuyerPolicy;
  now: Date;
  /** The owner's destination ZIP for this car's search, else his marker search's; null when he never saved one. */
  zip: string | null;
  /** Every car decided this time, for comparisons. */
  all: Grouped[];
};
export type ProfileParts = {
  money?: (x: Grouped, c: PartContext) => Money | null;
  evidence?: (x: Grouped, c: PartContext) => Evidence[];
  rank?: (x: Grouped, c: PartContext) => RankFacts | null;
  /** From the PC's stored run reports, newest first; null when nothing says. */
  sources?: (runs: { ranAt: string; report: CollectorRun }[], now: Date) => SourceState[] | null;
};

/** The money is the one the decision was made with (./worth), so a page can't show another. */
export const PARTS: ProfileParts = {
  money: (x) => x.r.buyer?.money ?? null,
  evidence: (x, c) => pageEvidence(x, c.all, c.now),
  rank: (x) => {
    const g = groupOf(x);
    const band = lifeBand(x.r.car.miles || null, x.r.buyer?.yearly ?? null);
    // Not enough evidence is said as not known, never as a group of its own.
    return { reliability: g === "not-enough" ? null : { group: GROUPS.indexOf(g) + 1, text: GROUP_TEXT[g].toLowerCase() }, remainingLife: band ? { band: { past: 1, passes: 2, inside: 3 }[band], text: BAND_TEXT[band] } : null };
  },
  sources: (runs) => sourceStates(runs.flatMap((x) => (x.report.coverage ? [{ at: x.ranAt, sources: x.report.coverage.sources }] : []))),
};

/** Each car's facts, worked out once per page. `zipOf`: a search's own ZIP. */
export function factsWith(parts: ProfileParts, c: Omit<PartContext, "zip">, zipOf: (searchId: number) => string | null): (x: Grouped) => CarFacts {
  const made = new Map<Grouped, CarFacts>();
  const attempt = <T,>(f: () => T, none: T): T => {
    try {
      return f();
    } catch (e) {
      console.error("nationwide profile part", e instanceof Error ? e.message.slice(0, 120) : "");
      return none;
    }
  };
  return (x) => {
    const before = made.get(x);
    if (before) return before;
    const ctx = { ...c, zip: zipOf(x.search.id) };
    const f: CarFacts = { money: attempt(() => parts.money?.(x, ctx) ?? null, null), evidence: attempt(() => parts.evidence?.(x, ctx) ?? [], []), rank: attempt(() => parts.rank?.(x, ctx) ?? null, null) };
    made.set(x, f);
    return f;
  };
}
