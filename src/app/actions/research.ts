"use server";

import { runResearch } from "@/lib/ai/research-run";
import { researcher } from "@/lib/ai/researchers";
import type { StoredResearch } from "@/lib/ai/research-store";
import { rateLimit } from "@/lib/rate-limit";
import { quotaBlock, reserveUsage } from "@/lib/usage";
import { tavilyAccount, tavilyBlock } from "@/lib/ai/vin-research-call";
import { DEALER_CREDITS, dealerResearch } from "@/lib/verdict/dealer-call";
import { searchableDealer, type DealerResearch } from "@/lib/verdict/outside";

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

export type DealerState = { status: "ok"; research: DealerResearch } | { status: "error"; message: string };

const word = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f"<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * What the web says about this car's dealer (owners with research on): the dealer's name and place from the listing,
 * checked; the free quota read (VinVerdict's meter, then Tavily's own account) and the search counted before it's
 * made, a cached answer included (the safe side); then `dealerResearch`, kept a week per dealer.
 */
export async function dealerResearchAction(input: { name: unknown; city: unknown; state: unknown }): Promise<DealerState> {
  const who = await researcher();
  if (!who) return { status: "error", message: "Researching a dealer online is for the site's owners only for now." };
  if (!rateLimit(`research:${who.id}`, 6, 60_000)) return { status: "error", message: "Too many in a minute. Wait a moment and try again." };
  const name = word(input.name, 80);
  if (!searchableDealer(name)) return { status: "error", message: "No dealer name to search." };
  const city = word(input.city, 40) || null;
  const state = /^[A-Z]{2}$/.test(word(input.state, 2)) ? word(input.state, 2) : null;
  // Without a place, another business with the same name could answer for this one.
  if (!city && !state) return { status: "error", message: "No dealer place to search." };
  const blocked = (await quotaBlock({ tavily: DEALER_CREDITS })) ?? tavilyBlock(await tavilyAccount(), DEALER_CREDITS);
  if (blocked) return { status: "error", message: blocked };
  if (!(await reserveUsage("tavily", DEALER_CREDITS))) return { status: "error", message: "Can't count the free web searches just now, so the search is skipped." };
  try {
    return { status: "ok", research: await dealerResearch(name, city, state) };
  } catch {
    return { status: "error", message: "The web search or the free AI didn't answer just now. Try again later." };
  }
}
