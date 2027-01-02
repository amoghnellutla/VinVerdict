import "server-only";
import { makeName } from "@/lib/format";
import { mergeAiRead, type ListingRead } from "@/lib/ai/listing-read";
import { applyFixes, type ListingFixes } from "@/lib/listing/fixes";
import { withoutNotHybrid } from "@/lib/deal/market";
import { parseListing, type ParsedListing } from "@/lib/listing/parse";
import { sameCar } from "@/lib/listing/subject";
import { decodeVin, getComplaintSummary, getRecalls, getSafetyRatings, type VehicleKey } from "@/lib/nhtsa/client";
import { nhtsaModelName, type ComplaintSummary, type DecodedVin, type Recall, type SafetyRating } from "@/lib/nhtsa/parse";
import { findFuelEconomy, type FuelMatch } from "@/lib/fuel/client";
import { driveOf, type FuelTarget } from "@/lib/fuel/parse";
import { checkVin, type VinCheck } from "@/lib/vin";
import { carIdentity } from "@/lib/identity";
import { loadBreaks } from "@/lib/breaks/data";
import type { BreaksReport } from "@/lib/breaks/breaks";
import { powertrainOf } from "@/lib/cars/draft";

/**
 * The paste-analyzer pipeline (PLAN.md §8, paste flow steps 2–5), minus
 * market value (Phase 4). Server-only because it calls NHTSA.
 *
 * Returns only what the page shows: no raw API responses. Each NHTSA call
 * fails on its own, so one slow service doesn't sink the whole result.
 *
 * Links are never fetched: reading arbitrary URLs from the server would let
 * someone make it request internal addresses (SSRF). Facebook needs login
 * anyway, so the user pastes the text instead.
 */

export type Analysis = {
  text: string;
  listing: ParsedListing;
  vinCheck: VinCheck | null;
  decoded: DecodedVin | null;
  /** Year/make/model used for NHTSA lookups: decoded VIN first, then the listing. */
  vehicle: VehicleKey | null;
  recalls: Recall[] | null;
  ratings: SafetyRating[] | null;
  complaints: ComplaintSummary | null;
  /**
   * The year/make/model as NHTSA's safety APIs spell it (Lexus "ES350"), so
   * the page can link to the exact public records it used.
   */
  nhtsaVehicle?: VehicleKey | null;
  /** Recalls and complaints for this model year and the years either side (NHTSA). */
  years?: YearRow[] | null;
  /** When the free lookups ran (ISO date), shown in the sources list. */
  checkedAt?: string;
  /** EPA fuel economy for the likely variants (FuelEconomy.gov), for the running-cost panel. */
  fuel: FuelMatch | null;
  /** Plain-English notes about lookups that failed or were skipped. */
  notices: string[];
  /** What owners of this hybrid's model year report to NHTSA, against its miles, with the maker's bulletins (lib/breaks). */
  breaks?: BreaksReport | null;
};

export type YearRow = { year: number; recalls: number | null; complaints: number | null; crashOrFire: number | null };

