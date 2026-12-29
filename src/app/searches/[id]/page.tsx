import type { Metadata } from "next";
import Link from "next/link";
import { breaksAskFor } from "@/lib/breaks/data";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { SearchResults } from "@/components/searches/SearchResults";
import { getComplaintSummary, getRecalls, getSafetyRatings } from "@/lib/nhtsa/client";
import { NHTSA_PAGE_BUDGET_MS, withinBudget } from "@/lib/budget";
import { yearRows, type YearNhtsa } from "@/lib/searches/years";
import { carName } from "@/lib/deal/market";
import { listGenRows } from "@/lib/market/store";
import { generationPrice } from "@/lib/searches/generation-price";
import { parseListing } from "@/lib/listing/parse";
import { buildVerdict } from "@/lib/verdict";
import { reviewFound, type Reviewed, type VinInfo } from "@/lib/searches/review";
import { vinInfo } from "@/lib/searches/vin-info";
import { vinsWorthAsking } from "@/lib/searches/review-urls";
import { NOT_SERIOUS } from "@/lib/searches/pick-check";
import { standingsFor } from "@/lib/searches/standing";
import { getSearch, listCollectorRuns, listSearches, listFound, listTraining, vinSightings } from "@/lib/searches/store";
import { cleanLedger, ledgerOf, strictLedger } from "@/lib/searches/listed";
import { deepOption } from "@/lib/searches/car-options";
import { stampFor } from "@/lib/profile/stamp";
import { deepAnswers } from "../board-data";
import { boardOrNull } from "../load";
import { trainPriceModels } from "@/lib/searches/price-model";
import { researcher } from "@/lib/ai/researchers";
import { currentUser } from "@/lib/auth/session";
import { researchFor } from "@/lib/ai/research-auto";
import { dealerPage } from "@/lib/deal/history-link-fetch";
import { pageFacts, type PageFacts } from "@/lib/deal/page-facts";
import { withPageFees } from "@/lib/searches/dealer-pages";
import { gsaVehicleLots } from "@/lib/auctions/gsa-client";
import { lotFits } from "@/lib/auctions/gsa";
import type { AuctionsInfo } from "@/components/searches/Auctions";
import { allResearch } from "@/lib/ai/research-store";
import { isProfileSearch, NATIONWIDE_SEDAN } from "@/lib/profile/policy";
import { policyRequires } from "@/lib/profile/words";
import { dealerRecord, trainTitleModel } from "@/lib/searches/title-model";

export const metadata: Metadata = { title: "Auto search results" };

// With Cache Components, a param with no generateStaticParams is runtime data, read inside Suspense.
export default function SearchResultsPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <OwnerHub active="/searches" description="Everything this search found nationwide, checked: the lowest price for its year and miles first, anything with a serious warning last. Only the cars on Best so far are picks." />
      <Suspense fallback={<p className="text-muted">Loading what it found…</p>}>
        {params.then(({ id }) => <Results id={Number(id)} />)}
      </Suspense>
    </>
  );
}


/**
 * The full free VinVerdict check, by itself, on the good and great deals (at most 30): the same verdict as pasting the
 * listing (its words when they were read, else its card facts, with the NHTSA decode of its VIN), and the model
 * year's recall count (NHTSA, cached). Nothing paid is used.
 */
async function autoCheck(list: Reviewed[], vins: Record<string, VinInfo>, make: string, nhtsa: { name: string; years: Record<number, YearNhtsa> }) {
  const picks = list.filter((r) => !r.stop && (r.tier === "great" || r.tier === "good")).slice(0, 30);
  // The same NHTSA name and counts as "Which year?" (a hybrid's own record), so a card and the table always agree.
  const recallCount = new Map<number, Promise<number | null>>();
  const recallsFor = (year: number) => {
    if (year in nhtsa.years) return Promise.resolve(nhtsa.years[year].recalls?.length ?? null);
    if (!recallCount.has(year)) recallCount.set(year, withinBudget(getRecalls({ year, make, model: nhtsa.name }), NHTSA_PAGE_BUDGET_MS).then((r) => r?.length ?? null));
    return recallCount.get(year)!;
  };
  await Promise.all(
    picks.map(async (r) => {
      const c = r.car;
      const text = c.adText ?? [carName(c), `$${r.price.toLocaleString("en-US")}`, c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "", r.vin ? `VIN ${r.vin}` : "", c.cleanTitle ? "Clean title" : ""].filter(Boolean).join("\n");
      const decoded = r.vin ? vins[r.vin]?.decoded ?? null : null;
      const v = buildVerdict({ text, listing: parseListing(text), decoded }, {});
      const serious = v.hits.filter((h) => h.action === "hide" && !NOT_SERIOUS.has(h.id));
      const recalls = c.year ? await recallsFor(c.year) : null;
      const recallText = recalls ? `; ${recalls} recall${recalls === 1 ? "" : "s"} for the ${c.year} model year (ask the dealer which are done, or check by VIN)` : "";
      r.check = serious.length
        ? { level: "stop", text: `Serious: ${serious.map((h) => h.title).join(", ")}`, recalls }
        : !r.vin
          ? { level: "ask", text: `Checked: nothing serious in the listing; ask for the VIN to check its history${recallText}`, recalls }
          : !decoded
            ? { level: "ask", text: `Nothing serious in the listing, but its VIN couldn't be checked with NHTSA just now (reload later)${recallText}`, recalls }
            : { level: "ok", text: `The VIN matches NHTSA's record and the listing shows nothing serious (its title and accidents aren't checked here: run NICB VINCheck)${recallText}`, recalls };
    }),
  );
}

