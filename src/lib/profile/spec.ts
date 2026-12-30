/**
 * What a car is, for the buyer policy: its body, its gearbox and the EPA ratings it can still have. Worked out on the
 * server from NHTSA's decode and EPA's list (./catalog.ts) and kept with the found car, so the decision itself never
 * loads that list. Types and the one name fix both sides need. Pure, safe in the browser.
 */
import type { DecodedVin } from "@/lib/nhtsa/parse";
import type { Schedule } from "./service";
import type { Money } from "./types";

export type Gearbox = "automatic" | "cvt" | "manual";
export type Spec = {
  body: { kind: "sedan" | "other" | "unknown"; text: string; source: string | null };
  /** Every gearbox the car can still have. `from`: what narrowed it; "epa" when every version sold had the same kind. */
  gearbox: { kinds: Gearbox[]; from: "vin" | "epa" | null };
  /** Combined MPG as published, over every EPA version the car can still be. Null: none matched, or it runs on no fuel. */
  mpg: { low: number; high: number; ids: number[]; /** What tells the versions apart ("engine", "transmission", "drive", "trim"). */ open: string[] } | null;
  /** Why there's no number, when there isn't. */
  noMpg: "electric" | "not-listed" | null;
  hybrid: "hybrid" | "plugin" | "electric" | "none" | "unknown";
};

/** EPA's page for one version. */
export const epaUrl = (id: number) => `https://www.fueleconomy.gov/feg/noframes/${id}.shtml`;

/** NHTSA files Scion under its maker ("TOYOTA", "Scion iA"); ads and EPA say make Scion, model iA. */
export function decodedName(d: Pick<DecodedVin, "make" | "model"> | null | undefined): { make: string | null; model: string | null } {
  const m = /^scion\s+(.+)$/i.exec(d?.model ?? "");
  return m && /^toyota$/i.test(d?.make ?? "") ? { make: "Scion", model: m[1] } : { make: d?.make ?? null, model: d?.model ?? null };
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");
/** A BMW the ad names by its family and NHTSA by its badge ("3 Series", "328d"), or the other way round. */
export function sameFamily(ad: string, nhtsa: string, make: string | null | undefined): boolean {
  const [a, b] = [plain(ad), plain(nhtsa)];
  const family = (x: string) => (/^bmw$/i.test(make ?? "") ? /^(\d)(?:series|\d\d(?!\d))/.exec(x)?.[1] ?? null : null);
  return (a.endsWith("series") || b.endsWith("series")) && family(a) !== null && family(a) === family(b);
}
/** Whether an ad's model and NHTSA's are one car's: either name starts with the other ("Camry", "Camry Hybrid"), or one family. */
export const sameModel = (ad: string, nhtsa: string, make: string | null | undefined): boolean =>
  plain(ad).startsWith(plain(nhtsa)) || plain(nhtsa).startsWith(plain(ad)) || sameFamily(ad, nhtsa, make);

/**
 * What the server adds to a found car while the owner's policy is on (./stamp.ts). A row that has it is always judged by
 * the policy (lib/searches/eligibility `decide`), so a page that forgets to pass the policy can't fall back to older rules.
 */
export type BuyerRow = {
  /** `policyRev` of the policy it was made for. */
  rev: string;
  spec: Spec;
  /** NHTSA's decode of its VIN, as far as the gates need it. `clean`: the decoder reported no error. */
  vin: { year: number | null; clean: boolean; note: string } | null;
  /** The money worked out for it, and its maker's service schedule, when there are any. */
  money?: Money;
  /** The miles a year he set (Settings), for how long it's likely to last; null when he hasn't. */
  yearly?: number | null;
  schedule?: Schedule;
  /** A private seller shown to hold the title: when, and what showed it. */
  titleHolder?: { at: string; label: string };
};
