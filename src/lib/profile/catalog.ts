import "server-only";

/**
 * Which EPA versions a car can still be, and what that says about its MPG, gearbox and body. Pure lookups over
 * ./epa.json (tools/build_sedans.py, FuelEconomy.gov's own file). Server-only: the list is big, and the browser only
 * ever needs the answer (./spec.ts).
 *
 * Nothing is inherited. A version leaves the list only when NHTSA's decode of the VIN rules it out (its engine, drive,
 * gearbox, trim, body or hybrid system); the seller's words never do. When a decoded fact matches no version at all,
 * the answer is "not listed", never the nearest one. So one 29 among the versions left keeps the car from passing.
 */
import raw from "./epa.json";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { driveOf } from "@/lib/fuel/parse";
import { decodedName, type Gearbox, type Spec } from "./spec";

type Row = [id: number, trany: number, kinds: number, displ: number | null, cyl: number | null, fuel: number, hybrid: number, mpg: number, cls: number, base: number];
export type EpaFile = { source: string; /** The day EPA made the file. */ made?: string; firstYear: number; classes: string[]; words: string[]; count: number; cars: Record<string, Record<string, Record<string, Row[]>>> };
const EPA = raw as unknown as EpaFile;
/** Versions in the list; 0 when it hasn't been built, and then no car has a rating. */
export const EPA_COUNT = EPA.count;

export type Variant = {
  id: number;
  year: number;
  make: string;
  /** EPA's name for it ("Camry Hybrid XLE/SE", "Civic 4Dr"). */
  model: string;
  transmission: string;
  gearbox: Gearbox | null;
  /** 4: all-wheel. F, R, 2: two-wheel. ?: not stated. */
  drive: string;
  displacementL: number | null;
  cylinders: number | null;
  fuel: string;
  hybrid: "hybrid" | "plugin" | "electric" | "none";
  /** The published whole number. For a plug-in, its gasoline rating; for an electric car it's MPGe and never compared. */
  mpg: number;
  epaClass: string;
};
export type CarAsked = { year: number | null; make: string | null; model: string | null; trim?: string | null; hybrid?: boolean | null; decoded?: DecodedVin | null };

const words = (s: string) => s.toLowerCase().replace(/([a-z])-(?=[a-z])/g, "$1").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const makeKey = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z]/g, "");
/** A model's words without the make some sources glue on ("Mazda3", "MAZDA3 4-Door"). */
const modelWords = (model: string, make: string) => {
  const m = makeKey(make);
  const w = words(model.replace(/(\d)\s*-?\s*(?:door|dr)\b/gi, "$1dr "));
  return w.flatMap((x, i) => (i === 0 && x === m ? [] : i === 0 && m && x.startsWith(m) && /^\d/.test(x.slice(m.length)) ? [x.slice(m.length)] : [x]));
};
/** Words in EPA's model names that say something other than the trim. */
const BODY_WORDS: Record<string, "sedan" | "other" | "four-door"> = { "4dr": "four-door", sedan: "sedan", "2dr": "other", "3dr": "other", "5dr": "other", coupe: "other", hatchback: "other", hatch: "other", wagon: "other", convertible: "other", sportback: "other" };
const DRIVE_WORDS = new Set(["2wd", "fwd", "rwd", "awd", "4wd"]);
/** The makers' own names for all-wheel drive: not a trim, so only a decoded drive rules such a version out. */
const AWD_NAMES = new Set(["4matic", "xdrive", "quattro", "4motion"]);
const POWER_WORDS = new Set(["hybrid", "plug", "in", "phev", "ev", "electric", "ffv"]);
/** Words that make it another car, not a version of the shorter name: a Yaris iA is no Yaris, a Prius c no Prius. */
const OTHER_CAR = new Set(["ia", "im", "c", "v", "prime", "gr", "cross", "matrix"]);

const GEARBOX: Record<string, Gearbox | undefined> = { A: "automatic", C: "cvt", M: "manual" };
const EPA_HYBRID: Record<string, Variant["hybrid"]> = { "": "none", hybrid: "hybrid", plugin: "plugin", electric: "electric" };

