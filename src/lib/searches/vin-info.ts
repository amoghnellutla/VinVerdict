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
 * decoded" this time. `steady` (the nationwide profile, with thousands of cars): VINs are put in groups by their own
 * letters, so one new car changes one request and the other groups still come from the cache, and at most 8 requests go
 * at a time. Shared by a search's page, Best for you and the collector run's card.
 */
export async function vinInfo(vins: string[], max = 60, budget = NHTSA_PAGE_BUDGET_MS, steady = false): Promise<Record<string, VinInfo>> {
  const out: Record<string, VinInfo> = {};
  const byVin = new Map<string, string>();
  for (const v of [...new Set(vins)].slice(0, max)) {
    if (!checkVin(v).ok) out[v] = { valid: false, status: "invalid" };
    else byVin.set(normalizeVin(v), v);
  }
  // Sorted, so the same cars make the same request (and hit the cache).
  const sorted = [...byVin.keys()].sort();
  const cut = (vs: string[]) => Array.from({ length: Math.ceil(vs.length / 50) }, (_, i) => vs.slice(i * 50, i * 50 + 50));
  const chunks = steady ? steadyGroups(sorted).flatMap(cut) : cut(sorted);
  const until = Date.now() + budget;
  const decoded: (Awaited<ReturnType<typeof decodeVinBatch>> | null)[] = [];
  for (let i = 0, step = steady ? 8 : chunks.length || 1; i < chunks.length; i += step) {
    const left = steady ? until - Date.now() : budget;
    // Out of time: the rest is "no answer" now and asked for again next time.
    if (steady && left <= 0) break;
    let refused = 0;
    decoded.push(...(await Promise.all(chunks.slice(i, i + step).map((c) => withinBudget(decodeVinBatch(c).catch((e: unknown) => { if ([403, 429].includes((e as { status?: number })?.status ?? 0)) refused++; throw e; }), left)))));
    // Every one refused, and none came from the cache: asking for the rest only keeps the door shut. They're asked for next time.
    if (steady && refused === step) break;
  }
  const all = Object.assign({}, ...decoded.filter(Boolean)) as Awaited<ReturnType<typeof decodeVinBatch>>;
  for (const [norm, v] of byVin) {
    const d = all[norm];
    out[v] = d ? { valid: true, status: d.year && d.make && d.model ? "decoded" : "partial", year: d.year, make: d.make, model: d.model, decoded: d } : { valid: true, status: "no-answer" };
  }
  return out;
}

/** Sorted VINs in groups that hold still: a VIN's group depends on the VIN alone, and their number only doubles. */
export function steadyGroups(vins: string[]): string[][] {
  let n = 1;
  while (n * 30 < vins.length) n *= 2;
  const groups: string[][] = Array.from({ length: n }, () => []);
  for (const v of vins) groups[[...v].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % n].push(v);
  return groups.filter((g) => g.length);
}
