/**
 * "What breaks next" (plan step 6): for a Camry Hybrid or Accord Hybrid model year, the parts its owners report to
 * NHTSA, at what miles, set against this car's miles, and the maker's service bulletins and warranty extensions for
 * those parts. Pure: the data comes in (data.json, built monthly by engines/breaks from NHTSA's flat files).
 *
 * Accuracy:
 * - Hybrids only: each complaint's VIN decoded by NHTSA (most Camry Hybrid complaints are filed as plain "Camry").
 * - A count of owner reports, never a failure rate: the more cars sold, the more reports. The wording says so.
 * - The miles are the middle half of the reports that gave miles; under 5 such reports, no window is claimed.
 * - A bulletin is the maker's document for that part and model year; it says what was fixed, not that this car had
 *   the fault. The question is always "was it done?".
 */

import { generationOf, noHybridThatYear } from "@/lib/cars/generations";

export type BreaksFamily = "camry-hybrid" | "accord-hybrid";

export const BREAKS_FAMILIES: Record<BreaksFamily, { make: string; model: string; label: string; from: number }> = {
  "camry-hybrid": { make: "Toyota", model: "Camry", label: "Camry Hybrid", from: 2012 },
  "accord-hybrid": { make: "Honda", model: "Accord", label: "Accord Hybrid", from: 2014 },
};

export type RawBulletin = { id: string; nhtsa: string; type: string; date: string; summary: string; fix?: boolean };
export type RawPart = {
  part: string;
  sub?: string;
  n: number;
  crash: number;
  fire: number;
  withMiles: number;
  miles: number[] | null;
  bands: number[];
  bulletins: RawBulletin[];
};
export type BreaksData = { v: number; built: string; sources: string[]; cars: Record<string, Record<string, { n: number; parts: RawPart[] }>> };

/** Where this car's miles sit against the miles owners reported the problem at. */
export type MilesWhere = "now" | "ahead" | "past" | "unknown";

/** `fix`: the document describes a repair, a part or a software update (so "was it done?" is the question). */
export type BreaksBulletin = { id: string; warranty: boolean; fix: boolean; date: string; summary: string };

/** What to say after a bulletin: ask whether a fix was done, else have the mechanic look. */
export const bulletinAsk = (b: Pick<BreaksBulletin, "fix">) => (b.fix ? "Ask whether it was done." : "Ask the mechanic about it.");

export type BreaksItem = {
  key: string;
  /** "Brakes". */
  part: string;
  /** The detail most of the reports name ("12V battery"), when most name one. */
  detail: string | null;
  complaints: number;
  crashOrFire: number;
  where: MilesWhere;
  /** The middle half of the reported miles, or null when too few reports gave miles. */
  range: [number, number] | null;
  /** One plain sentence about when owners report it, against this car's miles. */
  whenText: string;
  /** What to look at. */
  check: string;
  bulletins: BreaksBulletin[];
};

export type BreaksReport = {
  family: BreaksFamily;
  /** "2014 Camry Hybrid". */
  name: string;
  maker: string;
  year: number;
  /** Every complaint for the model year (hybrids), not only the parts listed. */
  complaints: number;
  miles: number | null;
  items: BreaksItem[];
  /** Every part's own count, most reported first (`items` holds only the few most pressing at this car's miles). */
  counts?: { key: string; n: number; range: [number, number] | null }[];
  /** When the data was built (YYYY-MM-DD). */
  built: string;
};

const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The family a car belongs to, when it's a hybrid one of them (never a plug-in, never a year with no hybrid). */
export function breaksFamily(car: { make: string | null; model: string | null; year: number | null; hybrid: boolean | null }): BreaksFamily | null {
  if (!car.year) return null;
  const all = !!generationOf(car.make, car.model, car.year)?.allHybrid;
  if (car.hybrid !== true && !all) return null;
  if (noHybridThatYear(car.make, car.model, car.year)) return null;
  for (const [fam, f] of Object.entries(BREAKS_FAMILIES) as [BreaksFamily, (typeof BREAKS_FAMILIES)[BreaksFamily]][]) {
    const model = key(car.model).replace(/hybrid$/, "");
    if (key(car.make) === key(f.make) && model === key(f.model) && car.year >= f.from) return fam;
  }
  return null;
}

/** NHTSA's part names in plain words. */
const PART_NAMES: Record<string, string> = {
  "SERVICE BRAKES": "Brakes",
  "ELECTRICAL SYSTEM": "Electrical system",
  ENGINE: "Engine",
  "POWER TRAIN": "Transmission and drive",
  STEERING: "Steering",
  "AIR BAGS": "Airbags",
  STRUCTURE: "Body",
  SEATS: "Seats",
  "SEAT BELTS": "Seat belts",
  "VEHICLE SPEED CONTROL": "Cruise control and accelerator",
  "FORWARD COLLISION AVOIDANCE": "Automatic emergency braking",
  "LANE DEPARTURE": "Lane-keeping assist",
  "FUEL/PROPULSION SYSTEM": "Fuel and hybrid drive",
  "HYBRID PROPULSION SYSTEM": "Hybrid system",
  "VISIBILITY/WIPER": "Visibility and wipers",
  VISIBILITY: "Visibility",
  SUSPENSION: "Suspension",
  WHEELS: "Wheels",
  TIRES: "Tires",
  "ELECTRONIC STABILITY CONTROL (ESC)": "Stability control",
  "BACK OVER PREVENTION": "Backup camera and sensors",
  "EXTERIOR LIGHTING": "Lights",
  "LATCHES/LOCKS/LINKAGES": "Doors, locks and latches",
  "PARKING BRAKE": "Parking brake",
};

