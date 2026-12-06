import "server-only";
import { findingsFrom, researchQuery, verdictOf, type Page, type VinResearch } from "./vin-research";

/**
 * One web search for a VIN through Tavily's free plan (1,000 searches a month, no credit card: "If you exhaust your
 * monthly credits, requests will stop", tavily.com/pricing, read 2026-12-06), then VinVerdict's own reading of the
 * pages it returns (vin-research.ts). A basic search costs 1 credit; never retried.
 *
 * Hard rule (never spend money): the Tavily account must stay on the free plan with no card (workflows/no_charges.md).
 * The key lives only in .env.local / Vercel (TAVILY_API_KEY); without it nothing is sent.
 */

const ENDPOINT = "https://api.tavily.com/search";

export type ResearchResult = { ok: true; research: VinResearch } | { ok: false; reason: "unconfigured" | "busy" };

export async function researchVin(vin: string, now = new Date()): Promise<ResearchResult> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return { ok: false, reason: "unconfigured" };
  const query = researchQuery(vin);
  let raw: unknown;
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, search_depth: "basic", max_results: 10, include_answer: false, include_raw_content: false }),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, reason: "busy" };
    raw = await res.json();
  } catch {
    return { ok: false, reason: "busy" };
  }
  const results = (raw as { results?: unknown[] })?.results;
  const pages: Page[] = (Array.isArray(results) ? results : []).flatMap((x) => {
    const r = x as { title?: unknown; url?: unknown; content?: unknown };
    return typeof r.url === "string" && /^https:\/\//.test(r.url)
      ? [{ url: r.url.slice(0, 500), title: typeof r.title === "string" ? r.title : "", text: typeof r.content === "string" ? r.content.slice(0, 4_000) : "" }]
      : [];
  });
  const { sources, findings, records } = findingsFrom(vin, pages);
  return { ok: true, research: { vin, at: now.toISOString(), engine: "Tavily", query, sources, findings, records, verdict: verdictOf(findings) } };
}
