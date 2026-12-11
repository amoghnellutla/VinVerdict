import "server-only";
import { AUCTION_RECORD_SITES, findingsFrom, researchQuery, verdictOf, type Page, type VinResearch } from "./vin-research";

/**
 * Web searches for a VIN through Tavily's free plan (1,000 credits a month, no card: "If you exhaust your monthly
 * credits, requests will stop", tavily.com/pricing, read 2026-12-06), then VinVerdict's own reading of the pages they
 * return (vin-research.ts).
 *
 * Two searches, because one isn't dependable (measured 2026-12-07: the same basic search for one Camry's VIN returned 8
 * pages carrying it in the morning and 0, three times running, in the afternoon):
 * 1. an advanced search for the exact VIN (2 credits), which found every case the basic one did and more;
 * 2. when that finds no auction-record site, a search limited to those sites (1 credit), which found records the
 *    advanced one missed.
 * Each search's credits are counted before it runs (`reserve`); no stored count, no search.
 *
 * Hard rule (never spend money): the Tavily account must stay on the free plan with no card (workflows/no_charges.md).
 * The key lives only in .env.local / Vercel (TAVILY_API_KEY); without it nothing is sent.
 */

const ENDPOINT = "https://api.tavily.com/search";
export const ADVANCED_CREDITS = 2;
export const SITES_CREDITS = 1;

export type ResearchResult = { ok: true; research: VinResearch; credits: number } | { ok: false; reason: "unconfigured" | "busy" | "quota" };

/** One Tavily search (the key from the caller); the pages, or null when it didn't answer. The caller counts the credits first. */
export async function search(key: string, body: Record<string, unknown>): Promise<Page[] | null> {
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ max_results: 10, include_answer: false, include_raw_content: false, ...body }),
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const results = ((await res.json()) as { results?: unknown[] })?.results;
    return (Array.isArray(results) ? results : []).flatMap((x) => {
      const r = x as { title?: unknown; url?: unknown; content?: unknown };
      return typeof r.url === "string" && /^https:\/\//.test(r.url)
        ? [{ url: r.url.slice(0, 500), title: typeof r.title === "string" ? r.title : "", text: typeof r.content === "string" ? r.content.slice(0, 4_000) : "" }]
        : [];
    });
  } catch {
    return null;
  }
}

/** `reserve(credits)` counts credits on the free-quota meter before a search; false stops it (fails closed). */
export async function researchVin(vin: string, reserve: (credits: number) => Promise<boolean>, now = new Date()): Promise<ResearchResult> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return { ok: false, reason: "unconfigured" };
  const query = researchQuery(vin);
  if (!(await reserve(ADVANCED_CREDITS))) return { ok: false, reason: "quota" };
  const first = await search(key, { query, search_depth: "advanced" });
  if (!first) return { ok: false, reason: "busy" };
  let pages = first;
  let credits = ADVANCED_CREDITS;
  const sawAuction = findingsFrom(vin, first).records.some((r) => r.auction);
  if (!sawAuction && (await reserve(SITES_CREDITS))) {
    credits += SITES_CREDITS;
    const second = await search(key, { query, search_depth: "basic", include_domains: AUCTION_RECORD_SITES });
    if (second) pages = [...first, ...second.filter((p) => !first.some((q) => q.url === p.url))];
  }
  const { sources, findings, records } = findingsFrom(vin, pages);
  return { ok: true, credits, research: { vin, at: now.toISOString(), engine: "Tavily", query, sources, findings, records, verdict: verdictOf(findings) } };
}

/**
 * Tavily's own account numbers (GET /usage; free, no credit): the plan, the credits used and the plan's limit, and
 * pay-as-you-go. Read 2026-12-07: {"account":{"current_plan":"Researcher","plan_usage":352,"plan_limit":1000,
 * "paygo_usage":0,"paygo_limit":null}}. Null when it can't be read.
 */
export type TavilyAccount = { plan: string; used: number; limit: number; paygoUsage: number; paygoLimit: number | null };
export async function tavilyAccount(): Promise<TavilyAccount | null> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.tavily.com/usage", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8_000), cache: "no-store" });
    if (!res.ok) return null;
    const a = ((await res.json()) as { account?: Record<string, unknown> })?.account;
    if (!a || typeof a.plan_usage !== "number" || typeof a.plan_limit !== "number") return null;
    return {
      plan: typeof a.current_plan === "string" ? a.current_plan : "",
      used: a.plan_usage,
      limit: a.plan_limit,
      paygoUsage: typeof a.paygo_usage === "number" ? a.paygo_usage : 0,
      paygoLimit: typeof a.paygo_limit === "number" ? a.paygo_limit : null,
    };
  } catch {
    return null;
  }
}

/**
 * Never spend money: refuse unless the account is on the free Researcher plan with pay-as-you-go off, and the plan's
 * own count (with this search's credits) stays under 95% of its limit. A message to show, or null when it's fine.
 * An account that can't be read refuses too: the app's own meter can't see searches made elsewhere.
 */
export function tavilyBlock(a: TavilyAccount | null, credits: number): string | null {
  if (!a) return "Can't read the free web search account just now, so the search is skipped (VinVerdict never risks a paid search). Try again in a minute.";
  if (a.plan !== "Researcher" || a.paygoLimit != null || a.paygoUsage > 0) return "The web search account isn't on the free plan (or pay-as-you-go is on), so VinVerdict won't search: set it back to the free Researcher plan.";
  if (a.used + credits > a.limit * 0.95) return `This month's free web searches are used up (${a.used} of ${a.limit}). They reset with the plan.`;
  return null;
}
