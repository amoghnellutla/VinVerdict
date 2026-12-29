/**
 * The buyer policy: one versioned set of requirements for one owner's nationwide search (nationwide-sedan.v1.json is
 * the only copy; nothing else restates its numbers). It is on for an owner while his account has an active saved search
 * with the marker name below, which both the site and the PC collector already read, so it needs no database change,
 * belongs to that login only, and pausing that one search turns all of it off. Pure.
 */
import raw from "./nationwide-sedan.v1.json";
import type { SavedSearch, SearchInput } from "@/lib/searches/match";

export type ExcludedUse = "rental" | "corporate_fleet" | "rideshare" | "government";
export type RankKey = "reliability" | "combined_mpg" | "cash_price" | "remaining_life" | "odometer" | "five_year_cost";
export type BuyerPolicy = {
  profile: "nationwide-sedan";
  version: number;
  scope: "US_50_STATES_AND_DC";
  radiusMiles: number | null;
  scheduleHoursUTC: number[];
  modelYearMin: number;
  bodyStyles: string[];
  automaticRequired: boolean;
  epaCombinedMpgMin: number;
  odometerMax: number | null;
  hardPriceCeilingUsd: number | null;
  ownershipHorizon: "until_uneconomical";
  requireCleanTitle: boolean;
  maxReportedAccidents: number;
  maxReportedDamageEvents: number;
  /** Previous owners. "Total owners" is another number: never read one as the other. */
  priorOwnersMax: number;
  excludeUses: ExcludedUse[];
  excludePriorWholesaleAuction: boolean;
  completeServiceRecordsRequired: boolean;
  hybridBatteryTest: "excellent_documented" | null;
  /** 0, always: a policy that allows spending doesn't parse. */
  automationSpendUsdPerMonth: 0;
  paidReport: "ask_each_time";
  sellerContact: "draft_only";
  inspection: "after_buyer_sees_vehicle";
  notify: "each_new_promising_offer_and_material_change";
  ranking: RankKey[];
  nightlyAudit: boolean;
  /** Never in the file: "Paused: ...", put here while the pause of lib/profile/guard is on, so whatever decides under the policy holds its picks. */
  paused?: string;
};

const USES: ExcludedUse[] = ["rental", "corporate_fleet", "rideshare", "government"];
const RANKS: RankKey[] = ["reliability", "combined_mpg", "cash_price", "remaining_life", "odometer", "five_year_cost"];
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const orNull = (v: unknown, lo: number, hi: number) => v === null || int(v, lo, hi);
const listOf = <T,>(v: unknown, of: readonly T[], min = 0): v is T[] => Array.isArray(v) && v.length >= min && new Set(v).size === v.length && v.every((x) => of.includes(x as T));

/** The policy, every field checked; null when anything is missing, unknown or would spend money. */
export function parsePolicy(v: unknown): BuyerPolicy | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const ok =
    p.profile === "nationwide-sedan" && int(p.version, 1, 999) && p.scope === "US_50_STATES_AND_DC" && orNull(p.radiusMiles, 1, 5_000) &&
    listOf(p.scheduleHoursUTC, hours, 1) && int(p.modelYearMin, 1990, 2100) && listOf(p.bodyStyles, ["sedan"], 1) && typeof p.automaticRequired === "boolean" &&
    int(p.epaCombinedMpgMin, 1, 150) && orNull(p.odometerMax, 1_000, 1_000_000) && orNull(p.hardPriceCeilingUsd, 500, 500_000) && p.ownershipHorizon === "until_uneconomical" &&
    typeof p.requireCleanTitle === "boolean" && int(p.maxReportedAccidents, 0, 20) && int(p.maxReportedDamageEvents, 0, 20) && int(p.priorOwnersMax, 0, 20) &&
    listOf(p.excludeUses, USES) && typeof p.excludePriorWholesaleAuction === "boolean" && typeof p.completeServiceRecordsRequired === "boolean" &&
    (p.hybridBatteryTest === null || p.hybridBatteryTest === "excellent_documented") && p.automationSpendUsdPerMonth === 0 && p.paidReport === "ask_each_time" &&
    p.sellerContact === "draft_only" && p.inspection === "after_buyer_sees_vehicle" && p.notify === "each_new_promising_offer_and_material_change" &&
    listOf(p.ranking, RANKS, 1) && typeof p.nightlyAudit === "boolean";
  return ok ? (p as unknown as BuyerPolicy) : null;
}

const parsed = parsePolicy(raw);
if (!parsed) throw new Error("nationwide-sedan.v1.json isn't a valid buyer policy");
export const NATIONWIDE_SEDAN: Readonly<BuyerPolicy> = Object.freeze(parsed);
/** What a stored decision, job or evidence snapshot carries, so a changed policy makes it out of date. */
export const policyRev = (p: BuyerPolicy) => `${p.profile}@${p.version}`;

/** The marker: a saved search of make "Any", model "Nationwide sedan". Its own years are only what the table allows; the policy decides. */
export const PROFILE_MAKE = "Any";
export const PROFILE_MODEL = "Nationwide sedan";
export const isProfileSearch = (s: Pick<SavedSearch, "make" | "model">) => s.make.trim().toLowerCase() === "any" && s.model.trim().toLowerCase() === "nationwide sedan";
/** The policy for this owner's searches: on while his marker search is active, for all of his cars. */
export const policyFor = (searches: Pick<SavedSearch, "make" | "model" | "active">[]): BuyerPolicy | null => (searches.some((s) => s.active && isProfileSearch(s)) ? NATIONWIDE_SEDAN : null);
/** The row that turns it on (saved_searches allows 15 years between its first and last year). */
export const profileSearchInput = (zip: string | null): SearchInput => ({
  name: "Nationwide sedans, 30+ MPG", make: PROFILE_MAKE, model: PROFILE_MODEL, hybrid: null, minYear: NATIONWIDE_SEDAN.modelYearMin, maxYear: NATIONWIDE_SEDAN.modelYearMin + 15,
  maxPrice: null, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip,
});

/** Where he takes a car home to: the nationwide search's own ZIP. Null when it has none. */
export const homeZip = (searches: Pick<SavedSearch, "make" | "model" | "active" | "zip">[]): string | null => searches.find((s) => s.active && isProfileSearch(s))?.zip ?? null;
