import "server-only";
import type { Reviewed, ResearchNote } from "@/lib/searches/review";
import { getResearch, researchedToday } from "./research-store";
import { runResearch } from "./research-run";
import { listingFacts, randomPick, toResearch } from "./research-facts";

/** At most this many new searches each time an owner opens a search's results, and this many a day in all (both under
 * the free 1,000 a month: 30 × 31 = 930, inside the meter's 950). */
export const AUTO_PER_LOAD = 4;
export const AUTO_PER_DAY = 30;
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
  const room = today == null ? 0 : Math.max(0, Math.min(AUTO_PER_LOAD, AUTO_PER_DAY - today));
  // The best candidates, and (when there's room) one random car, marked as such, so the model and the scorecard
  // also see ordinary cars.
  const next = toResearch(reviewed, known, now).slice(0, Math.max(0, room - 1));
  const random = room > next.length ? randomPick(reviewed, known, now, next) : null;
  const jobs = [...next.map((r) => ({ r, facts: listingFacts(r) })), ...(random ? [{ r: random, facts: { ...listingFacts(random), sample: "random" } }] : [])];
  if (jobs.length) {
    const runs = Promise.all(jobs.map(({ r, facts }) => runResearch(r.vin ?? r.car.vin!, facts).then((x) => (x.ok ? known.set(x.stored.vin, x.stored) : null))));
    await Promise.race([runs, new Promise((resolve) => setTimeout(resolve, BUDGET_MS))]);
  }
  return Object.fromEntries([...known.values()].map((s) => { const f = s.result?.findings?.[0]; return [s.vin, { verdict: s.verdict, headline: s.headline, at: s.searchedAt, source: f ? { label: f.source.label, url: f.source.url } : null, records: (s.result?.records ?? []).slice(0, 6).map((x) => ({ site: x.site, auction: x.auction, miles: x.miles, date: x.date, doc: x.doc })) }]; }));
}
