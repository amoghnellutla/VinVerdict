import "server-only";
import { cache } from "react";
import { myRulesAction } from "@/app/actions/rules";
import { notesOf } from "@/lib/ai/research-auto";
import { allResearch, getResearch } from "@/lib/ai/research-store";
import { researcher } from "@/lib/ai/researchers";
import { breaksAskFor } from "@/lib/breaks/data";
import { listGenRows } from "@/lib/market/store";
import { NO_PREFS } from "@/lib/patient/prefs";
import { doubtedIn } from "@/lib/profile/audit-report";
import { setAside } from "@/lib/profile/drift";
import { stampFor } from "@/lib/profile/stamp";
import { gasNow, withWorth } from "@/lib/profile/worth";
import { cleanDeepList, rulesUnder, withRules, type DeepShown } from "@/lib/searches/deep-result";
import { deepByListing } from "@/lib/searches/car-options";
import { newestAnswers } from "@/lib/searches/deep-lookup";
import { generationPrice } from "@/lib/searches/generation-price";
import { homeZip, isProfileSearch, policyFor } from "@/lib/profile/policy";
import { cleanLedger, ledgerOf, strictLedger } from "@/lib/searches/listed";
import { matches, type SavedSearch } from "@/lib/searches/match";
import { trainPriceModels } from "@/lib/searches/price-model";
import { sightingsOf } from "@/lib/searches/review";
import { reviewedFrom } from "@/lib/searches/review-pages";
import { vinsWorthAsking } from "@/lib/searches/review-urls";
import { listingKey } from "@/lib/searches/run-view";
import { listCollectorRuns, listFound, listSearches, listTraining, vinSightings } from "@/lib/searches/store";
import { profileRule, searchRule, type ValueRule } from "@/lib/searches/target";
import { vinInfo } from "@/lib/searches/vin-info";
import { ownDeeps } from "@/lib/searches/own-deep";
import { signatures } from "@/lib/searches/signature";
import { keptFor } from "@/lib/kept";

/**
 * What Best so far, the run card and a car's report are worked out from, read once a request (React `cache`), shared
 * by app/searches and app/reports/car so every surface decides from the same facts (Best so far fix, 2026-12-24).
 */

/** Works the rule out the first time it's asked for, once: a page where no car waits for a better price never does. */
const once = (make: () => ValueRule) => {
  let rule: ValueRule | null = null;
  return () => (rule ??= make());
};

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
export const genRowsOnce = cache(async () => {
  const sig = await signedOnce();
  // Ninety days of asking prices: a run's few new ones don't move their middle, so they're read again every half hour.
  return sig ? keptFor(`market|${sig.who}`, "", () => listGenRows(90), (v) => (v.ok ? 30 * 60_000 : 0)) : listGenRows(90);
});

/** What's stored, as it stands now (lib/searches/signature), once a request: what was worked out from the same is used again. */
const signedOnce = cache(async () => {
  const s = await searchesOnce();
  return s.ok ? signatures(s.value.map((x) => x.id)) : null;
});
const searchesOnce = cache(() => listSearches());

export const reviewActive = cache(async (searches: SavedSearch[]) => {
  const [sig, mine] = await Promise.all([signedOnce(), rulesOnce()]);
  if (!sig) return reviewNow(searches);
  const whole = (items: Awaited<ReturnType<typeof reviewNow>>) => {
    const rows = items.flatMap((i) => i.reviewed);
    // A read that failed is tried again on the next page; VINs NHTSA hasn't answered for, in a minute.
    return !rows.length || rows.some((r) => r.unread) ? 0 : rows.some((r) => r.vinStatus === "no-answer") ? 60_000 : 5 * 60_000;
  };
  return keptFor(`review|${sig.who}`, JSON.stringify([sig.his, sig.runs, searches.map(({ lastDealerRun: _d, lastCollectorRun: _c, ...s }) => { void _d; void _c; return s; }), mine]), () => reviewNow(searches), whole, sig.cars);
});