/**
 * GSA Auctions lots for this search: those that fit it (make, model, years, hybrid, miles) and pass the strict filter
 * (runs and drives, no damage, in the lot's own words), each VIN checked with NHTSA; the 300-mile limit is applied on
 * the page (it knows the buyer's ZIP). Null when GSA can't be read.
 */
async function auctionsFor(s: { make: string; model: string; hybrid: boolean | null; minYear: number; maxYear: number; maxMiles: number | null }): Promise<AuctionsInfo> {
  const all = await withinBudget(gsaVehicleLots(), 6_000).catch(() => null);
  if (!all) return null;
  const fit = all.filter((l) => lotFits(l, s, null));
  const ok = fit.filter((l) => !l.rejected).slice(0, 20);
  const info = await vinInfo(ok.map((l) => l.vin).filter((v): v is string => !!v));
  const name = (x: string | null | undefined) => (x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return {
    lots: ok.map((l) => {
      const d = l.vin ? info[l.vin] : undefined;
      const vinMatch = !d ? null : !d.valid ? false : d.make && l.make && name(d.make) !== name(l.make) ? false : d.year && l.year && d.year !== l.year ? false : true;
      return { ...l, vinMatch };
    }),
    turnedDown: fit.filter((l) => l.rejected).map((l) => ({ title: l.title, why: l.rejected! })),
    checked: all.length,
  };
}

/**
 * The free Carfax or AutoCheck report each top dealer car's own listing page links (the one free source that settles
 * its title and accidents): the best 15 dealer cars that fit, read within the page's budget, cached a week a page.
 */
async function dealerPages(list: Reviewed[]): Promise<Map<string, NonNullable<Awaited<ReturnType<typeof dealerPage>>>>> {
  // Title questions and the best deals first; cars just outside the search after them (they're shown too).
  const rank = (r: Reviewed) => (r.titleRisk || r.tier === "great" ? 0 : r.tier === "good" ? 1 : 2) + (r.car.miss ? 3 : 0);
  const top = list
    .filter((r) => !r.stop && !r.maybeSold && r.source === "dealer" && r.car.seller !== "private")
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 25);
  const out = new Map<string, NonNullable<Awaited<ReturnType<typeof dealerPage>>>>();
  await Promise.all(
    top.map(async (r) => {
      const page = await withinBudget(dealerPage(r.url), NHTSA_PAGE_BUDGET_MS).catch(() => null);
      if (page) out.set(r.url, page);
    }),
  );
  return out;
}

/**
 * NHTSA's free record for each model year of the search (at most 8, newest first; cached). A hybrid search reads the
 * hybrid's own NHTSA name ("Camry Hybrid"), or the plain model when NHTSA has nothing under it.
 */
async function yearsNhtsa(make: string, model: string, hybrid: boolean, minYear: number, maxYear: number): Promise<{ name: string; years: Record<number, YearNhtsa> }> {
  const years: number[] = [];
  for (let y = maxYear; y >= minYear && years.length < 8; y--) years.push(y);
  const read = async (name: string) => {
    const out: Record<number, YearNhtsa> = {};
    await Promise.all(
      years.map(async (year) => {
        // NHTSA within the page's budget (some of its lookups time out after 30 seconds): late is "–" this time.
        const [recalls, complaints, ratings] = await Promise.all([
          withinBudget(getRecalls({ year, make, model: name }), NHTSA_PAGE_BUDGET_MS),
          withinBudget(getComplaintSummary({ year, make, model: name }), NHTSA_PAGE_BUDGET_MS),
          withinBudget(getSafetyRatings({ year, make, model: name }), NHTSA_PAGE_BUDGET_MS),
        ]);
        out[year] = { recalls, complaints, ratings };
      }),
    );
    return out;
  };
  // A hybrid's own record and the plain model's, read at the same time (one budget, not two in a row).
  const [h, plain] = await Promise.all([hybrid ? read(`${model} Hybrid`) : Promise.resolve(null), read(model)]);
  if (h && Object.values(h).some((x) => (x.complaints?.total ?? 0) > 0 || (x.recalls?.length ?? 0) > 0)) return { name: `${model} Hybrid`, years: h };
  return { name: model, years: plain };
}