const variantOf = (epa: EpaFile, make: string, model: string, year: number, r: Row): Variant => ({
  id: r[0], year, make, model, transmission: epa.words[r[1]], gearbox: GEARBOX[epa.words[r[2]][0]] ?? null, drive: epa.words[r[2]][1] ?? "?",
  displacementL: r[3], cylinders: r[4], fuel: epa.words[r[5]], hybrid: EPA_HYBRID[epa.words[r[6]]] ?? "none", mpg: r[7], epaClass: epa.classes[r[8]],
});

/** The trims an EPA name covers ("XLE/SE" is either), without the words that say something else. */
function trimsOf(v: Variant, base: string[]): string[][] {
  const rest = v.model.replace(/(\d)\s*-?\s*(?:door|dr)\b/gi, "$1dr ").split("/").map((part, i) => {
    const w = modelWords(part, v.make);
    return (i === 0 ? w.slice(base.length) : w).filter((x) => !(x in BODY_WORDS) && !DRIVE_WORDS.has(x) && !AWD_NAMES.has(x) && !POWER_WORDS.has(x));
  });
  return rest.filter((x) => x.length > 0);
}
/** NHTSA's trim, as alternatives ("Sport/GX"); null when it's missing or only the maker's chassis code ("ZRE142L"). */
function decodedTrims(d: DecodedVin | null | undefined): string[][] | null {
  const parts = (d?.trim ?? "").split("/").map((x) => x.trim()).filter((x) => x && !/^[A-Z]{2,4}\d{2,3}[A-Z]?$/.test(x)).map((x) => words(x).filter((w) => !POWER_WORDS.has(w))).filter((x) => x.length);
  return parts.length ? parts : null;
}
const within = (a: string[], b: string[]) => a.every((x) => b.includes(x));

/** True when NHTSA's own record of the VIN says hybrid or plug-in. Not saying so settles nothing (older records leave it out). */
export const hybridByVin = (d: DecodedVin | null | undefined): boolean => ["hybrid", "plugin"].includes(hybridOf(d, null) ?? "");

function hybridOf(d: DecodedVin | null | undefined, adHybrid: boolean | null | undefined): Variant["hybrid"] | null {
  const e = d?.electrification ?? "";
  if (/\bPHEV\b|plug-?in/i.test(e)) return "plugin";
  if (/\bBEV\b|battery electric|FCEV|fuel cell/i.test(e)) return "electric";
  if (/HEV|hybrid/i.test(e) || /\bhybrid\b/i.test(`${d?.model ?? ""} ${d?.trim ?? ""}`)) return "hybrid";
  // Older decodes leave the hybrid system out, so an ad that says hybrid keeps both open. It never makes the car one.
  if (d?.model && /gasoline|diesel|flexible/i.test(d.fuel ?? "") && adHybrid !== true) return "none";
  return null;
}

/**
 * The EPA versions this car can still be. `ruledOut`: the decoded fact that matched none of them, and then the list is
 * empty: it's not a version EPA lists, so it has no rating here.
 */
