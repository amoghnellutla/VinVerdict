/**
 * What a search card or a listing's page can already rule out for the nationwide profile. Only what is KNOWN to fail: a
 * model year before the policy's first, a manual gearbox, a body that isn't a sedan, a branded title in the ad's own
 * words, and a car that isn't on the owner's list of models and years (./seeds). Everything else not stated stays unknown
 * and the car stays found: the profile's gates settle it later. The price, the miles and the seller are never a reason
 * here. Pure.
 */
import type { MarketCar } from "@/lib/deal/market";
import { abroad } from "@/lib/geo/abroad";
import { NATIONWIDE_SEDAN } from "./policy";
import { notSearched, seedNamed } from "./seeds";

/** Models never sold here as a sedan, by make: the specification's hatches, and the usual SUVs, trucks and vans a body search returns. */
const NEVER_SEDAN: Record<string, RegExp> = {
  toyota: /^(?:prius|matrix|venza|rav4|highlander|grand highlander|4runner|tacoma|tundra|sienna|sequoia|c-?hr|corolla cross|corolla hatchback|corolla im|bz4x|fj cruiser|land cruiser)/,
  scion: /^(?:x[abd]\b|im\b|iq\b|tc\b|fr-?s)/,
  honda: /^(?:fit|cr-?v|cr-?z|hr-?v|pilot|odyssey|passport|ridgeline|element|crosstour|prologue)/,
  mazda: /^(?:mazda ?2|2\b|mazda ?5|5\b|cx-?\d|tribute|mx-?5)/,
  pontiac: /^vibe/,
  lexus: /^(?:ct\b|rx|nx|ux|gx|lx|tx|rc\b)/,
  subaru: /^(?:outback|forester|crosstrek|ascent|brz)/,
  hyundai: /^(?:tucson|santa|kona|palisade|venue|veloster|elantra gt|elantra touring)/,
  kia: /^(?:sorento|sportage|soul|telluride|niro|seltos|sedona|carnival)/,
  nissan: /^(?:rogue|murano|pathfinder|kicks|leaf|versa note|juke|cube|quest|frontier|titan|armada|xterra)/,
  ford: /^(?:escape|explorer|edge|f-?\d|mustang|bronco|c-?max|flex|expedition|transit|ranger|ecosport|maverick)/,
  chevrolet: /^(?:equinox|traverse|silverado|bolt|trax|volt|spark|tahoe|suburban|colorado|camaro|corvette|blazer|trailblazer)/,
  volkswagen: /^(?:tiguan|atlas|golf|taos|id\.?4|beetle|touareg)/,
};
const OTHER_BODY = /\b(?:hatch(?:back)?|[35][- ]?(?:door|dr) hatch\w*|liftback|sport ?back|wagon|coupe|convertible|cabriolet|roadster|suv|sport utility|crossover|pick-?up|crew cab|minivan|mini-van|cargo van)\b/i;
const SEDAN = /\b(?:sedan|saloon|4[- ]?d(?:r|oor)? sedan)\b/i;
/** A hatchback sold under a sedan's name, which the ad reader reads as the sedan. */
const NAMESAKE = /\bcorolla (?:im|cross|hatchback)\b/i;
/** A gearbox the driver shifts. Not an automatic's "manual mode", nor the papers that come with the car. */
const MANUAL = /\b(?:(?:[4-7][- ]?sp(?:ee)?d\.?|[4-7])[- ]?manual|manual (?:trans(?:mission)?|gearbox)|stick[- ]?shift|[56][- ]?mt|(?:transmission|trans)\s*:?\s*(?:[4-7][- ]?sp(?:ee)?d\.? )?manual)\b(?! (?:mode|shift mode|override|shifting mode))/i;
const AUTO = /\b(?:automatic|auto(?:matic)?[- ]?(?:trans\w*|w\/|with)|cvt|e-?cvt|automated manual|dual[- ]clutch|dct|dsg|tiptronic|shiftronic|sportmatic)\b/i;
/** A page's own field, on a line by itself or as Craigslist writes it. */
const FIELD_BODY = /^\s*(?:body(?: ?style| type)?|type|vehicle type)\s*:?\s*\n?\s*(.{3,30})$/im;
const FIELD_TRANS = /^\s*trans(?:mission)?\s*:?\s*\n?\s*(.{3,40})$/im;

