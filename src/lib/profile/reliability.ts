/**
 * How well a car's reliability is supported, as a group with its evidence, never a score (the owner's profile, section 6).
 * First this car's own evidence: its service records, battery test, recalls and mechanical checks, as the decision's gates
 * read them. Then what's published about its model and powertrain. No brand is taken as reliable without a source, and its
 * miles aren't counted here: they have their own two places in the order (./rank). Owner complaints are counts, not rates
 * (nobody publishes how many of each were on the road), so they're shown as what to look at and move nothing. Pure.
 */
import type { BreaksReport } from "@/lib/breaks/breaks";
import type { SourceRef } from "@/lib/sources";
import type { Gate, GateId } from "./types";

/** In order: the better supported first. */
export const GROUPS = ["well-supported", "supported", "mixed", "not-enough", "against"] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_TEXT: Record<Group, string> = {
  "well-supported": "Its own records hold up, and its model lasts longer than most",
  supported: "Its own records hold up; little is published about its model either way",
  mixed: "Its own records hold up, but fewer of its model last than most",
  "not-enough": "Not enough evidence yet",
  against: "Something is known against it",
};
export type Support = { about: "condition" | "powertrain" | "gap" | "watch"; text: string; source: SourceRef | null; evidence: string[] };
export type Reliability = { group: Group; text: string; support: Support[] };

/**
 * The share of each sedan expected to reach 250,000 miles, from the odometers of 395 million cars, so it's already a rate
 * and not a count (published 2026-09-15, read 2026-12-27). The whole model over all its years: support, never proof about
 * one car or one generation, and people who drive more also raise it. A model not listed there has no figure here.
 */
export const LASTS = {
  source: { name: "iSeeCars: longest-lasting cars study, September 2026", href: "https://www.iseecars.com/longest-lasting-cars-study" } satisfies SourceRef,
  every: 5.4,
  cars: 3.4,
  share: {
    "toyota avalon": 23.2, "honda accord hybrid": 18.5, "lexus is": 17.5, "toyota avalon hybrid": 17.4, "honda civic": 15, "acura ilx": 12.4, "toyota camry hybrid": 11.5, "toyota camry": 8.8, "honda accord": 8.4,
    "toyota corolla": 5.4, "lexus es hybrid": 5.1, "volkswagen jetta": 5.1, "nissan altima": 4.4, "lexus es": 4.1, "nissan maxima": 4, "mazda mazda3": 3.9, "hyundai sonata hybrid": 0.3,
  } as Record<string, number>,
};

type Car = { make: string | null; model: string | null; hybrid: boolean | null };
export function lasting(c: Car): number | null {
  if (!c.make || !c.model || c.hybrid == null) return null;
  const plain = c.model.toLowerCase().replace(/\bhybrid\b/g, " ").replace(/\s+/g, " ").trim();
  // A plug-in or a hatch isn't the car that was counted.
  if (/plug-?in|prime|hatch|\bphev\b/.test(plain)) return null;
  // "ES 300h" and "IS 250" are the ES and the IS.
  const model = /^lexus$/i.test(c.make) ? plain.replace(/^(es|is)\s?\d{3}h?$/, "$1") : /^mazda$/i.test(c.make) && plain === "3" ? "mazda3" : plain;
  return LASTS.share[`${c.make.toLowerCase()} ${model}${c.hybrid ? " hybrid" : ""}`] ?? null;
}

const OWN: { id: GateId; name: string }[] = [{ id: "service", name: "service records" }, { id: "battery", name: "hybrid battery test" }, { id: "recalls", name: "recalls" }, { id: "mechanical", name: "mechanical check" }];

export function reliabilityOf(i: { car: Car; gates: Pick<Gate, "id" | "state" | "text" | "evidence">[]; breaks?: BreaksReport | null }): Reliability {
  const support: Support[] = [];
  let group: Group | null = null;
  for (const { id, name } of OWN) {
    const g = i.gates.find((x) => x.id === id);
    if (g?.state === "na") continue;
    // A pass with nothing behind it is a claim, not evidence.
    if (g?.state === "pass" && g.evidence.length) support.push({ about: "condition", text: g.text, source: null, evidence: g.evidence });
    else if (g?.state === "fail" || g?.state === "conflict") {
      group = "against";
      support.push({ about: "condition", text: g.text, source: null, evidence: g.evidence });
    } else {
      group ??= "not-enough";
      support.push({ about: "gap", text: `No evidence yet: ${name}`, source: null, evidence: [] });
    }
  }
  const share = lasting(i.car);
  if (share != null) support.push({ about: "powertrain", text: `${share}% of them are expected to reach 250,000 miles, against ${LASTS.cars}% of passenger cars and ${LASTS.every}% of all vehicles`, source: LASTS.source, evidence: [] });
  else support.push({ about: "gap", text: "No published figure on how long this version lasts", source: null, evidence: [] });
  const top = i.breaks?.items[0];
  if (top) support.push({ about: "watch", text: `Owners most often report its ${top.part.toLowerCase()} to NHTSA (${top.complaints} reports, a count and not a rate). ${top.check}`, source: { name: "NHTSA owner complaints", href: "https://www.nhtsa.gov/nhtsa-datasets-and-apis" }, evidence: [] });
  // With no gate that applies there's no evidence about this car at all.
  if (!support.some((s) => s.about === "condition")) group ??= "not-enough";
  group ??= share == null ? "supported" : share > LASTS.every ? "well-supported" : share < LASTS.cars ? "mixed" : "supported";
  return { group, text: GROUP_TEXT[group], support };
}
