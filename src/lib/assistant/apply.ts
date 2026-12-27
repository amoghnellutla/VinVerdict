/**
 * What the person told VinVerdict, applied to the car the page shows. Pure. The result
 * page runs every section (verdict, price, costs, seller message, report) on the
 * merged car, so one message updates everything at once.
 *
 * Precedence: a fact the person states wins over the ad; a pasted listing only fills in
 * what the check didn't know; an auction record is kept apart (a wholesale sale isn't
 * an asking price). Each item can be undone.
 */

import type { Analysis } from "@/lib/analyze";
import type { AuctionRecord } from "@/lib/listing/auction";
import { removedCharges, termsText, type ParsedListing } from "@/lib/listing/parse";
import type { RuleHit } from "@/lib/scam/rules";
import type { PriceGuide } from "@/lib/value/estimate";
import type { Fact } from "./facts";

export type Told = {
  id: string;
  /** What the chip says ("Sold at auction for $9,100"). */
  label: string;
  facts?: Fact[];
  listing?: ParsedListing;
  auction?: AuctionRecord;
  /** The pasted text, so the scam and history rules read it too. */
  text?: string;
  /** What the seller said or wrote, as the person reports it: checked like a pasted reply. */
  reply?: string;
};

const FILL: (keyof ParsedListing)[] = ["vin", "year", "make", "model", "price", "docFee", "miles", "transmission", "titleStatus", "accident", "exteriorColor", "ownerCount", "sellerType", "usage", "zip", "distanceMiles"];
const empty = (v: unknown) => v === null || v === undefined || v === "unknown";

export function applyTold(a: Analysis, told: Told[]): Analysis {
  if (!told.length) return a;
  const listing: ParsedListing = { ...a.listing };
  const fill = listing as Record<string, unknown>;
  for (const t of told) {
    if (!t.listing) continue;
    for (const k of FILL) if (empty(fill[k]) && !empty(t.listing[k])) fill[k] = t.listing[k];
  }
  // The seller's readings of the miles, in the order they gave them (198,000, then 148,000, then 198,000).
  let said: number[] = [];
  for (const t of told) {
    for (const f of t.facts ?? []) {
      if (f.kind === "price") listing.price = f.value;
      else if (f.kind === "miles") {
        // The seller's word against the ad's (124,300 in the ad, "the odometer actually shows 224,300"): neither is
        // taken as the truth until an odometer photo settles it. Every reading is kept in order, the miles are
        // disputed, and the price figures wait for the real reading (the seller-reply check says why). The buyer's
        // own reading replaces the seller's readings.
        const ad = a.listing.miles;
        const off = (n: number) => ad != null && Math.abs(n - ad) > Math.max(3_000, ad * 0.1);
        if (t.reply && ad != null) {
          if (said[said.length - 1] !== f.value) said = [...said, f.value];
          if (said.some(off)) {
            listing.miles = null;
            const choices = [ad, ...said.filter((n, i) => off(n) && said.indexOf(n) === i)];
            listing.unsure = [...(listing.unsure ?? []).filter((u) => u.field !== "miles"), { field: "miles", values: choices, said }];
          } else listing.miles = f.value;
        } else {
          said = [];
          listing.miles = f.value;
          if (listing.unsure?.some((u) => u.field === "miles" && u.said)) listing.unsure = listing.unsure.filter((u) => u.field !== "miles");
        }
      }
      // A ZIP is the buyer's (Result saves it for the costs and price check), never the car's location.
      else if (f.kind === "seller") listing.sellerType = f.value;
      else if (f.kind === "owners") listing.ownerCount = f.value;
      else if (f.kind === "accident") listing.accident = f.value;
      else if (f.kind === "title") listing.titleStatus = f.value;
      else if (f.kind === "docFee") listing.docFee = f.value;
      else if (f.kind === "usage") listing.usage = f.value;
    }
    if (t.auction?.odometer && listing.miles === null) listing.miles = t.auction.odometer;
  }
  // A required dealer product the seller says was removed: the ad's figure stays, and the seller-reported total is shown
  // next to it (each product once, however often it's said; Undo drops the message and the scenario with it).
  const terms = a.listing.priceTerms;
  if (terms) {
    const removed = new Set<number>();
    for (const t of told) if (t.reply) for (const n of removedCharges(t.reply, terms)) removed.add(n);
    if (removed.size) {
      const next = { ...terms, removed: [...removed] };
      listing.priceTerms = next;
      listing.unsure = [...(listing.unsure ?? []).filter((u) => u.field !== "price"), { field: "price", values: [termsText(next)] }];
    }
  }
  const extra = told.map((t) => t.text).filter((x): x is string => !!x);
  return { ...a, listing, text: extra.length ? `${a.text}\n\n${extra.join("\n\n")}` : a.text };
}

/** The latest thing the buyer said about their mechanic's inspection, or null. */
export function toldInspection(told: Told[]): { status: "passed" | "issues"; note: string } | null {
  const f = [...told].reverse().flatMap((t) => [...(t.facts ?? [])].reverse()).find((x) => x.kind === "inspection");
  return f && f.kind === "inspection" ? { status: f.value, note: f.quote } : null;
}

/** The latest price guide value the person quoted (a trade-in value isn't a buying price, so it's left out). */
/** Kelley Blue Book values are read but never used: too far from real prices (the owner, 2026-12-27). */
export const usableGuide = (name: string) => name !== "KBB";

export function toldGuide(told: Told[]): PriceGuide | null {
  const g = [...told].reverse().flatMap((t) => [...(t.facts ?? [])].reverse()).find((f) => f.kind === "guide" && f.guide !== "trade" && usableGuide(f.name));
  return g && g.kind === "guide" && g.guide !== "trade" ? { name: g.name, value: g.value, kind: g.guide } : null;
}

/** What the seller said, from everything the person told VinVerdict (checked with the pasted replies). */
export function toldReplies(told: Told[]): string {
  return told.map((t) => t.reply).filter((x): x is string => !!x).join("\n");
}

/** The auction sale, from the record(s) and the person's own words; null when none. */
export function toldAuction(told: Told[]): { record: AuctionRecord | null; soldPrice: number | null } | null {
  const record = [...told].reverse().find((t) => t.auction)?.auction ?? null;
  const said = [...told].reverse().flatMap((t) => t.facts ?? []).find((f) => f.kind === "auctionSold");
  const soldPrice = record?.soldPrice ?? (said?.kind === "auctionSold" ? said.value : null);
  return record || soldPrice ? { record, soldPrice } : null;
}

/** Findings from the auction record against the listing: fewer miles now than at the auction. */
export function auctionHits(auction: ReturnType<typeof toldAuction>, listingMiles: number | null): RuleHit[] {
  const odo = auction?.record?.odometer;
  if (!odo || listingMiles === null || listingMiles >= odo - Math.max(1_000, odo * 0.03)) return [];
  return [{
    id: "auction-miles-lower",
    action: "hide",
    title: "Fewer miles than at the auction",
    reason: `The auction record says ${odo.toLocaleString("en-US")} miles${auction?.record?.odometerActual ? " (declared actual)" : ""}, but this listing says ${listingMiles.toLocaleString("en-US")}. Miles never go down: odometer rollback, or the wrong car. Check the dashboard and the title yourself.`,
  }];
}
