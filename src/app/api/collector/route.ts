import { NextResponse } from "next/server";
import { zipPoint } from "@/lib/geo/distance";
import { cardAside, collectSource, COLLECT_MAX } from "@/lib/deal/collect";
import { breaksAskFor } from "@/lib/breaks/data";
import { carsOf, sentCards } from "@/lib/deal/cards";
import { carName } from "@/lib/deal/market";
import { rateLimit } from "@/lib/rate-limit";
import { keepPageReads, matches, MISS_TEXT, nearMiss, sourceOf, toRow, whyNot, type SavedSearch } from "@/lib/searches/match";
import { dealerCalls, dealerRun } from "@/lib/searches/dealer-run";
import { baitFloor, leadsOf, newGoodDeals, openOrder, reviewFound, sightingsOf, trackedDrops, type Reviewed } from "@/lib/searches/review";
import { collectorFound } from "@/lib/searches/read-all";
import { deepAlternatives, deepCopies } from "@/lib/searches/deep-alt";
import { trainPriceModels } from "@/lib/searches/price-model";
import { collectorHash, foundFrom, fromRow, type FoundRow } from "@/lib/searches/store";
import { cleanFits, cleanRun, type RunFit } from "@/lib/searches/collector-run";
import { reviewable, reviewLater } from "@/lib/searches/deep-ai";
import { deepCheck } from "@/lib/searches/deep-check";
import { cleanPageIn } from "@/lib/searches/page-in";
import { CALL_TEXT, fitReport, reportAnchor } from "@/lib/buyer-report/report";
import { cleanReport } from "@/lib/buyer-report/clean";
import { reportNote } from "@/lib/buyer-report/note";
import { deepState } from "@/lib/searches/deep-complete";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { almostReady, canOpen, deepTurns, promising, siteName } from "@/lib/searches/deep-plan";
import { cleanDeep, cleanDeepList, DEEP_SENT, deepSummary, headlineBody, withRules, type DeepResult } from "@/lib/searches/deep-result";
import { fastNotes, messagesFor, phoneNotes } from "@/lib/searches/phone";
import { fastPlan, isClListing } from "@/lib/searches/fast-lane";
import { pushItems, pushNotes, pushRun, rpcOf } from "@/lib/push/run";
import { DEFAULT_TZ, notedPrices, reportsDeep, sortDue, type DueRow } from "@/lib/push/policy";
import { flushDue } from "@/lib/push/send";
import { rulesFrom } from "@/lib/searches/collector-rules";
import type { BuyerRules } from "@/lib/rules/rules";
import { benchmark } from "@/lib/patient/benchmark";
import { addDay, fitDays, type Choice } from "@/lib/patient/history";
import { kindOf, pilotSays } from "@/lib/patient/policy";
import { decide, twinsByVin } from "@/lib/searches/eligibility";
import { backing, deepCandidates, listingKey, notBacked, runView, withdrawn, worthSummary } from "@/lib/searches/run-view";
import { vinInfo } from "@/lib/searches/vin-info";
import { classifyListingPage, cleanEvidence, cleanLedger, ledgerOf, listedKey, nextEntry } from "@/lib/searches/listed";
import { historyReads, recheckPlan } from "@/lib/searches/listed-plan";
import { cleanWork, reconcile, unaccounted, workCounts, type WorkInput } from "@/lib/searches/work";
import { cleanDigest, digestCheck } from "@/lib/searches/digest-check";
import { reviewForUrls } from "@/lib/searches/review-urls";
import { marketRow } from "@/lib/market/rows";
import { collectorClaim, dealerBlock, deepBudget, deepGate } from "@/lib/usage";
import { createSupabase } from "@/lib/supabase/server";
import { mi, usd } from "@/lib/format";
import { shareLink, shareText } from "@/lib/share/link";
import { DECISION_TEXT } from "@/lib/verdict/analyst";
import { printPhotos } from "@/lib/photos/read";
import { signedPrint } from "@/lib/photos/print";
import { readModel } from "@/lib/value/gbm/model";
import { trainRows, type MarketIn } from "@/lib/value/gbm/train-rows";

/**
 * The owner's PC collector (tools/auto_collect.py), which has no browser login: every request carries the private
 * collector key made in Settings, and is refused without it. It can only (1) read the key owner's active saved
 * searches, (2) get the Collect bookmark's code (so the PC reads pages exactly like the tested bookmark), and
 * (3) add cards it found to one of those searches, through the collector_add database function (the tables are
 * otherwise closed to it), and (4) run the once-a-day dealer search for searches that are due, so Auto search keeps
 * itself fresh without the owner opening a page (MarketCheck, inside the free quota: the check counts every login and
 * the demo visitors, and refuses when it can't read them). Cards are read and matched here, the same way the Collect
 * page reads them. Answers include the new good and great deals since `since`, for the PC's notice.
 */

/**
 * Deep checks a day without the paid price check (the listing's page, its photos, NHTSA, the free AI: nothing metered).
 * It was 2, and one a run, which left a queue nothing worked through. Plausible cars stop at the first number; the rest
 * up to the second is kept for potential Great deals and cars lacking only their check.
 */
const FREE_CHECKS_PER_DAY = 20;
const FREE_CHECKS_AT_MOST = 40;
/** VINs of promising cars NHTSA is asked about for the plan, at most (free, 50 a request, kept for weeks). */
const PLAN_VINS = 150;

/** Hours between a search's automatic dealer searches (the same as opening its page). */
const EVERY_HOURS = 20;

// A dealer search reads MarketCheck and up to 30 dealer pages (5 seconds each, in parallel).
export const maxDuration = 60;

