/**
 * The price model's features (plan step 5): one car as numbers, the same way for training (the server hands the
 * trainer ready-made rows, /api/collector op `train_rows`) and for pricing a car on the site, so the two can't drift.
 * Pure.
 *
 * A missing fact is NaN (the model learned where unknown cars go), never a guess.
 */

import type { MarketCar } from "@/lib/deal/market";
import { trimFrom } from "@/lib/deal/collect";
import { trimKey } from "@/lib/searches/price-model";

/** Bump when the features change: a model trained on other features is never used. */
export const FEATURES_VERSION = 1;

const TRIMS = ["LE", "SE", "XLE", "XSE", "EX", "EX-L", "TOURING", "SPORT"] as const;

export const FEATURES = [
  "year",
  "miles_k",
  "accord",
  ...TRIMS.map((t) => `trim_${t.toLowerCase().replace("-", "")}`),
  "dealer",
  "region_ne",
  "region_mw",
  "region_w",
] as const;

/**
 * The trainer's monotone rules (+1: the price can only rise with it, -1: only fall): a newer year never makes a car
 * cheaper and more miles never make it dearer, so the model can't learn a quirk of a few listings the other way.
 */
export const MONOTONE: number[] = FEATURES.map((f) => (f === "year" ? 1 : f === "miles_k" ? -1 : 0));

/** How the parts are named on the page (each feature's share is summed into its group). */
export const GROUPS = ["Model year", "Miles", "Model", "Trim", "Seller", "Region"] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_OF: Group[] = FEATURES.map((f) =>
  f === "year" ? "Model year" : f === "miles_k" ? "Miles" : f === "accord" ? "Model" : f.startsWith("trim_") ? "Trim" : f === "dealer" ? "Seller" : "Region",
);

const REGION: Record<string, "NE" | "MW" | "S" | "W"> = {};
for (const s of "CT ME MA NH RI VT NJ NY PA".split(" ")) REGION[s] = "NE";
for (const s of "IL IN MI OH WI IA KS MN MO NE ND SD".split(" ")) REGION[s] = "MW";
for (const s of "DE DC FL GA MD NC SC VA WV AL KY MS TN AR LA OK TX".split(" ")) REGION[s] = "S";
for (const s of "AZ CO ID MT NV NM UT WY AK CA HI OR WA".split(" ")) REGION[s] = "W";

export type FeatureCar = Pick<MarketCar, "make" | "model" | "year" | "miles" | "trim" | "seller" | "state"> & { adText?: string };

/** The car's trim among the ones the model knows ("Hybrid XLE" → "XLE"), else null. */
export function modelTrim(c: Pick<FeatureCar, "trim" | "adText">): (typeof TRIMS)[number] | null {
  const raw = trimKey(c.trim) ?? (c.adText ? trimKey(trimFrom(c.adText.slice(0, 600))) : null);
  const t = raw === "EXL" ? "EX-L" : raw;
  return (TRIMS as readonly string[]).includes(t ?? "") ? (t as (typeof TRIMS)[number]) : null;
}

/** The car as the model's numbers (NaN = not known). */
export function encode(c: FeatureCar): number[] {
  const trim = modelTrim(c);
  const region = c.state ? REGION[c.state.toUpperCase()] : undefined;
  const regionKnown = region != null;
  const accord = /honda/i.test(c.make ?? "") || /accord/i.test(c.model ?? "") ? 1 : 0;
  return [
    c.year ?? NaN,
    c.miles != null ? c.miles / 1_000 : NaN,
    accord,
    ...TRIMS.map((t) => (trim == null ? NaN : trim === t ? 1 : 0)),
    c.seller === "dealer" ? 1 : c.seller === "private" ? 0 : NaN,
    regionKnown ? (region === "NE" ? 1 : 0) : NaN,
    regionKnown ? (region === "MW" ? 1 : 0) : NaN,
    regionKnown ? (region === "W" ? 1 : 0) : NaN,
  ];
}

/** The car's words for each group, for the page ("Miles" → "140,000 miles"). */
export function groupWords(c: FeatureCar): Record<Group, string> {
  const trim = modelTrim(c);
  const region = c.state ? REGION[c.state.toUpperCase()] : undefined;
  return {
    "Model year": c.year != null ? String(c.year) : "year not known",
    Miles: c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "miles not known",
    Model: /honda/i.test(c.make ?? "") || /accord/i.test(c.model ?? "") ? "Accord Hybrid" : "Camry Hybrid",
    Trim: trim ?? "trim not known",
    Seller: c.seller === "dealer" ? "dealer" : c.seller === "private" ? "private seller" : "seller not known",
    Region: region ? { NE: "the Northeast", MW: "the Midwest", S: "the South", W: "the West" }[region] : "region not known",
  };
}