/** The words that name the car itself: a card's title line, a Craigslist address's title, the model and the trim. */
function named(c: Pick<MarketCar, "make" | "model" | "trim" | "url">, title: string): string {
  const slug = c.url ? /craigslist\.org\/(?:view\/)?d\/([^/]+)\//.exec(c.url)?.[1]?.replace(/-/g, " ") ?? "" : "";
  const line = title.split("\n").find((l) => /\b(?:19|20)\d\d\b/.test(l) && /[A-Za-z]{2}/.test(l)) ?? "";
  return [c.model, c.trim, line.slice(0, 160), slug].filter(Boolean).join(" | ");
}

export type ProfileMiss = "year" | "manual" | "body" | "title" | "model" | "powertrain" | "abroad";
/** Why the car can't be one of the profile's, by what its ad says; null when nothing it says rules it out. */
export function whyNotProfile(c: Pick<MarketCar, "year" | "make" | "model" | "trim" | "url" | "titleBranded" | "adText" | "adSays"> & { hybrid?: boolean | null; state?: string | null }, title = ""): ProfileMiss | null {
  if (c.year != null && c.year < NATIONWIDE_SEDAN.modelYearMin) return "year";
  const page = c.adText ?? "";
  const say = named(c, title || page.slice(0, 400));
  if (NATIONWIDE_SEDAN.automaticRequired) {
    if (c.adSays === "manual") return "manual";
    const field = FIELD_TRANS.exec(page)?.[1] ?? "";
    if ((MANUAL.test(say) && !AUTO.test(say)) || (/^(?:[4-7][- ]?sp(?:ee)?d\.? )?manual\b(?! (?:mode|shift))/i.test(field) && !AUTO.test(field) && !AUTO.test(say))) return "manual";
  }
  const make = (c.make ?? "").toLowerCase(), model = `${c.model ?? ""} ${c.trim ?? ""}`.toLowerCase().trim();
  if (c.adSays === "body") return "body";
  if (!SEDAN.test(say)) {
    const field = FIELD_BODY.exec(page)?.[1] ?? "";
    if ((make && c.model && NEVER_SEDAN[make]?.test(model)) || OTHER_BODY.test(say) || NAMESAKE.test(say) || (OTHER_BODY.test(field) && !SEDAN.test(field))) return "body";
  }
  if (NATIONWIDE_SEDAN.requireCleanTitle && c.titleBranded) return "title";
  if (abroad(c)) return "abroad";
  // Last, so a manual or a branded car is still said to be one.
  const said = title || page.slice(0, 200);
  const why = notSearched(c, said);
  if (why !== "model") return why;
  // "Yaris" for a Yaris iA: its title says which.
  const whole = namedCar(c, said);
  return whole === c ? why : notSearched(whole, said);
}

/**
 * A card the ad reader couldn't name, named by its own title line when that's one of the seeds ("2016 Scion iA"), and a
 * shorter reading of the same name made whole ("Yaris" for a Yaris iA, another car than the Yaris hatch).
 */
export function namedCar<C extends Pick<MarketCar, "make" | "model">>(c: C, title: string): C {
  const x = seedNamed(title);
  if (!x || (c.make === x.make && c.model === x.model)) return c;
  const same = (c.make ?? "").toLowerCase() === x.make.toLowerCase();
  const longer = !!c.model && x.model.toLowerCase().startsWith(`${c.model.toLowerCase()} `);
  return !c.model || (same && longer) ? { ...c, make: x.make, model: x.model } : c;
}
