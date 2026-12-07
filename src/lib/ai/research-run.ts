import "server-only";
import { quotaBlock, reserveUsage } from "@/lib/usage";
import { checkVin, normalizeVin } from "@/lib/vin";
import { getResearch, isFresh, saveResearch, type StoredResearch } from "./research-store";
import { ADVANCED_CREDITS, researchVin, SITES_CREDITS, tavilyAccount, tavilyBlock } from "./vin-research-call";
import { mergeResearch } from "./vin-research";

export type RunResult = { ok: true; stored: StoredResearch; fresh: boolean } | { ok: false; message: string };

const NOT_SET_UP = "Web research isn't set up yet: run supabase/migrations/20261206e_web_research.sql once in Supabase's SQL editor.";

/**
 * Research one VIN for a logged-in owner (the caller checks the allowlist): a stored result from the last 30 days is
 * reused (no search spent); otherwise the free-quota meter is read, the search is counted BEFORE it's made (no stored
 * count, no search), one web search runs, and the result is stored with what the listing looked like.
 */
export async function runResearch(rawVin: string, listing: Record<string, unknown> | null, o: { force?: boolean } = {}): Promise<RunResult> {
  const vin = normalizeVin(rawVin);
  if (!checkVin(vin).ok) return { ok: false, message: "That isn't a valid 17-character VIN (its check digit doesn't match)." };
  const have = await getResearch([vin]);
  if (!have) return { ok: false, message: NOT_SET_UP };
  const old = have.get(vin);
  if (old && isFresh(old) && !o.force) return { ok: true, stored: old, fresh: false };
  const blocked = await quotaBlock({ tavily: ADVANCED_CREDITS + SITES_CREDITS });
  if (blocked) return { ok: false, message: blocked };
  // Tavily's own account: free plan, pay-as-you-go off, and its own count under 95% (it sees every search).
  const account = tavilyBlock(await tavilyAccount(), ADVANCED_CREDITS + SITES_CREDITS);
  if (account) return { ok: false, message: account };
  const r = await researchVin(vin, (credits) => reserveUsage("tavily", credits));
  if (!r.ok) return { ok: false, message: r.reason === "unconfigured" ? "The free web search key (TAVILY_API_KEY) isn't set on this server yet." : r.reason === "quota" ? NOT_SET_UP : "The web search didn't answer just now. Try again in a minute." };
  // A record found before stays: merged with what this search found.
  const saved = await saveResearch(mergeResearch(old?.result, r.research), listing ?? null);
  if (!saved) return { ok: false, message: NOT_SET_UP };
  const after = await getResearch([vin]);
  const stored = after?.get(vin);
  return stored ? { ok: true, stored, fresh: true } : { ok: false, message: NOT_SET_UP };
}
