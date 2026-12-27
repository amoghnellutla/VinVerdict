import "server-only";
import { cache } from "react";
import { myRulesAction } from "@/app/actions/rules";
import { notesOf } from "@/lib/ai/research-auto";
import { allResearch, getResearch } from "@/lib/ai/research-store";
import { researcher } from "@/lib/ai/researchers";
import { breaksAskFor } from "@/lib/breaks/data";
import { listGenRows } from "@/lib/market/store";
import { cleanDeepList, withRules, type DeepShown } from "@/lib/searches/deep-result";
import { deepByListing } from "@/lib/searches/car-options";
import { newestAnswers } from "@/lib/searches/deep-lookup";
import { generationPrice } from "@/lib/searches/generation-price";
import { cleanLedger, ledgerOf } from "@/lib/searches/listed";
import { matches, type SavedSearch } from "@/lib/searches/match";
import { trainPriceModels } from "@/lib/searches/price-model";
import { sightingsOf } from "@/lib/searches/review";
import { reviewWithPages } from "@/lib/searches/review-pages";
import { listingKey } from "@/lib/searches/run-view";
import { listCollectorRuns, listFound, listTraining, vinSightings } from "@/lib/searches/store";
import { vinInfo } from "@/lib/searches/vin-info";

/**
 * What Best so far, the run card and a car's report are worked out from, read once a request (React `cache`), shared
 * by app/searches and app/reports/car so every surface decides from the same facts (Best so far fix, 2026-12-24).
 */

/**
 * The strongest cars across all active searches (lib/searches/best): clean title on record first, then the closest to
 * verified, with what's done and what's left. Uses only what's stored (no new web searches here), the same price model,
 * and NHTSA's free decode of the finalists' VINs.
 */
/**
 * Every active search's found cars, checked (`reviewFound`: VIN, scam signs, too cheap to trust, price against its
 * twins), from what's stored only. Shared by "Best for you" and the last run's card in one request (React `cache`).
 */
/** The market table's last 90 days, read once a request (each generation's asking prices). */
export const genRowsOnce = cache(() => listGenRows(90));

export const reviewActive = cache(async (searches: SavedSearch[]) => {
  const active = searches.filter((s) => s.active).slice(0, 5);
  if (!active.length) return [];
  // What paused searches found (the searches before My rules) counts too when the car fits an active search: the best
  // so far comes from every run since the first (Amogh 2026-12-11).
  const resting = searches.filter((s) => !s.active).slice(0, 10);
  const [rows, owns, paused] = await Promise.all([genRowsOnce(), Promise.all(active.map((s) => listFound(s.id))), Promise.all(resting.map((s) => listFound(s.id)))]);
  const pausedFound = paused.flatMap((f) => (f.ok ? f.value : []));
  // A search that couldn't be read may hold another listing of a car here, with bad news: no car is a pick until it is
  // (lib/searches/eligibility `records-unread`). The same when there are more searches than are read here.
  const missed = [...owns, ...paused].some((f) => !f.ok) || active.length + resting.length < searches.length;
  const mine = sightingsOf([...owns.flatMap((f) => (f.ok ? f.value : [])), ...pausedFound]);
  const read = new Set(mine.map((x) => listingKey(x.url)));
  // A generation with few cars in a search is judged against its own generation in the market table.
  const gen = rows.ok ? (c: Parameters<typeof generationPrice>[1]) => generationPrice(rows.value, c) : undefined;
  const can = !!(await researcher());
  const known = can ? await allResearch() : null;
  // What the listings' own pages showed when the PC re-opened them: a car taken down leaves every pick.
  const listed = await ledgerOnce();
  const branded = new Set((known ?? []).filter((x) => x.verdict !== "none").map((x) => x.vin));
  return (
    await Promise.all(
      active.map(async (s, k) => {
        const own = owns[k];
        const training = await listTraining(s.make, s.model);
        if (!own.ok) return null;
        const have = new Set(own.value.map((x) => listingKey(x.url)));
        const f = { ok: true as const, value: [...own.value, ...pausedFound.filter((x) => !have.has(listingKey(x.url)) && matches({ ...x.car, price: x.price, url: x.url }, s))] };
        // Every VIN checked like on the search's own page: its check digit, NHTSA's decode against the ad (free,
        // cached), and the same VIN listed elsewhere at another price.
        const vinList = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
        // Every VIN, not the first 60: a match to NHTSA's record is one of the checks a pick needs (lib/searches/eligibility).
        // Free (50 a request, cached for weeks); one that times out leaves its car Checking, never a pick.
        const [vins, seen] = await Promise.all([vinInfo(vinList, 500), vinSightings(vinList)]);
        const models = training.ok ? trainPriceModels(training.value.filter((t) => (s.hybrid ? t.car.hybrid === true : t.car.hybrid !== true) && !(t.car.vin && branded.has(t.car.vin)))) : null;
        // 500 VINs at a time, all that one read takes; a part that fails leaves what's known of these VINs unread.
        const parts = can ? await Promise.all(Array.from({ length: Math.ceil(vinList.length / 500) }, (_, i) => getResearch(vinList.slice(i * 500, i * 500 + 500)))) : [];
        const stored = can ? new Map(parts.flatMap((p) => [...(p ?? [])])) : null;
        // The rows just read, then every other listing of these VINs, whenever it was seen: bad news outlives its listing.
        const sightings = [...mine, ...(seen.ok ? seen.value.filter((x) => !read.has(listingKey(x.url)) || x.news || x.track) : [])];
        const base = { vins, unread: missed || !seen.ok || parts.some((p) => !p), sightings, lastDealerRun: s.lastDealerRun, ...models, research: stored ? notesOf(stored) : undefined, gen, breaks: breaksAskFor, listed };
        // With what the dealers' own pages say, as the collector's deep checks read them (lib/searches/review-pages).
        const reviewed = await reviewWithPages(f.value, s, base);
        return { search: { id: s.id, name: s.name }, reviewed, zip: s.zip };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
});

/** The collector's last 5 run reports, and his saved rules, read once a request. */
export const runsOnce = cache(() => listCollectorRuns(6));
export const rulesOnce = cache(() => myRulesAction());
/** The collector's ledger of re-opened listing pages, from its stored run reports (each listing's newest check). */
export const ledgerOnce = cache(async () => {
  const r = await runsOnce();
  return ledgerOf(r.ok ? r.value.map((x) => cleanLedger(x.report.listed)) : []);
});

/**
 * The deep checks' answers (the full check with the price check and the free AI analyst), newest first across the
 * stored runs (the collector re-sends each for a week), with his saved rules applied again: they always win.
 */
export const deepAnswers = cache(async () => {
  const [r, mine] = await Promise.all([runsOnce(), rulesOnce()]);
  // His rules couldn't be read: no answer counts (a deep check judged without them could back a car they rule out).
  return newestAnswers(r.ok && mine ? r.value.flatMap((run) => cleanDeepList(run.report.deep)).map((d) => withRules(d, mine?.rules ?? null)) : []);
});

/** The deep checks as links, by listing, VIN and the VIN's other found listings, for cars known only by an address. A failed read adds none. */
export const deepLinks = cache(async () => {
  const deep = await deepAnswers().catch(() => new Map<string, DeepShown>());
  const vins = [...new Set([...deep.values()].flatMap((d) => (d.vin ? [d.vin] : [])))];
  const seen = await vinSightings(vins).catch(() => null);
  return deepByListing(deep, new Date(), seen?.ok ? seen.value : []);
});
