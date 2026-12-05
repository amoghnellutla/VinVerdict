/**
 * The Deal finder's answer, kept with a saved car (My cars in the owner's account, My list on a visitor's device):
 * the label, how many similar cars it was compared with and how many it's cheaper than, and the out-the-door
 * numbers to offer. Small and checked field by field, because it comes back from the browser. Pure.
 */

import type { DealTier } from "./rank";
import { TIER_TEXT } from "./rank";

export type DealSummary = {
  tier: DealTier;
  /** Percent of the similar cars this one is cheaper than (0–100). */
  cheaperThan: number;
  n: number;
  /** How far below the middle price of the similar cars (0.3 = 30% below; negative = above). */
  belowMiddle?: number;
  /** Out the door at the asking price, and the offers (the buyer's state; null when not worked out). */
  otd: number | null;
  openOtd: number | null;
  aimOtd: number | null;
  walkOtd: number | null;
  state: string | null;
  /** When it was worked out (prices move). */
  at: string;
};

const TIERS: DealTier[] = ["great", "good", "fair", "overpay", "suspect"];
const money = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 2_000_000 ? Math.round(v) : null);

export function parseDealSummary(raw: unknown): DealSummary | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const tier = TIERS.find((t) => t === r.tier);
  const cheaperThan = typeof r.cheaperThan === "number" && r.cheaperThan >= 0 && r.cheaperThan <= 100 ? Math.round(r.cheaperThan) : null;
  const n = typeof r.n === "number" && Number.isInteger(r.n) && r.n > 0 && r.n <= 1_000 ? r.n : null;
  const at = typeof r.at === "string" && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : null;
  if (!tier || cheaperThan == null || !n || !at) return undefined;
  return {
    tier, cheaperThan, n, at,
    ...(typeof r.belowMiddle === "number" && r.belowMiddle >= -5 && r.belowMiddle <= 1 ? { belowMiddle: Math.round(r.belowMiddle * 1000) / 1000 } : {}),
    otd: money(r.otd), openOtd: money(r.openOtd), aimOtd: money(r.aimOtd), walkOtd: money(r.walkOtd),
    state: typeof r.state === "string" && /^[A-Z]{2}$/.test(r.state) ? r.state : null,
  };
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/** "Good deal: cheaper than 98% of 58 similar cars · aim for $19,619 out the door". */
export function dealSummaryText(d: DealSummary): string {
  const parts = [`${TIER_TEXT[d.tier]}: cheaper than ${d.cheaperThan}% of ${d.n} similar car${d.n === 1 ? "" : "s"}`];
  if (d.aimOtd) parts.push(`aim for ${usd(d.aimOtd)} out the door`);
  return parts.join(" · ");
}
