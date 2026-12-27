import "server-only";

import { decodeVinBatch } from "@/lib/nhtsa/client";
import { NHTSA_PAGE_BUDGET_MS, withinBudget } from "@/lib/budget";
import { checkVin, normalizeVin } from "@/lib/vin";
import type { VinInfo } from "./review";

/**
 * NHTSA's decode of each VIN (free, cached for weeks), at most `max` per call, 50 to a request (NHTSA's batch decode:
 * one request per 50 cars, never one per car, which gets the address refused by NHTSA's firewall). A VIN that fails its
 * check digit isn't sent and comes back `valid: false`. `reviewFound` turns these into "The VIN matches the ad
 * (NHTSA)", "decodes to a different car" or "fails its check digit". `budget`: how long to wait for NHTSA (a page
 * keeps it short; the collector's run report, with no one waiting, waits longer); a late or failed decode is "not
 * decoded" this time. Shared by a search's page, Best for you and the collector run's card.
 */
export async function vinInfo(vins: string[], max = 60, budget = NHTSA_PAGE_BUDGET_MS): Promise<Record<string, VinInfo>> {
  const out: Record<string, VinInfo> = {};
  const byVin = new Map<string, string>();
  for (const v of [...new Set(vins)].slice(0, max)) {
    if (!checkVin(v).ok) out[v] = { valid: false, status: "invalid" };
    else byVin.set(normalizeVin(v), v);
  }
  // Sorted, so the same cars make the same request (and hit the cache).
  const sorted = [...byVin.keys()].sort();
  const chunks = Array.from({ length: Math.ceil(sorted.length / 50) }, (_, i) => sorted.slice(i * 50, i * 50 + 50));
  const decoded = await Promise.all(chunks.map((c) => withinBudget(decodeVinBatch(c), budget)));
  const all = Object.assign({}, ...decoded.filter(Boolean)) as Awaited<ReturnType<typeof decodeVinBatch>>;
  for (const [norm, v] of byVin) {
    const d = all[norm];
    out[v] = d ? { valid: true, status: d.year && d.make && d.model ? "decoded" : "partial", year: d.year, make: d.make, model: d.model, decoded: d } : { valid: true, status: "no-answer" };
  }
  return out;
}
