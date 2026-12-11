import "server-only";

import { getComplaintSummary, getRecalls, getSafetyRatings } from "@/lib/nhtsa/client";
import { powertrainText, type DecodedVin } from "@/lib/nhtsa/parse";
import { NHTSA_PAGE_BUDGET_MS, withinBudget } from "@/lib/budget";
import { buildVerdict } from "@/lib/verdict";
import { parseListing } from "@/lib/listing/parse";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { batteryFor, batteryText } from "@/lib/deal/battery";
import { zipToState } from "@/lib/geo/zip";
import { milesBetween, zipPoint } from "@/lib/geo/distance";
import { REF } from "@/lib/sources";
import { starsLabel } from "./years";
import { checkHref, checkText } from "./check-text";
import { vinInfo } from "./vin-info";
import type { Reviewed } from "./review";

/**
 * VinVerdict's full free check, by itself, on each car worth a look (Amogh, 2026-12-10: "check the car with vinverdict
 * with the vin … give out the result automatically"; only the picks, not every listing). Everything here is free and
 * cached: the listing's own words through the scam rules (`buildVerdict`, the same check as pasting it), NHTSA's
 * decode of its VIN, its model year's recalls, crash rating and owner complaints, the hybrid battery warranty left,
 * the out-the-door cost in the buyer's state, and how far it is. Nothing paid is used: the price check (MarketCheck,
 * Auto.dev) stays behind the "Full check" link.
 */

/** Findings said elsewhere on the card, or not about this car being unsafe to consider. */
export const NOT_SERIOUS = new Set(["no-vin", "no-price", "manual", "accident-unknown"]);

export type PickCheck = {
  /** Serious findings in the listing (any one moves the car out of the picks). */
  serious: string[];
  /** Things the listing raises that are worth asking the seller about. */
  ask: string[];
  /** What NHTSA's decode of the VIN says the car is ("LE, 2.5 L 4-cylinder, front-wheel drive, hybrid"). */
  decoded: string | null;
  /** The model year's recalls (NHTSA): how many, and whether one says to park it until fixed. */
  recalls: { count: number; parkIt: boolean; href: string } | null;
  /** The model year's overall crash rating and owner complaints (NHTSA). */
  stars: { label: string; href: string } | null;
  complaints: number | null;
  battery: { text: string; over: boolean; href: string } | null;
  /** Out the door in the buyer's state: price, fee, tax, title and registration (lib/costs). */
  total: { amount: number; state: string } | null;
  /** Miles from the buyer's ZIP, when the listing gives a place on the map. */
  away: number | null;
  /** Opens the car in VinVerdict's full check (with the price check, which spends quota, behind its own button there). */
  href: string;
};

export const decodedText = (d: DecodedVin) => {
  const engine = d.displacementL ? `${d.displacementL} L${d.cylinders ? ` ${d.cylinders}-cylinder` : ""}` : null;
  // NHTSA writes "4x2" for a two-wheel-drive car and "4x4" or "AWD" for the rest.
  const drive = d.driveType ? d.driveType.replace(/^4x2$/i, "two-wheel drive").replace(/^4x4$/i, "four-wheel drive") : null;
  // A trim that already says hybrid ("Hybrid", "Hybrid XLE") isn't followed by "hybrid (gas + electric)" again.
  const power = powertrainText(d)?.toLowerCase() ?? null;
  return [d.trim, engine, drive, d.trim && /hybrid/i.test(d.trim) && power?.startsWith("hybrid") ? null : power].filter(Boolean).join(", ") || null;
};

/** The model year's NHTSA record, under the hybrid's own name first ("Camry Hybrid"), else the plain model. */
async function yearRecord(make: string, model: string, year: number, hybrid: boolean) {
  const read = async (name: string) => {
    const [recalls, ratings, complaints] = await Promise.all([
      withinBudget(getRecalls({ year, make, model: name }), NHTSA_PAGE_BUDGET_MS),
      withinBudget(getSafetyRatings({ year, make, model: name }), NHTSA_PAGE_BUDGET_MS),
      withinBudget(getComplaintSummary({ year, make, model: name }), NHTSA_PAGE_BUDGET_MS),
    ]);
    return { recalls, ratings, complaints };
  };
  const [h, plain] = await Promise.all([hybrid ? read(`${model} Hybrid`) : Promise.resolve(null), read(model)]);
  return h && ((h.recalls?.length ?? 0) > 0 || (h.complaints?.total ?? 0) > 0) ? h : plain;
}

export async function checkPicks(picks: Reviewed[], zip: string | null): Promise<Map<string, PickCheck>> {
  const out = new Map<string, PickCheck>();
  const list = picks.slice(0, 12);
  const vins = await vinInfo(list.map((r) => r.vin ?? r.car.vin).filter((v): v is string => !!v));
  const state = zip ? zipToState(zip) : null;
  const home = zip ? zipPoint(zip) : null;
  const years = new Map<string, ReturnType<typeof yearRecord>>();
  await Promise.all(
    list.map(async (r) => {
      const c = r.car;
      const vin = r.vin ?? c.vin;
      const d = vin ? (vins[vin]?.decoded ?? null) : null;
      const text = checkText(r);
      const v = buildVerdict({ text, listing: parseListing(text), decoded: d }, {});
      const key = c.make && c.model && c.year ? `${c.make}|${c.model}|${c.year}|${c.hybrid === true}` : null;
      if (key && !years.has(key)) years.set(key, yearRecord(c.make!, c.model!, c.year!, c.hybrid === true));
      const rec = key ? await years.get(key)! : null;
      const b = batteryFor(c);
      const total =
        state && c.year
          ? Math.round(outTheDoor({ state, price: r.price, docFee: c.fee?.amount ?? 0, seller: c.seller === "private" ? "private" : "dealer", modelYear: c.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total)
          : null;
      out.set(r.url, {
        serious: v.hits.filter((h) => h.action === "hide" && !NOT_SERIOUS.has(h.id)).map((h) => h.title),
        ask: v.hits.filter((h) => h.action === "flag" && !NOT_SERIOUS.has(h.id)).map((h) => h.title),
        decoded: d ? decodedText(d) : null,
        recalls: rec?.recalls ? { count: rec.recalls.length, parkIt: rec.recalls.some((x) => x.parkIt), href: REF.nhtsaRecalls.href } : null,
        stars: rec?.ratings && starsLabel(rec.ratings) ? { label: starsLabel(rec.ratings)!, href: REF.nhtsaRatings.href } : null,
        complaints: rec?.complaints?.total ?? null,
        battery: b ? { text: batteryText(b), over: b.over, href: REF[b.term.source].href } : null,
        total: total && state ? { amount: total, state } : null,
        away: home && c.lat != null && c.lng != null ? Math.round(milesBetween(home, { lat: c.lat, lng: c.lng })) : null,
        href: checkHref(r),
      });
    }),
  );
  return out;
}
