import "server-only";
import type { Reviewed, ResearchNote } from "@/lib/searches/review";
import { getResearch, researchedToday, type StoredResearch } from "./research-store";
import { runResearch } from "./research-run";
import { listingFacts, randomPick, toResearch } from "./research-facts";
import { getUsage, MONTHLY_LIMIT } from "@/lib/usage";
import { tavilyAccount } from "./vin-research-call";

/** At most this many new searches each time an owner opens a search's results, and this many a day in all (both under
 * the free 1,000 a month: 30 × 31 = 930, inside the meter's 950). */
export const AUTO_PER_LOAD = 10;
/** VINs a day at least (each VIN costs up to 3 credits: an advanced search and, when it finds no auction record, one
 * limited to the auction-record sites). */
export const AUTO_PER_DAY = 20;
const CREDITS_PER_VIN = 3;
const BUDGET_MS = 8_000;

/**
 * The owner's stored research for these cars, after researching up to AUTO_PER_LOAD new ones (AUTO_PER_DAY a day).
 * Waits at most BUDGET_MS; anything slower is stored and shows on the next visit. Null when research isn't set up.
 */
export async function researchFor(reviewed: Reviewed[], now = new Date()): Promise<Record<string, ResearchNote> | null> {
  const vins = [...new Set(reviewed.map((r) => r.vin ?? r.car.vin).filter((v): v is string => !!v))];
  const known = await getResearch(vins);
  if (!known) return null;
  const today = await researchedToday(now);
  // The day's allowance follows what's left of the month's free searches: twice the even share of what remains,
  // at least AUTO_PER_DAY, at most 150 (the meter still stops everything at 95% of the month's free 1,000).
  // The higher of VinVerdict's own meter and Tavily's own count (which sees every search, wherever it ran).
  const [meter, account] = await Promise.all([getUsage(), tavilyAccount()]);
  const used = meter ? { tavily: Math.max(meter.tavily, account?.used ?? 0) } : null;
  const daysLeft = Math.max(1, Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - now.getTime()) / 86_400_000));
  const perDay = used ? Math.min(60, Math.max(AUTO_PER_DAY, Math.floor(((MONTHLY_LIMIT.tavily * 0.95 - used.tavily) / CREDITS_PER_VIN / daysLeft) * 2))) : AUTO_PER_DAY;
  const room = today == null ? 0 : Math.max(0, Math.min(AUTO_PER_LOAD, perDay - today));
  // The best candidates, and (when there's room) one random car, marked as such, so the model and the scorecard
  // also see ordinary cars.
  const next = toResearch(reviewed, known, now).slice(0, Math.max(0, room - 1));
  const random = room > next.length ? randomPick(reviewed, known, now, next) : null;
  const jobs = [...next.map((r) => ({ r, facts: listingFacts(r) })), ...(random ? [{ r: random, facts: { ...listingFacts(random), sample: "random" } }] : [])];
  if (jobs.length) {
    const runs = Promise.all(jobs.map(({ r, facts }) => runResearch(r.vin ?? r.car.vin!, facts).then((x) => (x.ok ? known.set(x.stored.vin, x.stored) : null))));
    await Promise.race([runs, new Promise((resolve) => setTimeout(resolve, BUDGET_MS))]);
  }
  return notesOf(known);
}

/** Stored research as the review reads it (one note per VIN). */
export function notesOf(known: Map<string, StoredResearch>): Record<string, ResearchNote> {
  return Object.fromEntries([...known.values()].map((s) => { const f = s.result?.findings?.[0]; return [s.vin, { verdict: s.verdict, headline: s.headline, at: s.searchedAt, source: f ? { label: f.source.label, url: f.source.url } : null, seen: (s.result?.sources ?? []).filter((x) => x.vinTied).length, records: (s.result?.records ?? []).slice(0, 6).map((x) => ({ site: x.site, auction: x.auction, miles: x.miles, date: x.date, doc: x.doc, price: x.price ?? null })) }]; }));
}