// Vercel's own limit is 4.5 MB. A deep check's page carries up to 2 MB of photos (2.7 MB sent, tools/auto_collect.py).
const MAX_BODY = 4_400_000;
const KEY = /^vvc_[0-9a-f]{48}$/;

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return bad("Too large.", 413);
  let body: { key?: unknown; op?: unknown; search?: unknown; items?: unknown; since?: unknown; report?: unknown; fits?: unknown; done?: unknown; today?: unknown; today_paid?: unknown; full?: unknown; before?: unknown; page?: unknown; model?: unknown; listed?: unknown; checks?: unknown; max?: unknown; deep?: unknown; tried?: unknown; resume?: unknown; walled?: unknown; only?: unknown; work?: unknown; starting?: unknown; verify?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return bad("Not JSON.");
  }
  if (typeof body.key !== "string" || !KEY.test(body.key)) return bad("A collector key is required.", 401);
  const hash = collectorHash(body.key);
  if (!rateLimit(`collector:${hash.slice(0, 16)}`, 120, 60_000)) return bad("Too many requests.", 429);

  const db = await createSupabase();
  const { data, error } = await db.rpc("collector_searches", { p_key_hash: hash });
  if (error) return bad("The searches couldn't be read (has the migration been run?).", 503);
  const searches = ((data ?? []) as Parameters<typeof fromRow>[0][]).map(fromRow);
  const claim = collectorClaim(async (p, n) => !(await db.rpc("collector_add_usage", { p_key_hash: hash, p_provider: p, p_calls: n })).error);
  if (body.op === "searches") {
    // An unknown key reads as no searches (it can't tell a wrong key from an empty list): say so plainly.
    if (!searches.length) return NextResponse.json({ searches: [], note: "No active searches for this key (or the key was replaced)." });
    // Each search's believable-price floor: the collector starts its cheapest-first searches there, not at $1,000.
    return NextResponse.json({ searches: searches.map((s) => ({ ...s, floor: baitFloor(s) })) });
  }
  if (!searches.length) return bad("Unknown key, or no active searches.", 401);

  if (body.op === "script") return NextResponse.json({ script: collectSource(new URL(request.url).origin) });

  // The PC agent (agent/, Go) talks to Supabase directly for its heartbeat (agent_beat, 20261214_agent.sql), so the
  // free Vercel plan isn't spent on it: it learns where with this key. Both values are public (they're in every page).
  if (body.op === "agent_config") {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    return url && key ? NextResponse.json({ url, key }) : bad("Supabase isn't configured on this server.", 503);
  }

  // The collector's ledger of listing pages it re-opened (lib/searches/listed), sent with each request: a car whose
  // listing's own page showed it's gone is never a deal, an alert or a deep-check candidate.
  let ledger = ledgerOf([cleanLedger(body.listed, 600)]);

  // The last week's deep-check answers, which a recommendation needs (lib/searches/eligibility). A collector from before
  // 2026-12-25 sends them only with its run report: `deepKnown` is false when nobody said.
  let deepKnown = Array.isArray(body.deep);
  let answers: DeepResult[] = cleanDeepList(body.deep, DEEP_SENT);
  // They count with his saved rules applied, as on the page (lib/searches/collector-rules). Rules that couldn't be read:
  // no answer counts, so nothing is recommended, and a note that recommends waits.
  let rules: BuyerRules | null = null;
  const readRules = async () => {
    rules = rulesFrom(await db.rpc("collector_rules", { p_key_hash: hash }));
  };
  if (answers.length || body.op === "run" || body.op === "work") await readRules();
  const deepOf = () => deepLookup(rules ? answers.map((d) => withRules(d, rules)) : []);
  /** The deep checks were sent and his rules read: only then can a note be judged against them. */
  const canBack = () => deepKnown && (!answers.length || !!rules);

  /** A search's stored rows, to the end or said to be `cut` (lib/searches/read-all); null when they couldn't be read. */
  const foundOf = async (s: SavedSearch) => {
    const f = await collectorFound<FoundRow>(db, hash, s.id);
    return { rows: f.rows?.map(foundFrom) ?? null, cut: f.cut };
  };
  // What's new and priced well in a search since the collector's run started: `leads`, the cars it opens first, and
  // `deals`, the ones the board would name (lib/searches/eligibility). A new car has no deep check yet, so mid-run
  // that's nearly always none: the run's own review (op "run") says which are.
  const since = typeof body.since === "string" && !Number.isNaN(Date.parse(body.since)) ? body.since : new Date(Date.now() - 3_600_000).toISOString();
  const dealsFor = async (s: SavedSearch) => {
    const { rows, cut } = await foundOf(s);
    if (!rows) return { leads: [], deals: [] };
    const models = trainPriceModels(rows);
    // The search's own listings are the sightings here (the same VIN on two sites), so a car whose miles went down
    // between sites never makes a phone alert.
    const sightings = sightingsOf(rows);
    const first = reviewFound(rows, s, { vins: {}, sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed: ledger, unread: cut });
    const both = (r: typeof first) => ({ leads: leadsOf(r, since), deals: newGoodDeals(r, since, deepOf()) });
    // A deal needs NHTSA to confirm the VIN is the car in the ad: decode the new well-priced cars' VINs (free, cached,
    // within the page budget) and review again with them.
    const t = Date.parse(since);
    const toDecode = [...new Set(first.filter((r) => r.tier === "great" && r.vin && Date.parse(r.firstSeen) >= t).map((r) => r.vin!))].slice(0, 10);
    if (!toDecode.length) return both(first);
    const vins = await vinInfo(toDecode, 10);
    return both(reviewFound(rows, s, { vins, sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed: ledger, unread: cut }));
  };

  // Price drops since the run started on the cars the owner is working on (the tracker), for the PC's notice.
  const dropsFor = async (s: SavedSearch) => {
    const { rows } = await foundOf(s);
    if (!rows) return [];
    if (!rows.some((x) => x.track?.status)) return [];
    return trackedDrops(reviewFound(rows, s, { vins: {}, sightings: [], lastDealerRun: s.lastDealerRun, listed: ledger }), since);
  };

  if (body.op === "dealers") {
    const out: { search: number; name: string; ran: boolean; note: string; leads?: Awaited<ReturnType<typeof dealsFor>>["leads"]; deals: Awaited<ReturnType<typeof dealsFor>>["deals"]; drops?: Awaited<ReturnType<typeof dropsFor>>; checked?: number; kept?: { url: string; label: string }[] }[] = [];
    // One search per request when it names one (each takes 10-20 seconds).
    for (const s of typeof body.search === "number" ? searches.filter((x) => x.id === body.search) : searches) {
      const last = s.lastDealerRun ? Date.parse(s.lastDealerRun) : 0;
      if (Date.now() - last < EVERY_HOURS * 3_600_000) {
        out.push({ search: s.id, name: s.name, ran: false, note: "searched in the last 20 hours", deals: [] });
        continue;
      }
      // Deep checks first: a dealer search runs only with what their share of the month leaves (lib/usage `dealerBlock`).
      const blocked = await dealerBlock(dealerCalls(s), { strict: true });
      if (blocked) {
        out.push({ search: s.id, name: s.name, ran: false, note: blocked, deals: [] });
        continue;
      }
      // Read before the search is paid for: without it, the feed's copy would be saved over what the listings' own pages
      // said (lib/searches/match `keepPageReads`).
      const had = (await foundOf(s)).rows;
      if (!had) {
        out.push({ search: s.id, name: s.name, ran: false, note: "what's already saved couldn't be read, so nothing was searched or saved over it", deals: [] });
        continue;
      }
      const r = await dealerRun(s, claim);
      // A car the collector already opened keeps what its own page said (lib/searches/match `keepPageReads`).
      const rows = keepPageReads(r.rows, had);
      let added = 0;
      for (let i = 0; i < rows.length || i === 0; i += 200) {
        const a = await db.rpc("collector_add", { p_key_hash: hash, p_search: s.id, p_rows: rows.slice(i, i + 200), p_run: "dealer" });
        added += typeof a.data === "number" && a.data > 0 ? a.data : 0;
        if (rows.length === 0) break;
      }
      if (r.market) await db.rpc("collector_set_market", { p_key_hash: hash, p_search: s.id, p_market: r.market });
      // The cars that fit, for the run's report: shown on the run card and deep-checked like the collector's own finds
      // (the live run of 2026-12-11 left the dealer search's finds out of both).
      const kept = r.rows.filter((x) => !x.car.miss).slice(0, 40).map((x) => ({ url: x.url, label: `${carName(x.car)}, $${x.price.toLocaleString("en-US")}`.slice(0, 140) }));
      out.push({ search: s.id, name: s.name, ran: true, note: `${r.fit} of the cheapest ${r.checked} fit (${added} new). ${r.left ?? ""} ${r.notes.join(" ")}`.trim(), ...(await dealsFor(s)), drops: await dropsFor(s), checked: r.checked, kept });
    }
    return NextResponse.json({ searches: out });
  }

  // Every listing a run matched, checked like on the Auto search page (its VINs decoded by NHTSA, free and cached,
  // within `vinMs`), for lib/searches/run-view.
  const allRows = () => Promise.all(
    searches.map(async (s) => ({ s, ...(await foundOf(s)) })),
  );
  const reviewRun = async (fits: RunFit[], vinMs: number, strict = false) => {
    const all = await allRows();
    // A recheck before sending can't judge a car from a search it couldn't read: it fails, and the note waits.
    if (strict && all.some((x) => !x.rows)) throw new Error("couldn't read every search");
    // The same review the inbox uses to check a note again when it's opened (lib/push/recheck).
    return reviewForUrls(all, fits.map((x) => x.url), vinMs, ledger);
  };

  // Queued phone notes checked again when they're due (lib/searches/run-view `withdrawn`): a car that has since been
  // passed, found branded or in an accident, priced past the limits or gone is never sent as good news.
  const withdrawStale = async (due: DueRow[]) => {
    const urls = [...new Set(due.filter((d) => d.kind !== "shared" && d.url).map((d) => d.url!))].slice(0, 60);
    if (!urls.length) return { close: [], hold: [] };
    const reviewed = await reviewRun(urls.map((url) => ({ url, label: "", where: "", search: "" })), 5_000, true);
    const why = withdrawn(urls, reviewed, notedPrices(due.filter((d) => d.kind !== "shared")));
    // A note that recommends its car goes out only while the board still would (lib/searches/eligibility).
    // Without the deep answers or his rules nothing says it still would: the note waits (lib/push/policy `sortDue`).
    const deep = canBack() ? deepOf() : undefined;
    const no = backing(urls, reviewed, deep);
    const noReport = backing(urls, reviewed, deep, true);
    return sortDue(due, (url) => why.get(url), (url, title) => (reportsDeep(title) ? noReport : no).get(url), new Date());
  };

  // The PC's own waiting notes (its 12 PM ntfy digest), asked about right before it sends them: which are still backed,
  // in today's words (lib/searches/digest-check). Reads only: no quota, no AI, nothing saved. When a search can't be
  // read, nothing is confirmed.
  if (body.op === "digest") {
    const items = cleanDigest(body.items);
    if (!items) return bad("The waiting notes weren't understood.");
    const reviewed = items.length ? await reviewRun(items.map(({ url }) => ({ url, label: "", where: "", search: "" })), 8_000, true).catch(() => null) : [];
    return NextResponse.json({ digest: digestCheck(items, reviewed, canBack() ? deepOf() : null) });
  }

  // What the deep check and the work ledger both start from: every car his searches hold, reviewed (NHTSA asked about the
  // run's, the promising ones and the ones only its answer may be missing for), and the deep checks' order.
  const strings = (v: unknown, n: number) => new Set((Array.isArray(v) ? v.slice(0, n) : []).filter((x): x is string => typeof x === "string"));
  const count = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : null);
  const planNow = async (fits: RunFit[], vinMs: number) => {
    const today = count(body.today, 200) ?? 0;
    // Deep checks today that ran the paid price check (a collector from before deep check v2 sends only `today`).
    const paidToday = Math.min(count(body.today_paid, 200) ?? today, today);
    const budget = await deepBudget(paidToday);
    // Past the day's priced checks a car still gets the free one (the page, the photos, NHTSA, the history report the
    // dealer links, the cars already found): no MarketCheck or Auto.dev call.
    const gate = deepGate(budget, today, paidToday, FREE_CHECKS_AT_MOST);
    const done = new Map(
      (Array.isArray(body.done) ? body.done.slice(0, 500) : []).flatMap((x) => {
        const d = x as { key?: unknown; price?: unknown };
        return typeof d?.key === "string" && typeof d.price === "number" && Number.isFinite(d.price) ? [[d.key.slice(0, 300), d.price] as const] : [];
      }),
    );
    const all = await allRows();
    const first = await reviewForUrls(all, [], 0, ledger);
    const twins = twinsByVin([{ reviewed: first }]);
    const now = new Date();
    const graded = first.map((r) => ({ r, grade: promising(r, decide(r, { now, twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()) })) }));
    const ask = [...graded.filter((x) => x.grade === "great").map((x) => x.r), ...almostReady(first), ...graded.filter((x) => x.grade === "plausible").map((x) => x.r)];
    const maybe = [...new Set(ask.map((r) => r.url))].slice(0, PLAN_VINS);
    const reviewed = await reviewForUrls(all, [...fits.map((f) => f.url), ...maybe], vinMs, ledger, 60 + maybe.length);
    const view = runView(fits, reviewed, undefined, deepOf());
    const tried = strings(body.tried, 500);
    const walled = strings(body.walled, 40);
    // Answers whose free AI review, or whose report's place on the page, the PC can finish: not paid for again.
    const resumable = strings(body.resume, 200);
    const before = strings(body.before, 2_000);
    const turns = deepTurns({ board: reviewed, run: deepCandidates(view).map((c) => c.r!), done, answers, tried, resumable, paid: gate.run === "paid", ledger, walled, before, home: zipPoint(searches.find((s) => s.zip)?.zip ?? "") });
    return { today, paidToday, budget, gate, reviewed, view, turns, tried, walled, unread: all.filter((x) => !x.rows).length, cut: new Set(all.filter((x) => x.cut).map((x) => x.s.id)) };
  };

  // The deep check (Auto search plan, step 4): one offer per request (each request must finish inside the server's
  // limit), chosen here, never by the collector (lib/searches/deep-plan `deepTurns`): the cars lacking only the check,
  // every potential Great deal, the run's own finds, then the board's other plausible cars. Not one deep-checked in the
  // last week at this price or lower (`done`, from the collector's own list), but for a part that couldn't run. The paid
  // price check only inside the day's even share of the free quota (`deepBudget`; deep checks come before the dealer
  // searches), and it asks the strict guard again. `note` tells the run log how many may run today and why; `more`,
  // whether another may run now.
  if (body.op === "deep") {
    const started = Date.now();
    const fits = cleanFits(body.fits);
    const plan = await planNow(fits, 10_000);
    const { budget, gate, reviewed, view } = plan;
    if (gate.run === "none") return NextResponse.json({ result: null, left: 0, more: false, stop: budget.why, note: budget.note });
    const freeUsed = plan.today - plan.paidToday;
    // Sites the PC has opened enough pages of in this run: their cars wait for the next one (but not the page it sends now).
    const full = strings(body.full, 100);
    const turns = plan.turns.filter((t) => (!full.has(siteName(t.r.url)) || (!!body.page && listingKey(t.r.url) === listingKey(String((body.page as { url?: unknown }).url ?? "")))) && (body.only === "great" ? t.why === "ready" || t.why === "great" : true) && (!t.extra || freeUsed < FREE_CHECKS_PER_DAY));
    // Deep check v2: the PC reads the listing's whole page first (its words, report links and photos), then asks again.
    const page = cleanPageIn(body.page);
    // The car whose page came back, while it's still to be checked: what the page said, or NHTSA's answers in between, can
    // reorder the plan or rule the car out.
    const at = page ? turns.findIndex((t) => listingKey(t.r.url) === listingKey(page.url)) : -1;
    const turn = turns[Math.max(0, at)];
    const more = turns.length > 1;
    if (!turn) return NextResponse.json({ result: null, left: budget.left, more: false, note: budget.note, stop: plan.turns.length ? `Today's ${FREE_CHECKS_PER_DAY} free checks of plausible cars have run; the next go tomorrow.` : "No offer is waiting for its deep check." });
    const next = turn.r;
    if (!page || at < 0) return NextResponse.json({ gather: { url: next.url, key: listingKey(next.url), search: next.searchId }, left: budget.left, more, note: budget.note });
    const free = turn.free || gate.run === "free";
    const noPrice = gate.noPrice ?? (turn.free ? "A free check, without the paid price check: that runs once everything else about the car is known." : undefined);
    const s = searches.find((x) => x.id === next.searchId) ?? searches[0];
    // The other good cars this run found for the same search, best first: the side-by-side in the report (never this
    // car again under another address or VIN copy: lib/searches/deep-alt).
    const alternatives = deepAlternatives(view, next);
    // The same VIN listed elsewhere: shown in the report with its own price, miles and seller (never hidden, never merged).
    const copies = deepCopies(view, next, reviewed);
    const zip = s.zip ?? searches.find((x) => x.zip)?.zip ?? null;
    const { result, report, retry } = await deepCheck(next, {
      search: s, zip, claim, untilMs: started + 54_000, page, alternatives, copies, noPrice, rev: turn.rev,
    });
    const origin = new URL(request.url).origin;
    const url = `${origin}/reports#${reportAnchor(report.key)}`;
    answers = [{ ...result, report: { call: report.call, url } }, ...answers];
    if (!rules) await readRules();
    // Checked again when it's due, like every car note (a Pass, a record, a price rise since: withdrawn).
    const saved = await pushItems(db, hash, (tz) => [reportNote(report, url, new Date(), tz)], withdrawStale);
    // Kept in his inbox, where the Deep checks page reads it; else the next run report brings it (collector-run).
    const kept = (saved?.added ?? 0) > 0;
    return NextResponse.json({
      result: { ...result, report: { call: report.call, url, ...(kept ? { saved: true } : {}) } },
      report: { call: report.call, callText: CALL_TEXT[report.call], url, saved: !!saved, full: fitReport(report) },
      left: free ? 0 : budget.left - 1, more, note: budget.note, ...(free ? { free: true } : {}),
      // The free AI was busy: the PC keeps the facts and asks for its review alone next time (op "deep_ai").
      ...(retry ? { retry } : {}),
    });
  }

  // The work ledger (lib/searches/work): every promising offer stored now, with what it waits for or how it ended. The PC
  // keeps it and sends it back; `verify` only checks what the PC has on disk against what's stored, and makes nothing.
  if (body.op === "work") {
    const kept = cleanWork(body.work);
    const plan = await planNow([], 12_000);
    // Part of his listings couldn't be read: saying what's accounted for would be a guess.
    if (plan.unread) return bad("Some of your saved listings couldn't be read, so the work list wasn't updated.", 503);
    if (!rules) return bad("Your saved rules couldn't be read, so the work list wasn't updated.", 503);
    const items = searches.map((s) => ({ search: { id: s.id, name: s.name }, reviewed: plan.reviewed.filter((r) => r.searchId === s.id) }));
    const now = new Date();
    const reads = [...recheckPlan(items, ledger, 12, now), ...historyReads(items, Infinity).filter((x) => canOpen(x.url, now, ledger, plan.walled) && !(now.getTime() - Date.parse(ledger.get(listedKey(x.url))?.at ?? "") < 86_400_000))];
    const input: WorkInput = {
      board: plan.reviewed, deepOf: deepOf(), answers, turns: plan.turns, reads, cut: plan.cut, ledger, walled: plan.walled, paid: plan.gate.run === "paid", noPaid: plan.budget.why, tried: plan.tried, items: kept, starting: body.starting === true, now,
    };
    const cars = plan.reviewed.length;
    // Searches with more saved listings than could be read: what's in the part not read can't be vouched for.
    const partial = plan.cut.size;
    if (body.verify === true) {
      const lost = unaccounted(input);
      return NextResponse.json({ unaccounted: lost.slice(0, 50), counts: workCounts(kept, cars, lost.length, now), partial });
    }
    const made = reconcile(input);
    return NextResponse.json({
      work: made.items, missing: made.missing.slice(0, 50), counts: workCounts(made.items, cars, made.missing.length, now),
      great: plan.turns.filter((t) => t.why === "ready" || t.why === "great").length, queued: plan.turns.length, note: plan.budget.note, partial,
    });
  }

  // The AI review a deep check still lacks, from the facts the PC kept: nothing is looked up again, so no paid call and
  // no new price check; no note is sent. The answer keeps the day it was made. What the PC sends is cleaned as in a run
  // report, and no more is trusted than there (the private collector key).
  if (body.op === "deep_ai") {
    const b = body as { result?: unknown; report?: unknown; facts?: unknown };
    const [result, report] = [cleanDeep(b.result), cleanReport(b.report)];
    if (!result || !report) return bad("The deep check wasn't understood.");
    // One that can never get its review (too old, against the car, its facts another day's): the PC stops asking, so it
    // doesn't hold up the checks behind it.
    if (!reviewable({ result, report, facts: b.facts })) return NextResponse.json({ result: null, drop: true });
    const made = await reviewLater({ result, report, facts: b.facts }, 45_000);
    return NextResponse.json(made ? { result: made.result, report: fitReport(made.report) } : { result: null });
  }

  // The run's report (pages searched, listings that fit, the deep checks), shown on the Auto search page.
  if (body.op === "run") {
    const run = cleanRun(body.report);
    if (!run) return bad("The run report wasn't understood.");
    const { error: e } = await db.rpc("collector_add_run", { p_key_hash: hash, p_report: run });
    if (e) return bad("The run report couldn't be saved (has supabase/migrations/20261209_collector_runs.sql been run?).", 503);
    // The run's own ledger (its report carries the collector's whole one) with the request's.
    ledger = ledgerOf([run.listed ?? [], [...ledger.values()]]);
    // The phone note: the deep checks' answers first, then the new cars worth a look (every listing the run matched,
    // checked like on the Auto search page; no one is waiting, so up to 20 seconds for NHTSA), sorted by run-view.
    // With them, the cars deep-checked this week: one of an earlier run can become a pick in this one.
    const reviewed = await reviewRun([...run.fits, ...(run.deep ?? []).map((d) => ({ url: d.url, label: "", where: "", search: "" }))], 20_000);
    answers = run.deep ?? [];
    deepKnown = true;
    const view = runView(run.fits, reviewed, undefined, deepOf());
    // A deep check's answer on a car since taken down is no news either.
    const goneKeys = new Set([
      ...reviewed.filter((r) => r.gone).flatMap((r) => [r.url, ...r.alsoOn.map((a) => a.url)].map(listingKey)),
      ...[...ledger.values()].filter((x) => x.state === "gone").map((x) => x.key),
    ]);
    const runDeep = (run.deep ?? []).filter((d) => !goneKeys.has(listingKey(d.url)));
    const checked = new Set(runDeep.map((d) => d.key));
    // What the board wouldn't recommend now (lib/searches/eligibility): said nowhere as a good deal either.
    const held = notBacked(run.fits.map((f) => f.url), reviewed, deepOf());
    const worth = worthSummary({ ...view, worth: view.worth.filter((c) => !checked.has(listingKey(c.r!.url))) }, since);
    // Answers from earlier runs ride along so the page keeps them; only the ones made during this run are news.
    const deep = deepSummary(runDeep.filter((d) => Date.parse(d.at) >= Date.parse(since)));
    // The cars the whole run's review left out, the deep check said to skip, or the board wouldn't recommend: the
    // collector's own "good deal" notices were worked out mid-run on part of the data and drop these (the live run of
    // 2026-12-11 announced a $7,500 Camry the final review called too cheap to trust; the end-to-end run of Dec 24 one
    // "good deal" after another with no accident history read).
    const notDeals = [...new Set([...view.left.flatMap((g) => g.cars.map((c) => c.fit.url)), ...(run.deep ?? []).filter((d) => d.decision === "skip").map((d) => d.url), ...held.keys()])].slice(0, 1_000);
    // The phone notifications (lib/searches/phone): Strong candidates, verified Great deals and Good deals under 100k miles with a clean title on record (`sendNow`) right away, the rest for
    // the 12 PM digest. `summary` stays for a collector from before 2026-12-12.
    // A car that became a pick without being new in this run (its history came, a dealer's own ad of it turned up) is news
    // too, once: the PC's work ledger says which were already told. One checked in this run has its report's own note, when
    // his inbox took it (what the PC sends says so; the run report marks every report it carries).
    const kept = cleanWork(body.work);
    const slot = (searchId: number, url: string) => `${searchId}|${listingKey(url)}`;
    const told = new Set(kept.filter((x) => x.told && x.state !== "superseded").map((x) => `${x.search}|${x.key}`));
    const twins = twinsByVin([{ reviewed }]);
    const deepNow = deepOf();
    const inbox = new Set(cleanDeepList((body.report as { deep?: unknown }).deep, DEEP_SENT).filter((d) => d.report?.saved && Date.parse(d.at) >= Date.parse(since)).map((d) => `${d.key} ${d.at}`));
    const noted = (r: Reviewed) => { const d = deepNow(r); return !!d && inbox.has(`${d.key} ${d.at}`); };
    const best = reviewed.filter((r) => decide(r, { twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()), deep: deepNow(r) }).outcome === "best");
    const picks = kept.length ? best : [];
    // What he could really have bought today (lib/patient/history), for "how often does one this good come up". The PC
    // keeps it. The pilot's own opinion is written down here and said nowhere.
    const nowIso = new Date().toISOString();
    const offers = best.flatMap((r): Choice[] => {
      const key = (r.vin ?? r.car.vin ?? listingKey(r.url)).toUpperCase();
      return r.typical ? [{ k: key, c: kindOf(r), p: Math.round(r.cost), t: Math.round(r.typical), a: nowIso, f: r.firstSeen, ...(pilotSays(benchmark(r, reviewed)) ? { q: true as const } : {}) }] : [];
    });
    const searchedPages = run.kind === "work" ? [] : run.pages;
    const lost = kept.filter((x) => x.grade === "great" && !x.ended && x.state === "done" && x.outcome === "unavailable" && x.changed.slice(0, 10) === nowIso.slice(0, 10)).length;
    const choices = fitDays(addDay(run.choices ?? [], new Date(), { pages: searchedPages.length, refused: searchedPages.filter((p) => p.error).length, offers, missed: lost }));
    const late = picks.filter((r) => !told.has(slot(r.searchId, r.url)) && !(Date.parse(r.firstSeen) >= Date.parse(since) && view.worth.some((c) => c.r!.url === r.url)) && !noted(r))
      .filter((r, k, all) => all.findIndex((x) => listingKey(x.url) === listingKey(r.url)) === k);
    const phone = phoneNotes(runDeep, view, since, rules, late);
    // To the installed VinVerdict app on his phone (Web Push), when he has turned it on: the notes go in his inbox, due
    // now or at 7 AM / 12 PM (lib/push/policy), and what's due is sent. Then the collector sends no ntfy note.
    const pushed = await pushRun(db, hash, phone, { ...view, worth: [...view.worth, ...late.map((r) => ({ fit: { url: r.url, label: "", where: "", search: "" }, r }))] }, withdrawStale);
    // Told: only what a note really names. A pick left out of this run's notes (too many at once) is news in the next.
    const named = new Set([...phone.urgent, ...phone.digest].map((n) => listingKey(n.url)));
    const now = new Set(picks.filter((r) => named.has(listingKey(r.url)) || noted(r)).map((r) => slot(r.searchId, r.url)));
    const work = kept.map((x) => (now.has(`${x.search}|${x.key}`) && x.state !== "superseded" ? { ...x, told: true } : x));
    return NextResponse.json({ ...(kept.length ? { work } : {}), choices, saved: true, summary: [deep, worth].filter(Boolean).join(". ") || null, phone, notDeals, deals: newGoodDeals(reviewed, since, deepOf()).slice(0, 20), pushed, reports: (run.reports ?? []).map((r) => ({ key: r.key, at: r.at, by: r.by })) });
  }

  // Still listed? (lib/searches/listed-plan): which listings the PC re-opens this run, the current Best so far cars',
  // never-checked and oldest-confirmed first (at most 12). Reviewed without the ledger, so a car already taken off still
  // gets its other listings checked. NHTSA's free decode within 8 seconds.
  if (body.op === "listed_plan") {
    const max = typeof body.max === "number" && Number.isInteger(body.max) ? Math.min(12, Math.max(0, body.max)) : 6;
    const items = await Promise.all(
      searches.map(async (s) => {
        const rows = (await foundOf(s)).rows ?? [];
        const models = trainPriceModels(rows);
        const sightings = sightingsOf(rows);
        const vins = await vinInfo(rows.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v), 200, 8_000);
        return { search: { id: s.id, name: s.name }, reviewed: reviewFound(rows, s, { vins, sightings, lastDealerRun: s.lastDealerRun, ...models }) };
      }),
    );
    return NextResponse.json({ items: recheckPlan(items, ledger, max) });
  }

  // What each re-opened page showed (lib/searches/listed `classifyListingPage`: gone only on positive evidence; a failed
  // read is "couldn't check"), as the collector's next ledger entries. Nothing is saved here: the collector keeps them
  // and every run report carries them.
  if (body.op === "listed") {
    const now = new Date().toISOString();
    const entries = (Array.isArray(body.checks) ? body.checks.slice(0, 12) : []).flatMap((x) => {
      const e = cleanEvidence(x);
      if (!e) return [];
      return [nextEntry(ledger.get(listedKey(e.url)), e.url, classifyListingPage(e), now)];
    });
    return NextResponse.json({ entries });
  }

  // The 7 AM and 12 PM deliveries (night notes, the digest): the PC asks at those times (`--flush`).
  if (body.op === "flush") {
    return NextResponse.json(await flushDue(rpcOf(db), hash, undefined, withdrawStale));
  }

  // Every Camry Hybrid and Accord Hybrid read, at any price, kept as comparison data (supabase 20261209b). A failure
  // here never stops the search's own results.
  const toMarket = async (cars: ReturnType<typeof carsOf>) => {
    const rows = cars.map((c) => marketRow(c, sourceOf(c.url!))).filter((r): r is NonNullable<typeof r> => r !== null).slice(0, 300);
    if (!rows.length) return 0;
    try {
      const r = await db.rpc("collector_add_market", { p_key_hash: hash, p_rows: rows });
      if (r.error) console.error("market rows", r.error.code ?? "", (r.error.message ?? "").slice(0, 160));
      return r.error || typeof r.data !== "number" || r.data < 0 ? null : r.data;
    } catch (e) {
      console.error("market rows", String(e).slice(0, 160));
      return null;
    }
  };

  // The market sampler: pages read without a price cap, for the market table only (never a candidate).
  // The photo memory (lib/photos, 20261216_photos.sql): each card's thumbnail, printed and kept for its listing (40
  // a call, 25 seconds at most; photos only from the listing sites' image hosts). The collector sends each listing once.
  if (body.op === "photos") {
    const list = (Array.isArray(body.items) ? body.items : []).slice(0, 40).flatMap((x) => {
      const it = (x ?? {}) as { u?: unknown; t?: unknown; i?: unknown };
      if (typeof it.i !== "string") return [];
      const car = carsOf([{ u: it.u, t: it.t }])[0];
      return car?.url ? [{ car, photo: it.i }] : [];
    }).filter((x, k, all) => all.findIndex((y) => y.photo === x.photo) === k);
    const { printed, skipped, failed } = await printPhotos(list.map((x) => x.photo), { max: 40, untilMs: Date.now() + 25_000 });
    const rows = printed.map((x) => {
      const c = list[x.i].car;
      return {
        listing: c.url!.slice(0, 600), host: new URL(c.url!).hostname, photo: 0, ...signedPrint(x.print), price: c.price,
        place: c.city ? [c.city, c.state].filter(Boolean).join(", ") : null, car: c.year && c.make && c.model ? carName(c) : null,
      };
    });
    if (!rows.length) return NextResponse.json({ kept: 0, skipped, failed });
    const r = await db.rpc("collector_add_photos", { p_key_hash: hash, p_rows: rows });
    if (r.error) return bad("The photo memory isn't set up (run supabase/migrations/20261216_photos.sql once).", 503);
    return NextResponse.json({ kept: r.data, skipped, failed });
  }

  // The price model (plan step 5, tools/train_price.py, 20261217_price_model.sql): the training rows (the owner's
  // market table, cleaned and encoded here with the site's own features), the current model, and a new one to keep
  // (checked strictly first: a model the site can't read is refused).
  if (body.op === "train_rows") {
    const all: MarketIn[] = [];
    for (let after = 0, page = 0; page < 60; page++) {
      const r = await db.rpc("collector_market_rows", { p_key_hash: hash, p_after: after });
      if (r.error || r.data == null) return bad("The price model isn't set up (run supabase/migrations/20261217_price_model.sql once).", 503);
      const rows = r.data as MarketIn[];
      all.push(...rows);
      if (rows.length < 1_000) break;
      after = rows[rows.length - 1].id;
    }
    return NextResponse.json(trainRows(all));
  }
  if (body.op === "model") {
    const r = await db.rpc("collector_model", { p_key_hash: hash });
    if (r.error) return bad("The price model isn't set up (run supabase/migrations/20261217_price_model.sql once).", 503);
    return NextResponse.json({ model: readModel(r.data) });
  }
  if (body.op === "model_put") {
    const model = readModel(body.model);
    if (!model) return bad("That model isn't one the site can read (features, trees or numbers).");
    const r = await db.rpc("collector_put_model", { p_key_hash: hash, p_model: model });
    if (r.error || typeof r.data !== "number" || r.data < 0) return bad("The price model isn't set up (run supabase/migrations/20261217_price_model.sql once).", 503);
    return NextResponse.json({ kept: r.data });
  }

  if (body.op === "market") {
    const cars = carsOf(body.items);
    const added = await toMarket(cars);
    if (added == null) return bad("The market listings couldn't be saved (has supabase/migrations/20261209b_market_listings.sql been run?).", 503);
    return NextResponse.json({ read: Array.isArray(body.items) ? body.items.length : 0, kept: cars.filter((c) => marketRow(c, "x")).length, added });
  }

  // A page's cards for one search, saved: those that fit, near misses, and an opened listing that turned out not to fit
  // (it corrects the card read earlier, which looked like a fit, and the review leaves it out: Dec 11).
  const saveCards = async (s: SavedSearch, raw: unknown, run: "collector" | "fast") => {
    const items = Array.isArray(raw) ? raw.slice(0, COLLECT_MAX + 20) : [];
    const read = carsOf(items);
    await toMarket(read);
    // A card for a listing already opened keeps what its page said (its powertrain, a branded title, its miles): the
    // collector never opens a listing twice, so the next run's card mustn't undo the page (lib/searches/match).
    // What's stored couldn't be read: nothing is saved over it (a card would erase the accident a page reported).
    const stored = (await foundOf(s)).rows;
    if (!stored) return null;
    const cars = keepPageReads(read.map((c) => ({ url: c.url ?? "", car: c, vin: c.vin })), stored).map((r) => r.car);
    const corrected = new Set<string>();
    // An opened listing whose own page shows it doesn't fit (or is only just outside), with why: the collector drops it
    // from the run's good deals (Dec 15: a feed's 2022 Camry Hybrid was a "Good deal"; its dealer's page said 131,782 miles).
    const left: { url: string; why: string }[] = sentCards(items).flatMap((x) => {
      const why = cardAside(x);
      return why ? [{ url: x.u, why }] : [];
    });
    const rows = cars
      .flatMap((c) => {
        if (matches(c, s as SavedSearch)) return [c];
        const miss = nearMiss(c, s as SavedSearch);
        const why = whyNot(c, s as SavedSearch);
        if (c.adText && c.url && why) left.push({ url: c.url, why: `${MISS_TEXT[why]}${c.miles != null ? ` (its page: ${mi(c.miles)})` : ""}` });
        if (miss) return [{ ...c, miss }];
        if (c.adText && c.url) corrected.add(c.url);
        return c.adText ? [c] : [];
      })
      .map((c) => toRow(c, sourceOf(c.url!)))
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .slice(0, 200);
    const added = await db.rpc("collector_add", { p_key_hash: hash, p_search: s.id, p_rows: rows, p_run: run });
    if (added.error || (added.data as number) < 0) return null;
    return { read: items.length, rows, fits: rows.filter((r) => !corrected.has(r.url)), added: added.data as number, left: left.slice(0, 20) };
  };

  // A listing he shared from his iPhone (plan step 2c), read by his PC (the link opened in its browser, or the
  // screenshot's text the phone read): VinVerdict's whole check, the same as the run's deep check, answered on his
  // phone at once and kept in Alerts with the full answer. The paid price check runs inside the day's deep-check share
  // of the month's free quota (deepBudget, refused when the meter can't be read); else the free checks only.
  if (body.op === "shared") {
    const started = Date.now();
    const b = body as { url?: unknown; t?: unknown; g?: unknown };
    const link = typeof b.url === "string" ? shareLink(b.url) : null;
    const text = shareText(b.t);
    if (!text) return bad("Nothing to check.");
    const origin = new URL(request.url).origin;
    const where = link?.url ?? `${origin}/alerts`;
    const c = carsOf([{ u: where, t: text, p: 1, g: b.g }])[0];
    const now = new Date();
    const note = (title: string, lines: string[], detail: Record<string, unknown> | null) => ({
      kind: "shared" as const, title: title.slice(0, 120), lines: lines.filter(Boolean).slice(0, 6).map((l) => l.slice(0, 160)), url: link?.url ?? null, message: null,
      car_key: `shared:${link ? listingKey(link.url) : "screenshot"}:${started}`, due_at: now.toISOString(), detail,
    });
    // The link names one car's VIN and the page that opened is another's.
    const aside = cardAside({ u: where, t: text });
    if (aside) {
      const pushed = await pushItems(db, hash, [note("Couldn't check that listing", [`Not checked: ${aside}. The car you shared may have sold.`], null)]);
      return NextResponse.json({ ok: false, say: `Not checked: ${aside}.`, pushed });
    }
    if (!c || !c.year || !c.make || !c.model || !(c.price > 0)) {
      const what = !c || !c.year || !c.make || !c.model ? "its year, make and model" : "its price";
      const pushed = await pushItems(db, hash, [note("Couldn't check that listing", [`VinVerdict couldn't find ${what} in it.`, link ? "Open it, then share a screenshot of the listing instead." : "Share a screenshot that shows the listing's title and price."], null)]);
      return NextResponse.json({ ok: false, say: `Couldn't find ${what} in that listing.`, pushed });
    }
    const name = (x: string | null | undefined) => (x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const s = searches.find((x) => name(x.make) === name(c.make) && name(c.model).startsWith(name(x.model)));
    const zip = s?.zip ?? searches.find((x) => x.zip)?.zip ?? null;
    const budget = await deepBudget(0);
    const noPrice = budget.left < 1 ? `The price check wasn't run: ${budget.why ?? "this month's free price checks are used."} Open it in VinVerdict to run it yourself.` : undefined;
    const { result: made, report } = await deepCheck({ url: where, price: c.price, vin: c.vin ?? null, car: c }, { search: { maxPrice: s?.maxPrice ?? null }, zip, claim, untilMs: started + 46_000, noPrice });
    if (!rules) await readRules();
    // The board's bar for good words holds here too: a shared ad often shows no VIN and no history (release check, 2026-12-27).
    const judged = withRules(made, rules);
    const sure = report.call === "buy" && deepState({ ...judged, report: { call: report.call, saved: true } }, c.price, now, c.miles).state === "complete";
    const d = judged.decision === "strong" && !sure ? { ...judged, decision: "closer-look" as const, headline: "Nothing bad found so far, but its checks aren't finished." } : judged;
    const m = d.money;
    const title = `${DECISION_TEXT[d.decision]}: ${d.name}`;
    const lines = [
      [usd(d.price), d.miles != null ? `${mi(d.miles)}` : "", [c.city, c.state].filter(Boolean).join(", ")].filter(Boolean).join(" · "),
      m ? `Fair ${usd(m.low)} to ${usd(m.high)}${m.open != null ? `; open at ${usd(m.open)}` : ""}${m.walkAway != null ? `, walk away above ${usd(m.walkAway)}` : ""}` : "",
      headlineBody(d) || d.reasons[0] || "",
    ];
    // The shared answer keeps the old deep answer (Alerts shows it) and the buyer's report rides along on the Deep checks page.
    const pushed = await pushItems(db, hash, [note(title, lines, d as unknown as Record<string, unknown>), { ...reportNote(report, `${origin}/reports#${reportAnchor(report.key)}`, now, DEFAULT_TZ), url: `${origin}/reports#${reportAnchor(report.key)}`, due_at: now.toISOString(), car_key: `report:shared:${report.key}:${started}`.slice(0, 300) }]);
    const where2 = pushed?.sent ? "On your phone now." : pushed ? "In Alerts (phone notifications aren't on)." : "It couldn't be saved to Alerts (has supabase/migrations/20261215_share.sql been run?).";
    return NextResponse.json({ ok: true, say: `${title}, ${usd(d.price)}. ${where2}`, decision: d.decision, priced: d.priced, pushed });
  }

  if (body.op === "add") {
    const s = searches.find((x) => x.id === body.search);
    if (!s) return bad("That search isn't one of this key's active searches.", 404);
    const saved = await saveCards(s, body.items, "collector");
    if (!saved) return bad("Couldn't save the listings.", 503);
    // Which cards the collector opens for their miles, VIN and words: those that fit, not bait, cheapest against the
    // most he'll pay first, with a score so it can rank the whole run's cards together. And the new good deals.
    const opens = openOrder(saved.fits, s);
    return NextResponse.json({ read: saved.read, matched: saved.fits.length, added: saved.added, kept: saved.fits.map((r) => r.url), left: saved.left, open: opens.map((o) => o.u), opens, ...(saved.added > 0 ? await dealsFor(s) : { leads: [], deals: [] }), drops: saved.rows.length > 0 ? await dropsFor(s) : [] });
  }

  // The Craigslist fast lane (lib/searches/fast-lane): which pages the PC agent reads, every few minutes.
  if (body.op === "fast_plan") return NextResponse.json(fastPlan(searches));

  // Listings the fast lane just found (opened, minutes after they were posted): saved like a run's, reviewed with the
  // whole search, and a verified Great deal goes to the phone now as "Just listed" (lib/searches/phone fastNotes).
  if (body.op === "fresh") {
    const s = searches.find((x) => x.id === body.search);
    if (!s) return bad("That search isn't one of this key's active searches.", 404);
    const items = (Array.isArray(body.items) ? body.items : []).filter((x) => isClListing(String((x as { u?: unknown })?.u ?? ""))).slice(0, 20);
    const saved = await saveCards(s, items, "fast");
    if (!saved) return bad("Couldn't save the listings.", 503);
    const posted: Record<string, number> = {};
    for (const x of items as { u?: unknown; at?: unknown }[]) {
      if (typeof x.u === "string" && typeof x.at === "number" && Number.isSafeInteger(x.at) && Math.abs(x.at * 1000 - Date.now()) < 30 * 86_400_000) {
        try {
          posted[new URL(x.u).toString()] = x.at;
        } catch {
          // carsOf dropped it too
        }
      }
    }
    const urls = new Set(saved.fits.map((r) => r.url));
    if (!urls.size) return NextResponse.json({ read: saved.read, matched: 0, added: saved.added, now: 0, later: 0, pushed: null });
    const { rows: all, cut } = await foundOf(s);
    const rows = all ?? [];
    const models = trainPriceModels(rows);
    const sightings = sightingsOf(rows);
    const first = reviewFound(rows, s, { vins: {}, sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed: ledger, unread: cut });
    // "Just listed" needs NHTSA to confirm the VIN is the car in the ad, as any phone alert does (free, cached).
    const toDecode = [...new Set(first.filter((r) => urls.has(r.url) && r.tier === "great" && r.vin).map((r) => r.vin!))].slice(0, 10);
    const reviewed = toDecode.length ? reviewFound(rows, s, { vins: await vinInfo(toDecode, 10), sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed: ledger, unread: cut }) : first;
    // What it would send (said even when the phone isn't set up yet), then the notes in his own time zone.
    const plain = fastNotes(reviewed, urls, posted, DEFAULT_TZ, deepOf());
    const pushed = await pushNotes(db, hash, (tz) => {
      const notes = fastNotes(reviewed, urls, posted, tz, deepOf());
      return { notes, messages: messagesFor([...notes.urgent.map((n) => n.url), ...notes.digest.map((d) => d.url)], reviewed), kind: "fresh" };
    }, withdrawStale);
    // Something here is worth the full check: the PC agent starts the collector's work run, rather than wait for the next search.
    const twins = twinsByVin([{ reviewed }]);
    const wake = reviewed.filter((r) => urls.has(r.url) && promising(r, decide(r, { twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()) }))).length;
    return NextResponse.json({ read: saved.read, matched: urls.size, added: saved.added, now: plain.urgent.length, later: plain.digest.length, wake, pushed });
  }
  return bad("Unknown request.");
}
