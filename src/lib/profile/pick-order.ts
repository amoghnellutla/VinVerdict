/**
 * The picks in the policy's own order (./rank), read from what each car's decision was made with: its gates for
 * reliability, EPA's figure, and the money attached to it (./worth). It only orders cars the decision already calls best.
 */
import type { Decision } from "@/lib/searches/eligibility";
import { listingKey } from "@/lib/searches/run-view";
import type { Reviewed } from "@/lib/searches/review";
import { NATIONWIDE_SEDAN } from "./policy";
import { lifeBand, rankCars, type RankInput } from "./rank";
import { reliabilityOf, type Group } from "./reliability";

type Row = { r: Reviewed; decision: Decision };
export const groupOf = (x: Row): Group => reliabilityOf({ car: x.r.car, gates: x.decision.gates ?? [] }).group;

const inputOf = (x: Row): RankInput => {
  const { car, buyer } = x.r;
  return {
    id: (x.r.vin ?? car.vin ?? listingKey(x.r.url)).toUpperCase(), name: [car.year, car.make, car.model].filter(Boolean).join(" ") || "This car",
    reliability: groupOf(x), mpg: buyer?.spec.mpg?.low ?? null, cash: buyer?.money?.cash ?? null,
    life: lifeBand(car.miles || null, buyer?.yearly ?? null), miles: car.miles || null, fiveYear: buyer?.money?.fiveYear?.base ?? null,
  };
};
export const inPolicyOrder = <T extends Row>(rows: T[]): T[] => rankCars(rows.map((x) => ({ ...inputOf(x), x })), NATIONWIDE_SEDAN).order.map((c) => c.x);