/** What to look at, per part (first match wins). */
const CHECKS: [RegExp, string][] = [
  [/hybrid|fuel\/propulsion/i, "Hybrid and engine warning lights stay off; it moves off on electric power at low speed; ask for the hybrid battery's health check and keep the battery cooling vent clear."],
  [/power ?train/i, "Smooth, quiet acceleration with no shudder, clunk or warning light; scan for transmission codes."],
  [/engine/i, "Cold start, idle, leaks, smoke and coolant level, no warning lights; scan for stored codes."],
  [/electrical/i, "12V battery and charging, every light, window, lock, screen and warning lamp."],
  [/brake/i, "Pedal feel, noise, pulling, pad and rotor wear; no brake or ABS warning light."],
  [/steering/i, "Play, clunks or a notchy feel, power assist working at low speed."],
  [/suspension|wheel/i, "Clunks over bumps, worn bushings, bent wheels, uneven tire wear."],
  [/air ?bag/i, "The airbag light goes off after start-up; check for open airbag recalls."],
  [/structure/i, "Paint peeling or repaint, rust, water stains or a musty smell inside."],
  [/collision|lane|back ?over|speed control|stability/i, "No warning messages; radar and camera clean and working on the test drive."],
  [/visibility|wiper|light/i, "All lights, wipers and windows work; no fogged or cracked lenses."],
  [/seat|belt|latch|lock/i, "Every seat adjusts, every belt latches and retracts, doors and hood latch properly."],
  [/tire/i, "Tread depth, even wear, and the date code (replace if over about 6 years old)."],
];

const WHERE_RANK: Record<MilesWhere, number> = { now: 0, ahead: 1, unknown: 2, past: 3 };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const fmtMiles = (n: number) => (n < 1_000 ? "under 1,000" : n.toLocaleString("en-US"));