/** `fixes`: what the buyer corrected on the result (already checked by `parseFixes`), applied before any check runs. */
export async function analyzeListing(text: string, fixes: ListingFixes | null = null, aiRead: ListingRead | null = null): Promise<Analysis> {
  // `aiRead`: the free AI's second reading (already checked against the text by `checkListingRead`).
  const read = mergeAiRead(applyFixes(parseListing(text), fixes), aiRead);
  const notices: string[] = [];

  const vinCheck = read.vin ? checkVin(read.vin) : null;
  if (read.vinTyped && read.vin) notices.push(`Read the VIN as ${read.vin}: a VIN never uses the letters O, I or Q, so they were read as 0 and 1.`);
  let decoded: DecodedVin | null = null;
  // A VIN with a bad check digit is still decoded: NHTSA's answer helps show
  // whether it's a typo (decodes to the listed car) or junk.
  if (read.vin && (vinCheck?.ok || vinCheck?.reason === "check-digit")) {
    try {
      decoded = await decodeVin(read.vin);
    } catch {
      notices.push("Couldn't reach NHTSA to decode the VIN just now. Try again in a minute.");
    }
  }

  // Only a VIN that passes its check digit names the car over the ad. A bad one (a typo or a fake)
  // decodes to some other car: the ad's car comes first, so its recalls and complaints aren't
  // another car's; the decode only fills in what the ad doesn't say.
  const trusted = vinCheck?.ok ? decoded : null;
  // The page named several cars (a dealer page's "Similar vehicles"): a VIN that passes its check digit says
  // which one this is, when its answer is one of them. Otherwise the question stays (a VIN for a car the ad
  // doesn't name is a mismatch the checks below must see).
  const listing = trusted ? settleByVin(read, trusted, makeName, notices) : read;
  const car = carIdentity({ listing, decoded, vinCheck });
  const { year, model } = car;
  const make = car.make ? makeName(car.make) : null;
  const vehicle: VehicleKey | null = year && make && model ? { year, make, model } : null;

  let recalls: Recall[] | null = null;
  let ratings: SafetyRating[] | null = null;
  let complaints: ComplaintSummary | null = null;
  let fuel: FuelMatch | null = null;
  let nhtsaVehicle: VehicleKey | null = null;
  let years: YearRow[] | null = null;
  if (vehicle) {
    const target: FuelTarget = {
      model: vehicle.model,
      displacementL: decoded?.displacementL ?? null,
      cylinders: decoded?.cylinders ?? null,
      transmission: decoded?.transmissionKind !== "unknown" && decoded ? decoded.transmissionKind : listing.transmission,
      drive: driveOf(decoded?.driveType ?? null),
      hybrid: /hybrid|hev/i.test(decoded?.electrification ?? "") || /\bhybrid\b/i.test(withoutNotHybrid(text)),
      electric: /\bBEV\b|battery electric/i.test(decoded?.electrification ?? ""),
      trim: decoded?.trim ?? null,
    };
    // NHTSA's safety APIs spell some models differently from the VIN decoder (Lexus "ES" → "ES350").
    let nhtsa = { ...vehicle, model: nhtsaModelName(vehicle.make, vehicle.model, decoded?.trim ?? null, text) };
    // NHTSA files a hybrid under its own name with its own recalls ("Camry Hybrid": the 2016's recall 17V462000 isn't
    // under "Camry", and the gas Camry's two aren't the hybrid's). Use it when NHTSA knows it (any recall or complaint
    // under it), else the plain name. Free, cached calls.
    if (target.hybrid && !/hybrid/i.test(nhtsa.model)) {
      const h = { ...nhtsa, model: `${nhtsa.model} Hybrid` };
      const [hr, hc] = await Promise.allSettled([getRecalls(h), getComplaintSummary(h)]);
      if ((hr.status === "fulfilled" && hr.value.length > 0) || (hc.status === "fulfilled" && (hc.value?.total ?? 0) > 0)) nhtsa = h;
    }
    nhtsaVehicle = nhtsa;
    // The years either side, for "is this a good year?" (free, cached; a failure only hides that row).
    const neighbours = [vehicle.year - 1, vehicle.year + 1].filter((y) => y >= 1981 && y <= new Date().getFullYear());
    const [r, s, c, f, ...near] = await Promise.allSettled([
      getRecalls(nhtsa),
      getSafetyRatings(nhtsa),
      getComplaintSummary(nhtsa),
      findFuelEconomy(vehicle.year, vehicle.make, target),
      ...neighbours.flatMap((year) => [getRecalls({ ...nhtsa, year }), getComplaintSummary({ ...nhtsa, year })]),
    ]);
    if (r.status === "fulfilled") recalls = r.value;
    else notices.push("Couldn't load recalls from NHTSA just now.");
    if (s.status === "fulfilled") ratings = s.value;
    else notices.push("Couldn't load crash-test ratings from NHTSA just now.");
    if (c.status === "fulfilled") complaints = c.value;
    else notices.push("Couldn't load complaints from NHTSA just now.");
    if (f.status === "fulfilled") fuel = f.value;
    else notices.push("Couldn't load fuel economy from FuelEconomy.gov just now.");
    if (complaints) {
      const row = (year: number, rc: PromiseSettledResult<unknown>, cc: PromiseSettledResult<unknown>): YearRow | null => {
        const rv = rc.status === "fulfilled" ? (rc.value as Recall[]) : null;
        const cv = cc.status === "fulfilled" ? (cc.value as ComplaintSummary) : null;
        if (!rv && !cv) return null;
        return { year, recalls: rv?.length ?? null, complaints: cv?.total ?? null, crashOrFire: cv ? (cv.crashOrFire ?? cv.crashes + cv.fires) : null };
      };
      const mine: YearRow = { year: vehicle.year, recalls: recalls?.length ?? null, complaints: complaints.total, crashOrFire: complaints.crashOrFire ?? complaints.crashes + complaints.fires };
      const others = neighbours.map((y, i) => row(y, near[i * 2], near[i * 2 + 1])).filter((x): x is YearRow => x !== null);
      // Only worth showing when the other years have data too (a brand-new model has none).
      if (others.some((o) => (o.complaints ?? 0) > 0 || (o.recalls ?? 0) > 0)) years = [...others, mine].sort((a, b) => a.year - b.year);
    }
  } else if (listing.kind !== "url") {
    notices.push("Couldn't tell the year, make and model, so recalls and safety data are missing. Include them or the VIN.");
  }

  const checkedAt = new Date().toISOString().slice(0, 10);
  // Hybrid or not: the VIN and FuelEconomy.gov first, then the ad's own word (never a guess from the model name alone).
  const pt = powertrainOf({ decoded, fuel, listing }).value;
  const breaks = loadBreaks({
    make, model, year, miles: listing.miles,
    hybrid: pt === "hybrid" ? true : pt ? false : listing.adHybrid === true ? true : null,
  });
  return { text, listing, vinCheck, decoded, vehicle, recalls, ratings, complaints, nhtsaVehicle, years, checkedAt, fuel, notices, breaks };
}

