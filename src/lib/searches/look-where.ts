/** Where each car is and what it costs at home, for its own search's ZIP. One copy, so every list of them is ordered alike (./look). Pure. */
import { carName } from "@/lib/deal/market";
import { zipToState } from "@/lib/geo/zip";
import { costed } from "@/lib/patient/policy";
import type { PatientPrefs } from "@/lib/patient/prefs";
import type { Grouped } from "./best";
import { placeAndCost } from "./board-view";
import type { Where } from "./look";

export function whereOf(items: { search: { id: number }; zip: string | null }[], prefs: PatientPrefs, now: Date): Where {
  const zips = new Map(items.map((i) => [i.search.id, i.zip]));
  const known = new Map<Grouped, ReturnType<Where>>();
  return (x) => {
    const had = known.get(x);
    if (had) return had;
    const zip = zips.get(x.search.id) ?? null;
    const { place, away } = placeAndCost(x.r, zip);
    const money = x.r.buyer?.money?.delivered;
    const { home } = costed({ r: x.r, name: carName(x.r.car), charges: x.decision.price.charges, away, state: zip ? zipToState(zip) : null, prefs, now });
    const at = { place, away, home: money ?? { low: Math.round(home.low / 100), high: home.high == null ? null : Math.round(home.high / 100) } };
    known.set(x, at);
    return at;
  };
}