async function reviewNow(searches: SavedSearch[]) {
  // With the nationwide profile on every search is read: one left out would keep every car from being a pick (`missed`).
  const policy = policyFor(searches);
  const active = searches.filter((s) => s.active).slice(0, policy ? undefined : 5);
  if (!active.length) return [];
  const buyer = stampFor(searches);
  // What paused searches found (the searches before My rules) counts too when the car fits an active search: the best
  // so far comes from every run since the first (Amogh 2026-12-11).
  const resting = searches.filter((s) => !s.active).slice(0, policy ? undefined : 10);
  const runs = policy ? await runsOnce() : null;
  // What a broken reader said lately isn't trusted, its bad news still counts (lib/profile/drift).
  const doubted = runs?.ok ? doubtedIn(runs.value.map((x) => x.report)) : [];
  const found = async (id: number) => { const f = await listFound(id); return f.ok && doubted.length ? { ...f, value: f.value.map((r) => setAside(r, doubted)) } : f; };
  const [rows, owns, paused] = await Promise.all([genRowsOnce(), Promise.all(active.map((s) => found(s.id))), Promise.all(resting.map((s) => found(s.id)))]);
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
  // One moment for all of it: a price tried again later (`rule`) is judged as of the same one.
  const now = new Date();
  // What the listings' own pages showed when the PC re-opened them: a car taken down leaves every pick.
  const listed = policy ? strictLedger(await ledgerOnce()) : await ledgerOnce();
  const branded = new Set((known ?? []).filter((x) => x.verdict !== "none").map((x) => x.vin));
  const items = (
    await Promise.all(
      active.map(async (s, k) => {
        const own = owns[k];
        // The marker search holds every model: reviewFound trains one price model for each.
        const training = isProfileSearch(s) ? { ok: false as const } : await listTraining(s.make, s.model);
        if (!own.ok) return null;
        const have = new Set(own.value.map((x) => listingKey(x.url)));
        const f = { ok: true as const, value: [...own.value, ...pausedFound.filter((x) => !have.has(listingKey(x.url)) && matches({ ...x.car, price: x.price, url: x.url }, s))] };
        // Every VIN checked like on the search's own page: its check digit, NHTSA's decode against the ad (free,
        // cached), and the same VIN listed elsewhere at another price.
        const vinList = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
        // Every VIN, not the first 60: a match to NHTSA's record is one of the checks a pick needs (lib/searches/eligibility).
        // Free (50 a request, cached for weeks); one that times out leaves its car Checking, never a pick.
        const [vins, seen] = await Promise.all([policy ? vinInfo(vinsWorthAsking(f.value, s, mine, buyer), Infinity, undefined, true) : vinInfo(vinList, 500), vinSightings(vinList)]);
        const learned = training.ok ? training.value.filter((t) => (s.hybrid ? t.car.hybrid === true : t.car.hybrid !== true) && !(t.car.vin && branded.has(t.car.vin))) : undefined;
        const models = learned ? trainPriceModels(learned, now) : null;
        // 500 VINs at a time, all that one read takes; a part that fails leaves what's known of these VINs unread.
        const parts = can ? await Promise.all(Array.from({ length: Math.ceil(vinList.length / 500) }, (_, i) => getResearch(vinList.slice(i * 500, i * 500 + 500)))) : [];
        const stored = can ? new Map(parts.flatMap((p) => [...(p ?? [])])) : null;
        // The rows just read, then every other listing of these VINs, whenever it was seen: bad news outlives its listing.
        const sightings = [...mine, ...(seen.ok ? seen.value.filter((x) => !read.has(listingKey(x.url)) || x.news || x.track) : [])];
        const base = { now, vins, unread: missed || !seen.ok || parts.some((p) => !p), sightings, lastDealerRun: s.lastDealerRun, ...models, research: stored ? notesOf(stored) : undefined, gen, breaks: breaksAskFor, listed, ...(policy ? { strict: true } : {}), buyer };
        // With what the dealers' own pages say, as the collector's deep checks read them (lib/searches/review-pages).
        const { reviewed, found: judged, options } = await reviewedFrom(f.value, s, base);
        return { search: { id: s.id, name: s.name }, reviewed, zip: s.zip, input: { found: judged, search: s, options, training: learned } };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
  // `rule`: what another price would do to one of its cars, by these same rows and options (lib/searches/target).
  if (!policy) return items.map(({ input, ...i }) => ({ ...i, rule: once(() => searchRule(input)) }));
  // What each car costs at home, against every search's cars together (lib/profile/worth).
  const [zip, prefs, fuelPrice] = [homeZip(searches), (await rulesOnce())?.patient ?? NO_PREFS, await gasNow()];
  const priced = await withWorth(items.flatMap((i) => i.reviewed), { zip, prefs, now, fuelPrice });
  let at = 0;
  return items.map(({ input, ...i }) => ({ ...i, reviewed: priced.slice(at, (at += i.reviewed.length)), rule: once(() => profileRule({ ...input, reviewed: priced, prefs, zip, fuelPrice })) }));
}

/** The collector's last 5 run reports, and his saved rules, read once a request. */
export const runsOnce = cache(async () => {
  const sig = await signedOnce();
  return sig ? keptFor(`runs|${sig.who}`, sig.runs, () => listCollectorRuns(6), (v) => (v.ok ? 10 * 60_000 : 0)) : listCollectorRuns(6);
});
export const rulesOnce = cache(() => myRulesAction());
/** His buyer policy, or null while it's off (lib/profile/policy). */
export const policyOnce = cache(async () => {
  const s = await searchesOnce();
  return s.ok ? policyFor(s.value) : null;
});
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
  const [r, mine, policy, own] = await Promise.all([runsOnce(), rulesOnce(), policyOnce(), ownDeeps()]);
  // His rules couldn't be read: no answer counts (a deep check judged without them could back a car they rule out).
  const pc = r.ok ? r.value.flatMap((run) => cleanDeepList(run.report.deep)) : [];
  // One he asked for here reads what's stored, not the page: it never stands over the PC's own reading of the same listing at the same price.
  const asked = own.filter((d) => !pc.some((x) => x.key === d.key && x.price === d.price && x.done?.pageRead === true));
  return newestAnswers(r.ok && mine ? [...pc, ...asked].map((d) => withRules(d, rulesUnder(policy, mine?.rules ?? null))) : []);
});

/** The deep checks as links, by listing, VIN and the VIN's other found listings, for cars known only by an address. A failed read adds none. */
export const deepLinks = cache(async () => {
  const deep = await deepAnswers().catch(() => new Map<string, DeepShown>());
  const vins = [...new Set([...deep.values()].flatMap((d) => (d.vin ? [d.vin] : [])))];
  const seen = await vinSightings(vins).catch(() => null);
  return deepByListing(deep, new Date(), seen?.ok ? seen.value : []);
});
