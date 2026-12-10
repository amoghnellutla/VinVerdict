/**
 * How sure VinVerdict is that a listed car has a clean title and no accidents: the label the value models train on
 * (Amogh, 2026-12-09: "strictly clean title cars and no accidents very important"). Worked out when the data is read,
 * so a later finding (a web record, a history check) re-labels an old row. Pure.
 *
 * - verified: the owner's history check says clean title, no accidents;
 * - clean: a clean title on record (Carfax's flag from the feed, or the listing's own words) and no accident mentioned,
 *   and nothing below says otherwise;
 * - unknown: nothing on record either way;
 * - branded: a salvage, total-loss, theft, flood or brand record found online, the listing's own brand or accident words,
 *   a dealer-page brand, or the owner's "problem" / NICB record.
 * The value models learn only from "verified" and "clean"; "unknown" is a cross-check; "branded" never teaches value.
 */
import type { MarketCar } from "@/lib/deal/market";
import { parseListing } from "@/lib/listing/parse";

export type CleanLabel = "verified" | "clean" | "unknown" | "branded";

export type LabelInputs = {
  car: Pick<MarketCar, "cleanTitle" | "accident" | "adText">;
  /** The VIN's web research verdict, when it was searched. */
  research?: "problem" | "damage" | "none" | null;
  /** The owner's own checks (the tracker). */
  history?: "clean" | "problem" | null;
  nicb?: "record" | "none" | null;
  /** The dealer's own page stated a brand or raised a title question. */
  pageWords?: "stop" | "check" | null;
};

const BRANDS = new Set(["salvage", "rebuilt", "flood", "lemon", "branded"]);

export function cleanLabel(i: LabelInputs): CleanLabel {
  const read = i.car.adText ? parseListing(i.car.adText) : null;
  const branded =
    i.research === "problem" || i.research === "damage" || i.history === "problem" || i.nicb === "record" || i.pageWords != null ||
    i.car.accident === "reported" || (read != null && (BRANDS.has(read.titleStatus) || read.accident === "reported"));
  if (branded) return "branded";
  if (i.history === "clean") return "verified";
  const cleanTitle = i.car.cleanTitle === true || read?.titleStatus === "clean";
  return cleanTitle ? "clean" : "unknown";
}

/** Only these teach the value models what a clean car is worth. */
export const TRAINS_VALUE = (l: CleanLabel) => l === "verified" || l === "clean";
