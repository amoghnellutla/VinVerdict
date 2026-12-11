import "server-only";
import { cacheLife } from "next/cache";
import { aiJson } from "@/lib/ai/client";
import { search } from "@/lib/ai/vin-research-call";
import { checkDealerClaims, dealerMessages, dealerQuery, namesDealer, type DealerResearch } from "./outside";

/** One basic Tavily search (1 credit; tavily.com/pricing). */
export const DEALER_CREDITS = 1;
const DAY = 86_400;

/**
 * What the web says about a dealer: one Tavily search for its name and place, the pages that name it (`namesDealer`),
 * then a free AI reads them and every claim it reports is checked against its page (`checkDealerClaims`). Kept a week
 * for every server instance, per dealer and place, so the same dealer isn't searched again; a search or AI read that
 * fails throws, so a failure isn't kept. The caller checks and counts the free quota first.
 */
export async function dealerResearch(name: string, city: string | null, state: string | null): Promise<DealerResearch> {
  "use cache: remote";
  cacheLife({ stale: 3_600, revalidate: 7 * DAY, expire: 30 * DAY });
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new Error("unconfigured");
  const dealer = { name, city, state };
  const query = dealerQuery(dealer);
  const pages = await search(key, { query, search_depth: "basic", max_results: 8 });
  if (!pages) throw new Error("search");
  const named = pages.filter((p) => namesDealer(p, dealer));
  if (!named.length) return { dealer, query, pages: pages.length, named: 0, claims: [] };
  const r = await aiJson({ messages: dealerMessages(dealer, named), validate: (raw) => checkDealerClaims(raw, named, dealer), maxTokens: 1_200, deadlineMs: 40_000 });
  if (!r.ok) throw new Error("ai");
  return { dealer, query, pages: pages.length, named: named.length, claims: r.data };
}