/**
 * A page that names several cars with nothing saying which is for sale (`carsNamed`): when the VIN's car is one of them,
 * the page is about that one. The first car named could be a menu's, so it's never held against the VIN.
 */
function settleNamed(l: ParsedListing, d: DecodedVin, makeOf: (m: string) => string | null, notices: string[]): ParsedListing {
  const make = d.make ? makeOf(d.make) : null;
  if (!l.carsNamed?.length || !d.year || !make || !d.model || l.fixed?.some((f) => f === "year" || f === "make" || f === "model")) return l;
  const byVin = { year: d.year, make, model: d.model };
  const mine = l.carsNamed.find((c) => c.model && sameCar(c, byVin));
  if (!mine || (l.year === mine.year && l.make === mine.make && l.model === mine.model)) return l;
  const unsure = l.unsure?.filter((u) => u.field !== "year" && u.field !== "make" && u.field !== "model");
  notices.push(`The page names more than one car (${l.carsNamed.slice(0, 4).map((c) => [c.year, c.make, c.model].filter(Boolean).join(" ")).join(", ")}); the VIN says ${mine.year} ${mine.make} ${mine.model}, so that's the car checked.`);
  const out: ParsedListing = { ...l, year: mine.year, make: mine.make, model: mine.model, trim: null, adHybrid: null };
  if (unsure?.length) out.unsure = unsure;
  else delete out.unsure;
  return out;
}

/** The ad's "not sure" year, make and model answered by the VIN, when the VIN's answer is one of the ad's. */
export function settleByVin(listing: ParsedListing, d: DecodedVin, makeOf: (m: string) => string | null, notices: string[]): ParsedListing {
  const l = settleNamed(listing, d, makeOf, notices);
  if (!l.unsure?.length) return l;
  const key = (v: unknown) => String(v).toLowerCase().replace(/[^a-z0-9]/g, "");
  const answer: Partial<Record<"year" | "make" | "model", string | number>> = {
    ...(d.year ? { year: d.year } : {}),
    ...(d.make && makeOf(d.make) ? { make: makeOf(d.make)! } : {}),
    ...(d.model ? { model: d.model } : {}),
  };
  const out: ParsedListing = { ...l };
  // All of them or none: a year that happens to match says nothing about a page whose make doesn't.
  const known = l.unsure.every((u) => {
    if (u.field !== "year" && u.field !== "make" && u.field !== "model") return true;
    const a = answer[u.field];
    return a !== undefined && u.values.some((v) => key(v) === key(a));
  });
  if (!known) return l;
  const left = l.unsure.filter((u) => {
    if (u.field !== "year" && u.field !== "make" && u.field !== "model") return true;
    const a = answer[u.field];
    const hit = a !== undefined ? u.values.find((v) => key(v) === key(a)) : undefined;
    if (hit === undefined) return true;
    (out as Record<string, unknown>)[u.field] = hit;
    notices.push(`The page names more than one ${u.field} (${u.values.join(", ")}); the VIN says ${hit}, so that's the car checked.`);
    return false;
  });
  if (left.length) out.unsure = left;
  else delete out.unsure;
  return out;
}