export function variantsFor(c: CarAsked, epa: EpaFile = EPA): { variants: Variant[]; ruledOut: string | null } {
  const named = decodedName(c.decoded);
  const [make, family, year] = [named.make ?? c.make, named.model ?? c.model, c.decoded?.year ?? c.year];
  if (!make || !family || !year) return { variants: [], ruledOut: null };
  // NHTSA files a Mercedes by its class ("CLA-Class") with the badge as its trim ("CLA250"); EPA lists only the badge.
  const badge = /^mercedes-?benz$/i.test(make) ? /^[A-Z]{1,3}\d{2,3}[a-z]?\b/.exec(c.decoded?.trim ?? "")?.[0] : null;
  const model = badge ?? family;
  const entry = Object.keys(epa.cars).find((m) => makeKey(m) === makeKey(make));
  const own = modelWords(model, make);
  // The model's own words, without a hybrid word or a body word a source may add.
  const base = own.filter((x) => !POWER_WORDS.has(x) && !(x in BODY_WORDS) && !DRIVE_WORDS.has(x));
  if (!entry || !base.length) return { variants: [], ruledOut: null };
  let list = Object.entries(epa.cars[entry]).flatMap(([name, years]) => {
    const w = modelWords(name, entry);
    if (!base.every((x, i) => w[i] === x) || w.slice(base.length).some((x) => OTHER_CAR.has(x))) return [];
    return (years[String(year)] ?? []).map((r) => variantOf(epa, entry, name, year, r));
  });
  if (!list.length) return { variants: [], ruledOut: null };
  const d = c.decoded;
  /** Keeps what a decoded fact allows; nothing left means the car isn't one of these. */
  let ruledOut: string | null = null;
  const keep = (what: string, ok: (v: Variant) => boolean) => {
    if (ruledOut) return;
    list = list.filter(ok);
    if (!list.length) ruledOut = what;
  };
  const bodyWord = (v: Variant) => modelWords(v.model, v.make).map((x) => BODY_WORDS[x]).find(Boolean);
  const body = nhtsaBody(d);
  if (body === "sedan") keep("body", (v) => bodyWord(v) !== "other");
  if (body === "other") keep("body", (v) => bodyWord(v) !== "sedan" && bodyWord(v) !== "four-door");
  const power = hybridOf(d, c.hybrid);
  if (power) keep("hybrid system", (v) => v.hybrid === power);
  if (d?.displacementL) keep("engine", (v) => v.displacementL == null || Math.abs(v.displacementL - d.displacementL!) < 0.15);
  if (d?.cylinders) keep("engine", (v) => v.cylinders == null || v.cylinders === d.cylinders);
  if (d?.transmissionKind === "manual") keep("transmission", (v) => v.gearbox === "manual");
  if (d?.transmissionKind === "automatic") keep("transmission", (v) => (/cvt|continuously variable/i.test(d.transmission ?? "") ? v.gearbox === "cvt" : v.gearbox !== "manual"));
  const drive = driveOf(d?.driveType ?? null);
  if (drive) keep("drive", (v) => v.drive === "?" || (v.drive === "4") === (drive === "awd"));
  const trims = decodedTrims(d);
  if (trims) {
    const exact = (v: Variant) => trimsOf(v, base).some((t) => trims.some((mine) => within(t, mine)));
    const named2 = list.some(exact);
    // A name with no trim covers every trim EPA didn't list apart. "LE" may still be the "LE Eco".
    const fits = (v: Variant) => {
      const t = trimsOf(v, base);
      return t.length ? t.some((x) => trims.some((mine) => within(x, mine) || within(mine, x))) : !named2;
    };
    // NHTSA's trim isn't always one ("80 Series" is Toyota's own code for a 2025 Camry): a word EPA has nowhere tells no
    // version apart, so every one that's left stays possible.
    if (!ruledOut && list.some(fits)) list = list.filter(fits);
  }
  return { variants: ruledOut ? [] : list, ruledOut };
}

/** NHTSA's body class, only when its own door count agrees. "Hatchback/Liftback/Notchback" can be a four-door sedan shape: 5 doors settles it. */
function nhtsaBody(d: DecodedVin | null | undefined): "sedan" | "other" | null {
  const b = d?.body ?? "";
  if (/sedan|saloon/i.test(b)) return d?.doors === 5 ? null : "sedan";
  if (/hatchback|liftback|notchback/i.test(b)) return d?.doors === 5 || d?.doors === 3 ? "other" : null;
  return b && !/incomplete|not applicable/i.test(b) ? "other" : null;
}

const vpic = (pattern: string) => `https://vpic.nhtsa.dot.gov/api/vehicles/decodevinvalues/${pattern}?format=json`;
/**
 * Bodies reviewed by hand because a name or NHTSA's class alone would get them wrong, each with NHTSA's own record of a
 * real VIN pattern (read Dec 27, 2026). These cars were sold in the US as 5-door hatchbacks or wagons only.
 */
const REVIEWED: { make: RegExp; model: RegExp; from: number; to: number; text: string; source: string }[] = [
  { make: /^toyota$/, model: /^(?:corolla )?matrix$/, from: 2009, to: 2013, text: "The Matrix is a 5-door hatchback (NHTSA counts 5 doors, though it files the car as a sedan)", source: vpic("2T1KU4EE*AC*") },
  { make: /^pontiac$/, model: /^vibe$/, from: 2009, to: 2010, text: "The Vibe is a 5-door hatchback", source: vpic("5Y2SP6E8*AZ*") },
  { make: /^toyota$/, model: /^prius c$/, from: 2012, to: 2019, text: "The Prius c is a 5-door hatchback", source: vpic("JTDKDTB3*D1*") },
  { make: /^honda$/, model: /^fit$/, from: 2009, to: 2020, text: "The Fit is a 5-door hatchback", source: vpic("3HGGK5H5*FM*") },
  { make: /^mazda$/, model: /^2$/, from: 2011, to: 2014, text: "The Mazda2 is a 5-door hatchback", source: vpic("JM1DE1KY*D0*") },
  { make: /^scion$/, model: /^xd$/, from: 2008, to: 2014, text: "The xD is a 5-door hatchback", source: vpic("JTKKUPB4*D1*") },
];

