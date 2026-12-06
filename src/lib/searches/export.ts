/**
 * A saved search's results as a spreadsheet (Amogh: "all the results in a spreadsheet with links to open and check,
 * everything mentioned clearly"). CSV that Excel and Google Sheets open directly: one row per car, every fact and
 * check in its own column, and two clickable links (the listing, and a full check in VinVerdict). Pure.
 *
 * Safety: the links are formulas VinVerdict writes itself (=HYPERLINK) from checked https addresses; any other cell
 * that starts like a formula (=, +, -, @) gets a ' in front, so a listing's words can never run as one.
 */

import { SEARCH_TIER_TEXT, sourceName, type Reviewed } from "./review";
import type { YearRow } from "./years";
import { carName } from "@/lib/deal/market";
import { TRACK_TEXT } from "./match";

export type ExportRow = Reviewed & { otd: number | null; distance: number | null; message?: string; yearRecord?: string };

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

const FORMULA_START = /^[=+\-@\t\r]/;
const cell = (v: string | number | null | undefined): string => {
  if (v == null || v === "") return "";
  const s = typeof v === "number" ? String(v) : FORMULA_START.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** A clickable link: only an https address Excel can take (its HYPERLINK allows up to 255 characters). */
const link = (url: string | null, label: string): string => {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  } catch {
    return "";
  }
  if (url.length > 250 || url.includes('"')) return cell(url);
  return `"=HYPERLINK(""${url}"",""${label}"")"`;
};

/** The car's card facts as a paste for VinVerdict's check (short, so the link stays clickable in Excel). */
export function checkLink(site: string, r: Reviewed): string | null {
  const c = r.car;
  const text = [carName(c), `$${r.price.toLocaleString("en-US")}`, c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "", c.vin ? `VIN ${c.vin}` : "", c.seller === "private" ? "Private seller" : ""]
    .filter(Boolean)
    .join("\n");
  const url = `${site.replace(/\/$/, "")}/#check=${encodeURIComponent(text)}`;
  return url.length <= 250 ? url : null;
}

export const COLUMNS = [
  "Rank", "Deal", "Fits your search", "Why not", "Serious warnings", "Things to check", "Good signs", "Where from", "Seller", "Year", "Make", "Model", "Trim", "Hybrid",
  "Asking price", "Dealer fee", "Dealer fee from", "Out the door", "Typical price + fee", "Under typical", "Miles", "Miles a year", "City", "State",
  "Distance (miles)", "Days listed", "VIN", "Price history", "First found", "Last seen", "Open the listing", "Check in VinVerdict", "Also listed on", "May have sold", "Message to the seller", "Checked", "Model year record", "Where things stand", "Their out-the-door quote", "Your note",
] as const;

const FEE_FROM: Record<string, string> = { you: "you entered it", private: "private seller (none)", included: "included in the price", ad: "the ad", dealer: "the dealer's website", cap: "the state's legal maximum", unknown: "not known" };
const MISS: Record<string, string> = { perYear: "over your miles a year", miles: "over your miles", price: "up to 10% over your price" };
const day = (iso: string) => iso.slice(0, 10);

export function searchCsv(rows: ExportRow[], site: string): string {
  const lines = [COLUMNS.map(cell).join(",")];
  rows.forEach((r, i) => {
    const c = r.car;
    const list = (level: "stop" | "check" | "good") => r.flags.filter((f) => f.level === level).map((f) => f.text).join("; ");
    lines.push(
      [
        cell(i + 1),
        cell(r.tier ? SEARCH_TIER_TEXT[r.tier] : r.stop ? "Too risky to judge" : ""),
        cell(r.stop ? "No (serious warning)" : c.miss ? "Just outside" : "Yes"),
        cell(c.miss ? MISS[c.miss] : ""),
        cell(list("stop")),
        cell(list("check")),
        cell(list("good")),
        cell(sourceName(r)),
        cell(c.seller === "private" ? "Private" : c.dealer ?? "Dealer"),
        cell(c.year),
        cell(c.make),
        cell(c.model),
        cell(c.trim),
        cell(c.hybrid ? "Yes" : c.hybrid === false ? "No" : ""),
        cell(r.price),
        cell(c.fee?.amount ?? null),
        cell(c.fee ? FEE_FROM[c.fee.source] ?? "" : ""),
        cell(r.otd),
        cell(r.typical != null ? Math.round(r.typical) : null),
        cell(r.below != null && r.below > 0 ? Math.round(r.below) : ""),
        cell(c.miles),
        cell(r.perYear),
        cell(c.city),
        cell(c.state),
        cell(r.distance != null ? Math.round(r.distance) : null),
        cell(c.daysListed),
        cell(r.vin ?? c.vin),
        cell(r.prices.map((p) => `${day(p.at)} $${p.p.toLocaleString("en-US")}`).join(" → ")),
        cell(day(r.firstSeen)),
        cell(day(r.lastSeen)),
        link(r.url, "Open the listing"),
        link(checkLink(site, r), "Check in VinVerdict"),
        cell(r.alsoOn.map((a) => `${a.source} $${a.price.toLocaleString("en-US")}: ${a.url}`).join(" | ")),
        cell(r.maybeSold ? `Yes (last seen ${day(r.lastSeen)})` : ""),
        cell(r.message ?? ""),
        cell(r.check?.text ?? ""),
        cell(r.yearRecord ?? ""),
        cell(r.track?.status ? TRACK_TEXT[r.track.status] : ""),
        cell(r.track?.quote ?? null),
        cell(r.track?.note ?? ""),
      ].join(","),
    );
  });
  // Excel reads UTF-8 with a byte-order mark; lines end with CRLF.
  return `﻿${lines.join("\r\n")}\r\n`;
}
