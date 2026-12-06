/**
 * Shared pieces of a saved search's download (the Excel workbook in `workbook.ts`): the row it's built from, a car's
 * "Check in VinVerdict" link, where a dealer fee came from, and a model year's NHTSA record in words. Pure.
 */

import type { Reviewed } from "./review";
import type { YearRow } from "./years";
import { carName } from "@/lib/deal/market";

export type ExportRow = Reviewed & { otd: number | null; distance: number | null; message?: string; yearRecord?: string; yearWarning?: string };

/** One model year's NHTSA record in words, for the spreadsheet ("5 recalls, 516 owner complaints (21 crash or fire), most about engine"). */
export function yearRecordText(y: YearRow | undefined): string {
  if (!y || (y.recalls == null && y.complaints == null && y.stars == null)) return "";
  const parts = [
    y.recalls != null ? `${y.recalls} recall${y.recalls === 1 ? "" : "s"}${y.parkIt ? " (one says park it until fixed)" : ""}` : null,
    y.complaints != null ? `${y.complaints.toLocaleString("en-US")} owner complaint${y.complaints === 1 ? "" : "s"}${y.crashOrFire ? ` (${y.crashOrFire} crash or fire)` : ""}` : null,
    y.topProblem ? `most about ${y.topProblem.toLowerCase()}` : null,
    y.stars ? `${y.stars} crash rating` : null,
  ].filter(Boolean);
  return `${y.year}: ${parts.join(", ")} (NHTSA)`;
}

/** The car's card facts as a paste for VinVerdict's check (its facts ride in the address fragment, never sent to a server). */
export function checkLink(site: string, r: Reviewed): string | null {
  const c = r.car;
  const text = [carName(c), `$${r.price.toLocaleString("en-US")}`, c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "", c.vin ? `VIN ${c.vin}` : "", c.seller === "private" ? "Private seller" : ""]
    .filter(Boolean)
    .join("\n");
  const url = `${site.replace(/\/$/, "")}/#check=${encodeURIComponent(text)}`;
  return url.length <= 2_000 ? url : null;
}

export const FEE_FROM: Record<string, string> = { you: "you entered it", private: "private seller (none)", included: "included in the price", ad: "the ad", dealer: "the dealer's website", cap: "the state's legal maximum", unknown: "not known" };