function bodyOf(c: CarAsked, variants: Variant[]): Spec["body"] {
  const named = decodedName(c.decoded);
  const [make, model, year] = [named.make ?? c.make, named.model ?? c.model, c.decoded?.year ?? c.year];
  const name = make && model ? modelWords(model, make).join(" ") : "";
  const known = REVIEWED.find((x) => x.make.test(makeKey(make)) && x.model.test(name) && year != null && year >= x.from && year <= x.to);
  if (known) return { kind: "other", text: known.text, source: known.source };
  const source = "https://vpic.nhtsa.dot.gov/decoder/";
  const d = nhtsaBody(c.decoded);
  if (d === "sedan") return { kind: "sedan", text: "NHTSA's record of its VIN says sedan", source };
  if (d === "other") return { kind: "other", text: `NHTSA's record of its VIN says ${c.decoded!.body!.split("/")[0].toLowerCase()}`, source };
  // No body in the decode, but every EPA version of that name has the same non-sedan word ("Corolla Hatchback").
  if (c.decoded && variants.length && variants.every((v) => modelWords(v.model, v.make).some((x) => BODY_WORDS[x] === "other"))) return { kind: "other", text: `EPA lists it as ${variants[0].model}`, source: null };
  return { kind: "unknown", text: c.decoded?.body ? `NHTSA files it as ${c.decoded.body}${c.decoded.doors ? ` with ${c.decoded.doors} doors` : ""}, which doesn't settle whether it's a sedan` : "No official record says whether it's a sedan yet", source: null };
}

/** What tells the versions that reach `min` from the ones that don't. */
function openOf(list: Variant[], min: number): string[] {
  const by = (f: (v: Variant) => string) => {
    const [over, under] = [new Set(list.filter((v) => v.mpg >= min).map(f)), new Set(list.filter((v) => v.mpg < min).map(f))];
    return over.size > 0 && under.size > 0 && [...over].some((x) => !under.has(x));
  };
  return [
    by((v) => v.hybrid) ? "whether it's the hybrid" : null,
    by((v) => `${v.displacementL} ${v.cylinders}`) ? "engine" : null,
    by((v) => `${v.gearbox}`) || by((v) => v.transmission) ? "transmission" : null,
    by((v) => String(v.drive === "4")) ? "drive" : null,
    by((v) => v.model) ? "trim" : null,
  ].filter((x): x is string => !!x);
}

/** Everything the policy needs to know about what the car is. `min`: the policy's combined MPG, for what's left to settle. */
export function specFor(c: CarAsked, min: number, epa: EpaFile = EPA): Spec {
  const { variants } = variantsFor(c, epa);
  const d = c.decoded;
  const said: Gearbox | null = d?.transmissionKind === "manual" ? "manual" : d?.transmissionKind === "automatic" ? (/cvt|continuously variable/i.test(d.transmission ?? "") ? "cvt" : "automatic") : null;
  const every = [...new Set(variants.map((v) => v.gearbox))];
  // Only a decoded car: an ad's own name could be the wrong version.
  const listed = d?.model && every.length && !every.includes(null) ? (every as Gearbox[]) : [];
  const power = [...new Set(variants.map((v) => v.hybrid))];
  const decodedPower = hybridOf(d, c.hybrid);
  const electric = decodedPower === "electric" || (variants.length > 0 && power.every((p) => p === "electric"));
  const burning = variants.filter((v) => v.hybrid !== "electric");
  const mpg = electric || !burning.length ? null : { low: Math.min(...burning.map((v) => v.mpg)), high: Math.max(...burning.map((v) => v.mpg)), ids: burning.map((v) => v.id).slice(0, 12), open: openOf(burning, min) };
  return {
    body: bodyOf(c, variants),
    gearbox: said ? { kinds: [said], from: "vin" } : { kinds: listed, from: listed.length ? "epa" : null },
    mpg,
    noMpg: mpg ? null : electric ? "electric" : "not-listed",
    hybrid: decodedPower ?? (power.length === 1 ? power[0] : "unknown"),
  };
}
