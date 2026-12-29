/**
 * Where the nationwide profile looks, by state: every state and DC has at least one Craigslist area of its own, and
 * Alaska and Hawaii, which no hub's 500 miles reach, have a Facebook hub. `CL_AREAS` are Craigslist's own area names;
 * the ones past the collector's first 35 weren't opened when this was written, so one that never answers shows up as a
 * state not covered (./coverage), never as "no cars there". Pure.
 */
import type { StateCode } from "@/lib/geo/zip";

export const CL_AREAS: Record<StateCode, string[]> = {
  AL: ["bham"], AK: ["anchorage"], AZ: ["phoenix"], AR: ["littlerock"], CA: ["losangeles", "sandiego", "sfbay", "sacramento"], CO: ["denver"], CT: ["hartford"], DE: ["delaware"],
  DC: ["washingtondc"], FL: ["miami", "tampa", "orlando"], GA: ["atlanta"], HI: ["honolulu"], ID: ["boise"], IL: ["chicago"], IN: ["indianapolis"], IA: ["desmoines"], KS: ["wichita"],
  KY: ["louisville"], LA: ["neworleans"], ME: ["maine"], MD: ["baltimore"], MA: ["boston"], MI: ["detroit"], MN: ["minneapolis"], MS: ["jackson"], MO: ["stlouis", "kansascity"], MT: ["billings"],
  NE: ["omaha"], NV: ["lasvegas"], NH: ["nh"], NJ: ["cnj"], NM: ["albuquerque"], NY: ["newyork"], NC: ["charlotte", "raleigh"], ND: ["fargo"], OH: ["cleveland", "columbus"], OK: ["oklahomacity"],
  OR: ["portland"], PA: ["philadelphia", "pittsburgh"], RI: ["providence"], SC: ["columbia"], SD: ["siouxfalls"], TN: ["nashville"], TX: ["dallas", "houston", "austin", "sanantonio"], UT: ["saltlakecity"],
  VT: ["burlington"], VA: ["richmond"], WA: ["seattle"], WV: ["charlestonwv"], WI: ["milwaukee"], WY: ["wyoming"],
};
export const STATES_AND_DC = Object.keys(CL_AREAS) as StateCode[];

/**
 * Facebook's hubs, 500 miles around each. `states`: only the ones whose main cities are well inside that circle, as a
 * page there shows just its first 24 listings: it's a look at a state, never a full reading of it.
 */
export const FB_AREAS: { hub: string; states: StateCode[] }[] = [
  { hub: "nyc", states: ["NY", "NJ", "CT", "RI", "MA", "NH", "VT", "ME", "PA", "DE", "MD", "DC", "VA"] },
  { hub: "atlanta", states: ["GA", "AL", "SC", "NC", "TN", "MS", "KY"] },
  { hub: "miami", states: ["FL"] },
  { hub: "chicago", states: ["IL", "IN", "WI", "MI", "OH", "IA", "MO", "WV"] },
  { hub: "minneapolis", states: ["MN", "ND", "SD"] },
  { hub: "kansascity", states: ["KS", "MO", "NE", "OK", "AR", "IA"] },
  { hub: "dallas", states: ["TX", "OK", "LA"] },
  { hub: "denver", states: ["CO", "WY", "NM"] },
  { hub: "phoenix", states: ["AZ", "NM"] },
  { hub: "la", states: ["CA", "NV"] },
  { hub: "sanfrancisco", states: ["CA"] },
  { hub: "seattle", states: ["WA", "OR", "ID", "MT"] },
  { hub: "saltlakecity", states: ["UT", "ID", "WY"] },
  { hub: "anchorage", states: ["AK"] },
  { hub: "honolulu", states: ["HI"] },
];
