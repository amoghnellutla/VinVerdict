"use server";

import { runResearch } from "@/lib/ai/research-run";
import { researcher } from "@/lib/ai/researchers";
import type { StoredResearch } from "@/lib/ai/research-store";
import { rateLimit } from "@/lib/rate-limit";

export type ResearchState = { status: "ok"; stored: StoredResearch; fresh: boolean } | { status: "error"; message: string };

/**
 * "Research this VIN online" (owners only: RESEARCH_USER_IDS). Login and allowlist, a per-minute limit, then
 * `runResearch` (a stored result from the last 30 days, or one counted, free web search).
 */
export async function researchVinAction(input: { vin: unknown; listing?: unknown; force?: unknown }): Promise<ResearchState> {
  const who = await researcher();
  if (!who) return { status: "error", message: "Researching a VIN online is for the site's owners only for now." };
  if (!rateLimit(`research:${who.id}`, 6, 60_000)) return { status: "error", message: "Too many in a minute. Wait a moment and try again." };
  if (typeof input.vin !== "string") return { status: "error", message: "No VIN to research." };
  // What the listing looked like (the model's inputs): plain numbers and short words only.
  const listing: Record<string, unknown> = {};
  if (input.listing && typeof input.listing === "object") {
    for (const [k, v] of Object.entries(input.listing as Record<string, unknown>).slice(0, 20)) {
      if (!/^[a-zA-Z]{1,20}$/.test(k)) continue;
      if (typeof v === "number" && Number.isFinite(v)) listing[k] = v;
      else if (typeof v === "string") listing[k] = v.replace(/[\u0000-\u001f]/g, "").slice(0, 120);
      else if (typeof v === "boolean") listing[k] = v;
    }
  }
  const r = await runResearch(input.vin, Object.keys(listing).length ? listing : null, { force: input.force === true });
  return r.ok ? { status: "ok", stored: r.stored, fresh: r.fresh } : { status: "error", message: r.message };
}