/** "12V/24V/48V BATTERY" → "12V/24V/48V battery". */
function detailText(sub: string | undefined, part: string): string | null {
  if (!sub || /^(unknown|other)/i.test(sub) || key(sub) === key(part)) return null;
  return sub
    .split(" ")
    .map((w) => (/\d/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

// A bulletin that changes something on the car: a part, a repair, a software update, longer coverage.
const FIX = /replac|update|repair|reprogram|re-?flash|install|extend|coverage|countermeasure|improve|modif|new (part|software|calibration)|has been (developed|made)|remediat/i;

function bulletinOf(b: RawBulletin): BreaksBulletin {
  const m = /^(\d{4})(\d{2})/.exec(b.date);
  const month = m ? Number(m[2]) : 0;
  return {
    id: b.id,
    warranty: /warranty/i.test(b.type),
    fix: b.fix ?? (/warranty/i.test(b.type) || FIX.test(b.summary)),
    date: m && month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${m[1]}` : "",
    summary: b.summary,
  };
}

/** Where most of a part's reports fall, when at least five gave the miles. */
const rangeOf = (p: RawPart): [number, number] | null => (p.miles && p.miles.length === 3 && p.withMiles >= 5 ? [p.miles[0], p.miles[2]] : null);

/** When owners mostly reported a part, against this car's miles; null when too few reports say. */
export const whenText = (range: [number, number] | null, miles: number | null): string | null => (range ? whenOf(range, miles).text : null);

function whenOf(range: [number, number] | null, miles: number | null): { where: MilesWhere; text: string } {
  if (!range) return { where: "unknown", text: "Too few of these reports gave the miles to say when it tends to happen." };
  const [lo, hi] = range;
  const span = lo === hi ? `about ${fmtMiles(lo)} miles` : lo < 1_000 ? `up to ${fmtMiles(hi)} miles` : `${fmtMiles(lo)}–${fmtMiles(hi)} miles`;
  if (miles == null) return { where: "unknown", text: `Owners mostly reported it at ${span}.` };
  if (miles < lo) return { where: "ahead", text: `Owners mostly reported it at ${span}; this car (${fmtMiles(miles)}) hasn't reached that yet.` };
  if (miles <= hi) return { where: "now", text: `Owners mostly reported it at ${span}, right where this car is (${fmtMiles(miles)}).` };
  return { where: "past", text: `Owners mostly reported it at ${span}, before this car's ${fmtMiles(miles)}: ask whether it happened and was fixed.` };
}

/** The report for one car, or null when the data has nothing for it. `max` parts, the most pressing first. */
export function breaksFor(
  data: BreaksData,
  car: { make: string | null; model: string | null; year: number | null; miles: number | null; hybrid: boolean | null },
  max = 5,
): BreaksReport | null {
  const family = breaksFamily(car);
  if (!family || !car.year) return null;
  const y = data.cars[family]?.[String(car.year)];
  if (!y || y.parts.length === 0) return null;
  const miles = car.miles != null && car.miles >= 0 && car.miles < 1_000_000 ? car.miles : null;
  const items: BreaksItem[] = y.parts
    .filter((p) => p.n > 0 && !/^unknown/i.test(p.part))
    .map((p) => {
      const range = rangeOf(p);
      const when = whenOf(range, miles);
      return {
        key: p.part,
        part: PART_NAMES[p.part] ?? p.part.charAt(0) + p.part.slice(1).toLowerCase(),
        detail: detailText(p.sub, PART_NAMES[p.part] ?? p.part),
        complaints: p.n,
        crashOrFire: Math.max(p.crash, p.fire),
        where: when.where,
        range,
        whenText: when.text,
        check: CHECKS.find(([re]) => re.test(p.part))?.[1] ?? "Ask the mechanic to look at it on the inspection.",
        bulletins: (p.bulletins ?? []).map(bulletinOf),
      };
    })
    .sort((a, b) => WHERE_RANK[a.where] - WHERE_RANK[b.where] || b.complaints - a.complaints || a.key.localeCompare(b.key))
    .slice(0, max);
  if (items.length === 0) return null;
  const counts = y.parts.filter((p) => p.n > 0 && !/^unknown/i.test(p.part)).map((p) => ({ key: p.part, n: p.n, range: rangeOf(p) })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  const f = BREAKS_FAMILIES[family];
  return { family, name: `${car.year} ${f.label}`, maker: f.make, year: car.year, complaints: y.n, miles, items, counts, built: data.built };
}

/** The same report for other miles (the buyer corrected them on the page): each window and the order worked out again. */
export function atMiles(r: BreaksReport | null | undefined, miles: number | null): BreaksReport | null {
  if (!r) return null;
  const m = miles != null && miles >= 0 && miles < 1_000_000 ? miles : null;
  if (m === r.miles) return r;
  const items = r.items
    .map((i) => {
      const when = whenOf(i.range, m);
      return { ...i, where: when.where, whenText: when.text };
    })
    .sort((a, b) => WHERE_RANK[a.where] - WHERE_RANK[b.where] || b.complaints - a.complaints || a.key.localeCompare(b.key));
  return { ...r, miles: m, items };
}

/** Whether a part is the one owners report most. The list leads with what's pressing at this car's miles, which isn't always it. */
const isMost = (r: BreaksReport, i: BreaksItem) => i.complaints >= Math.max(...(r.counts?.length ? r.counts.map((x) => x.n) : r.items.map((x) => x.complaints)));

/** The one question for the seller: the most pressing part, and the maker's fix when there is one. */
export function breaksQuestion(r: BreaksReport | null): string | null {
  const top = r?.items.find((i) => i.where !== "past" || i.bulletins.length) ?? r?.items[0];
  if (!r || !top) return null;
  const part = top.detail ? `${top.part.toLowerCase()} (${top.detail})` : top.part.toLowerCase();
  const fix = top.bulletins.find((b) => b.fix);
  const doc = fix ? ` ${r.maker} ${fix.warranty ? "extended the warranty for it" : "issued a service bulletin for it"} (${fix.id}).` : "";
  return `Owners of the ${r.name} ${isMost(r, top) ? "most often" : "often"} report problems with the ${part}.${doc} Has it had any trouble or repairs there, and do you have the records?`;
}

/** One sentence for the verdict's evidence: the most pressing part, its window against this car, and the maker's fix. */
export function breaksFact(r: BreaksReport | null): string | null {
  const top = r?.items.find((i) => i.where !== "past" || i.bulletins.length) ?? r?.items[0];
  if (!r || !top) return null;
  const fix = top.bulletins.find((b) => b.fix);
  const doc = fix ? ` ${r.maker} ${fix.warranty ? "warranty extension" : "bulletin"} ${fix.id} covers it: ask whether it was done.` : "";
  return `Owners of the ${r.name} ${isMost(r, top) ? "most report" : "report"} the ${top.part.toLowerCase()}${top.detail ? ` (${top.detail})` : ""} to NHTSA: ${top.complaints} ${top.complaints === 1 ? "report" : "reports"} (a count of reports, not a failure rate). ${top.whenText}${doc}`;
}

/** Plain text for the copied checklist. */
export function breaksText(r: BreaksReport): string[] {
  return r.items.map((i) => {
    const fixes = i.bulletins.map((b) => ` ${r.maker} ${b.warranty ? "warranty extension" : "bulletin"} ${b.id}${b.date ? ` (${b.date})` : ""}: ${b.summary} ${bulletinAsk(b)}`).join("");
    return `- ${i.part}${i.detail ? ` (mostly ${i.detail})` : ""}: ${i.complaints} owner ${i.complaints === 1 ? "report" : "reports"}. ${i.whenText} Check: ${i.check}${fixes}`;
  });
}