/** The nationwide search isn't one make and model, so it has no results page of its own: its rules, and where its cars are. */
function NationwideSearch({ active, zip }: { active: boolean; zip: string | null }) {
  return (
    <section className="max-w-3xl" aria-labelledby="nationwide">
      <h2 id="nationwide" className="section-title">Nationwide sedans</h2>
      <p className="max-w-[68ch]">
        {active ? "This search is on. Its cars, and every other car your searches found, are checked against its rules on Auto search." : "This search is paused, so its rules decide nothing right now. Turn it on again in Settings."}
      </p>
      <ul className="nums mt-3 list-disc space-y-0.5 pl-5">
        {policyRequires(NATIONWIDE_SEDAN).map((x) => <li key={x}>{x}</li>)}
      </ul>
      <p className="nums mt-3 text-muted">{zip ? `Costs at home are worked out for ${zip}.` : "No ZIP is saved with it, so shipping and state fees are shown as ranges."}</p>
      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
        <Link href="/searches" className="link">See its cars</Link>
        <Link href="/settings#nationwide" className="link">Change it in Settings</Link>
      </p>
    </section>
  );
}

async function Results({ id }: { id: number }) {
  if (!Number.isInteger(id)) return <p>That search wasn&apos;t found. <Link href="/searches" className="link">Back to your searches</Link></p>;
  const s = await getSearch(id);
  if (!s.ok) return <p>That search wasn&apos;t found. <Link href="/searches" className="link">Back to your searches</Link></p>;
  if (isProfileSearch(s.value)) return <NationwideSearch active={s.value.active} zip={s.value.zip} />;
  // The board's own decisions, read beside this page's: only a car they clear is praised here (lib/searches/standing).
  const mine = listSearches().catch(() => null);
  const boardRead = mine.then((all) => boardOrNull(all?.ok ? all.value : null)).catch(() => null);
  const f = await listFound(id);
  if (!f.ok) return <p className="text-bad">Couldn&apos;t load what it found just now. Reload to try again.</p>;
  const everyModel = isProfileSearch(s.value);
  const vins = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
  const [info, seen, training, nhtsaYears, runs] = await Promise.all([
    everyModel ? vinInfo(vinsWorthAsking(f.value, s.value, []), Infinity, undefined, true) : vinInfo(vins),
    vinSightings(vins),
    // The nationwide search holds every model: reviewFound trains one price model for each, and no one model year record fits.
    everyModel ? Promise.resolve({ ok: false as const }) : listTraining(s.value.make, s.value.model),
    everyModel ? Promise.resolve({ name: s.value.model, years: {} as Record<number, YearNhtsa> }) : yearsNhtsa(s.value.make, s.value.model, s.value.hybrid === true, s.value.minYear, s.value.maxYear).catch(() => ({ name: s.value.model, years: {} as Record<number, YearNhtsa> })),
    listCollectorRuns(5),
  ]);
  // What the listings' own pages showed when the PC re-opened them (lib/searches/listed): a car taken down is no pick.
  const ledger = ledgerOf(runs.ok ? runs.value.map((x) => cleanLedger(x.report.listed)) : []);
  // The price model for this make and model, retrained on every listing seen so far.
  // Owners with web research on (RESEARCH_USER_IDS); everyone else is told their login's id to add.
  const user = await currentUser();
  const canResearch = !!(await researcher());
  // Cars a web search found branded (salvage auction, total loss...) never teach the price model what "typical" is:
  // rebuilt flips priced thousands under would drag it down and make the next flip look like a fair price.
  const known = canResearch ? await allResearch() : null;
  const branded = new Set((known ?? []).filter((r) => r.verdict !== "none").map((r) => r.vin));
  const { model, askModel } = training.ok
    ? trainPriceModels(training.value.filter((t) => (s.value.hybrid ? t.car.hybrid === true : t.car.hybrid !== true) && !(t.car.vin && branded.has(t.car.vin))))
    : { model: null, askModel: null };
  // A generation with few cars here is judged against its own generation in the market table.
  const genRows = await listGenRows(90);
  const gen = genRows.ok ? (c: Parameters<typeof generationPrice>[1]) => generationPrice(genRows.value, c) : undefined;
  const every = await mine;
  const buyer = every?.ok ? stampFor(every.value) : undefined;
  // As on the board: under the nationwide rules a redirect isn't a sale, and a listing taken down isn't vouched for by another's.
  const listed = buyer ? strictLedger(ledger) : ledger;
  const base = { ...(buyer ? { strict: true } : {}), vins: info, sightings: seen.ok ? seen.value : [], unread: !seen.ok, lastDealerRun: s.value.lastDealerRun, model, askModel, gen, breaks: breaksAskFor, listed, buyer };
  let reviewed = reviewFound(f.value, s.value, base);
  // Owners only (RESEARCH_USER_IDS): each car's web research, and a few new searches for the best candidates. A record
  // found online then counts in the review (a serious warning keeps the car out of every pick).
  // At the same time, the top dealer cars' own listing pages: their free Carfax/AutoCheck link, and what they say
  // about the title.
  const [research, pages] = await Promise.all([canResearch ? researchFor(reviewed) : Promise.resolve(null), dealerPages(reviewed)]);
  // What that research has taught: dealers whose researched cars had records, and the title-risk model (off until it
  // has enough examples and beats guessing).
  const labelled = research ? await allResearch() : null;
  const title = labelled ? { dealers: dealerRecord(labelled), model: trainTitleModel(labelled) } : undefined;
  // Each page's facts only for the car it's about, as on the board (lib/deal/page-facts): another car's page is set aside.
  const facts = new Map(reviewed.flatMap((r) => {
    const p = pages.get(r.url);
    const vin = r.vin ?? r.car.vin;
    return p && vin ? [[r.id, pageFacts(p, { vin, year: r.car.year, make: r.car.make, model: r.car.model, price: r.price, state: r.car.state ?? null })] as const] : [];
  }));
  const ok = [...facts].filter((x): x is [number, Extract<PageFacts, { ok: true }>] => x[1].ok);
  const urlOf = new Map(reviewed.map((r) => [r.id, r.url]));
  const pageWords = Object.fromEntries(ok.flatMap(([id, x]) => (x.title ? [[urlOf.get(id)!, x.title]] : [])));
  const pageFees = new Map(ok.flatMap(([id, x]) => (x.fee ? [[id, x.fee] as const] : [])));
  const pageTerms = new Map(ok.flatMap(([id, x]) => (x.terms ? [[id, x.terms] as const] : [])));
  if ((research && (Object.keys(research).length || title)) || Object.keys(pageWords).length || pageFees.size || pageTerms.size) reviewed = reviewFound(withPageFees(f.value, pageFees, pageTerms), s.value, { ...base, research: research ?? undefined, title, pages: pageWords });
  for (const r of reviewed) {
    const x = facts.get(r.id);
    if (x?.ok && x.report) r.dealerReport = x.report;
    else if (r.car.carfaxUrl) r.dealerReport = { url: r.car.carfaxUrl, label: "Carfax" };
  }
  await autoCheck(reviewed, info, s.value.make, nhtsaYears);
  const auctions = everyModel ? null : await auctionsFor(s.value);
  const years = everyModel ? [] : yearRows(Math.max(s.value.minYear, s.value.maxYear - 7), s.value.maxYear, reviewed, nhtsaYears.years);
  // Remounted when the search is changed (its last run cleared), so it searches again by itself.
  // The deep checks only add a link to a car: a read that fails never takes the results down.
  const deep = await deepAnswers().catch(() => new Map());
  const now = new Date();
  const deepLinks = Object.fromEntries(reviewed.flatMap((x) => { const o = deepOption(x, deep, now); return o ? [[x.id, o]] : []; }));
  const standing = standingsFor({ board: await boardRead, search: s.value, rows: reviewed });
  return <SearchResults key={`${s.value.id}:${s.value.lastDealerRun ?? "new"}`} search={s.value} reviewed={reviewed.map((x) => ({ ...x, merged: undefined }))} standing={standing} years={years} canResearch={canResearch && research != null} auctions={auctions} researchOffFor={user && !canResearch ? user.id : null} deepLinks={deepLinks} model={model ? { n: model.n, left: model.left, errorPct: model.errorPct, trims: model.trims, coef: model.coef, features: model.features } : null} />;
}
