/**
 * Test-only: one hand-labelled car (parity-cases.ts) taken through both ways into VinVerdict with the real code, and what
 * each surface says about it. Auto Search: the page as the collector sends it -> `carsOf` -> the stored row ->
 * `reviewFound` -> the board, held page, car report, search page, Excel, phone note and 12 PM digest. The pasted check:
 * the same page's words -> `analyzeListing` -> `fullCheck`. NHTSA is faked by the test that imports this.
 */
import { heldLists } from "@/app/searches/held/lists";
import { analyzeListing } from "@/lib/analyze";
import { carsOf } from "@/lib/deal/cards";
import type { MarketCar } from "@/lib/deal/market";
import type { ReportAnswers } from "@/lib/history-report";
import { boardView, type BoardItem, type BoardView } from "@/lib/searches/board-view";
import { carReport, OUTCOME_HEAD, type CarReport } from "@/lib/searches/car-report";
import type { DeepOf } from "@/lib/searches/deep-lookup";
import { digestCheck } from "@/lib/searches/digest-check";
import { decide, twinsByVin } from "@/lib/searches/eligibility";
import { allDeep, deepOk } from "@/lib/searches/fixtures/deep-ok";
import { sourceOf, type SavedSearch, type Track } from "@/lib/searches/match";
import { phoneNotes } from "@/lib/searches/phone";
import type { PriceModel } from "@/lib/searches/price-model";
import { REFERENCE } from "@/lib/searches/replay/harness";
import { reviewFound, SEARCH_TIER_TEXT, type Reviewed } from "@/lib/searches/review";
import { listingKey, runView } from "@/lib/searches/run-view";
import { standingsFor } from "@/lib/searches/standing";
import { standingWorkbook } from "@/lib/searches/standing-workbook";
import { foundFrom, type FoundRow } from "@/lib/searches/store";
import { vinInfo } from "@/lib/searches/vin-info";
import { decisionFrom, fullCheck, verdictAndValue } from "@/lib/verdict/full-check";
import { synth } from "./hard-pages";
import { NOW, seenAt, urlOf, type Car, type Case, type Manual } from "./parity-cases";

export const SEARCH: SavedSearch = {
  id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2018, maxYear: 2024, maxPrice: 18_000, maxMiles: 120_000, maxPerYear: null, seller: "all", cleanTitle: true, zip: "08540",
  active: true, lastDealerRun: null, lastCollectorRun: null, market: null,
};
const SINCE = "2026-12-26T11:00:00Z";
const MODEL: PriceModel = REFERENCE;

/** The words a person would paste: the page with its history section where the site shows it, and the rest of the site's page. */
export const paste = (c: Case) => [...c.page, ...(c.history ? ["Vehicle history", ...c.history] : []), ...(c.below ?? [])].join("\n");
/** The page as the collector sends it: its own history section marked and first (tools/auto_collect.py `with_history`). */
const sent = (c: Case, page = c.page) => `${c.history ? `Vehicle history (this car):\n${c.history.join("\n")}\nEnd of vehicle history (this car).\n` : ""}${[...page, ...(c.below ?? [])].join("\n")}`;

/** Twelve ordinary cars, so there's a market to judge a price against; none is complete. */
export const filler: FoundRow[] = Array.from({ length: 12 }, (_, i) => ({
  id: 100 + i, search_id: 1, url: `https://other-dealer-${i}.example.com/car`, source: "dealer", price: 15_000 + i * 220, vin: synth(`4T1B31HK0LU${700_000 + i}`), prices: [{ p: 15_000 + i * 220, at: "2026-12-20T12:00:00Z" }], first_seen: "2026-12-20T12:00:00Z", last_seen: "2026-12-26T12:00:00Z", track: null,
  car: { id: `f${i}`, source: "marketcheck", vin: synth(`4T1B31HK0LU${700_000 + i}`), year: 2020, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: 15_000 + i * 220, miles: 60_000 + i * 1_500, feesIncluded: null, color: null, dealer: `Other Dealer ${i}`, city: null, state: null, lat: null, lng: null, url: null, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: 9, seller: "dealer" } as MarketCar,
}));

export type Auto = { car: Car | "absent"; code: string | null; r: Reviewed | null; rows: FoundRow[]; items: BoardItem[]; view: BoardView; report: CarReport | null; says: Record<AutoSurface, Said> };
/** What a surface says about the car, in the label's words. "absent": it isn't there at all. "held": there, not recommended, no reason class. */
export type Said = Car | "absent" | "held";
export const AUTO_SURFACES = ["board", "held page", "car report", "search page", "phone note", "digest", "Excel"] as const;
export type AutoSurface = (typeof AUTO_SURFACES)[number];

export async function auto(c: Case, o: { deepOf?: DeepOf } = {}): Promise<Auto> {
  const url = urlOf(c);
  const search = { ...SEARCH, ...(c.maxPrice ? { maxPrice: c.maxPrice } : {}) };
  const track: Track | null = c.report || c.passed
    ? { status: c.passed ? "passed" : null, quote: null, note: "", at: "2026-12-26T15:00:00Z", ...(c.report ? { reports: [{ facts: { accidents: c.report.accidents, title: c.report.title, provider: "Carfax", asOf: c.report.asOf }, at: "2026-12-26T15:00:00Z", label: "the Carfax you pasted", vin: c.vin }] } : {}) }
    : null;
  const row = (id: number, u: string, page: string[], first: string, last: string, t: Track | null): FoundRow[] =>
    carsOf([{ u, t: sent(c, page), p: 1 }]).map((car) => ({ id, search_id: 1, url: u, source: sourceOf(u), car, price: car.price, vin: car.vin, prices: [{ p: car.price, at: first }], first_seen: first, last_seen: last, track: t }));
  const stored = [
    ...row(1, url, c.page, "2026-12-26T11:30:00Z", seenAt(c), track),
    ...(c.other ? row(2, `https://second-site.example.com/listing/${c.id}`, c.other.page, c.other.firstSeen, seenAt(c), null) : []),
    ...filler,
  ];
  const rows = stored.map(foundFrom);
  const vins = await vinInfo([...new Set(rows.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))]);
  const sightings = rows.filter((x) => x.vin).map((x) => ({ vin: x.vin!, url: x.url, price: x.price, source: x.source, miles: x.car.miles, firstSeen: x.firstSeen, track: x.track }));
  const listed = c.gone ? new Map([[listingKey(url), { key: listingKey(url), url, state: "gone" as const, at: "2026-12-26T13:00:00Z", goneAt: "2026-12-26T13:00:00Z", signal: "page removed (404)" }]]) : undefined;
  const reviewed = reviewFound(rows, search, { vins, sightings, now: NOW, model: MODEL, askModel: MODEL, listed });
  const items: BoardItem[] = [{ search: { id: 1, name: search.name }, reviewed, zip: search.zip }];
  const deepOf = o.deepOf ?? allDeep(NOW);
  const view = boardView({ searches: [search], items, deepOf, deepRead: true, rules: null, now: NOW });
  const key = listingKey(url);
  const mine = (r: Reviewed) => [r.url, ...r.alsoOn.map((a) => a.url)].some((u) => listingKey(u) === key) || (!!c.vin && (r.vin ?? r.car.vin) === c.vin);
  const all = reviewed.filter(mine);
  const r = all.find((x) => listingKey(x.url) === key) ?? all[0] ?? null;

  const RANK = ["best", "review", "checking", "excluded", "unavailable"];
  const at = view.groups.every.filter((x) => mine(x.r)).sort((a, b) => RANK.indexOf(a.decision.outcome) - RANK.indexOf(b.decision.outcome))[0];
  const word = { best: "pick", review: "review", checking: "checking", excluded: "out", unavailable: "gone" } as const;
  const board: Said = view.picks.some((p) => p.url === url || (!!c.vin && p.key === c.vin)) ? "pick" : at ? (at.decision.outcome === "best" ? "held" : word[at.decision.outcome]) : "absent";

  const deep = new Map(reviewed.flatMap((x) => { const d = deepOf(x); return d ? [[d.key, d] as const] : []; }));
  const held = heldLists({ items, deep, deepOf, view, notes: [], now: NOW });
  const on = (rows: { url: string }[]) => rows.some((x) => listingKey(x.url) === key || all.some((a) => a.url === x.url));
  const heldSays: Said = on(held.review) ? "review" : on(held.checking) || on(held.ready) || on(held.finish) ? "checking" : on(held.excluded) || on(held.ruledOut) || on(held.hurt) ? "out" : on(held.gone) ? "gone" : on(held.ask) ? "held" : "absent";

  // The car's report, decided as app/reports/car does: his rules, its VIN's other listings, its deep check, no clock.
  const twins = r ? twinsByVin(items).get((r.vin ?? r.car.vin ?? "").toUpperCase()) ?? [] : [];
  const report = r ? carReport({ r, decision: decide(r, { rules: null, twins, deep: deepOf(r) }), twins, comps: reviewed, otd: null }) : null;
  const reportSays: Said = report ? word[report.verdict.outcome] : "absent";
  if (report && !report.verdict.head) throw new Error(`no headline (${OUTCOME_HEAD[report.verdict.outcome]})`);

  const standing = standingsFor({ board: { items, deepOf, now: NOW, rules: null, view }, search, rows: reviewed });
  const STATUS: Record<string, Said> = { "On Best so far": "pick", "Needs review": "review", "Waiting on a check": "checking", Excluded: "out", "May be gone": "gone" };
  const page: Said = r ? STATUS[standing[r.id].status] ?? "held" : "absent";

  const run = runView([{ url, label: c.id, where: sourceOf(url), search: search.name }], reviewed, undefined, deepOf);
  const before = new Date(Date.parse(SINCE) - 60_000);
  const notes = phoneNotes(reviewed.map((x) => deepOk(x, before)), run, SINCE);
  const line = notes.digest.find((d) => d.url === url || all.some((a) => a.url === d.url))?.line;
  const phone: Said = notes.urgent.some((n) => all.some((a) => a.url === n.url)) ? "pick" : line ? (line.startsWith("To check") ? "checking" : "pick") : "absent";

  // As the collector route calls it (op "digest").
  const d = digestCheck([{ url, price: c.is.price ?? 0, kind: "recommend" }], reviewed, deepOf)[0];
  const digest: Said = d.state === "backed" ? "pick" : "held";

  const book = standingWorkbook({ searchName: search.name, rows: reviewed.map((x) => ({ ...x, otd: null, distance: null })), site: "https://vinverdict.example", state: "NJ", when: NOW, standing });
  const cells = book.slice(1).flatMap((s) => s.rows).find((x) => x.some((v) => JSON.stringify(v ?? null).includes(url)))?.map((v) => (v && typeof v === "object" && "v" in v ? String(v.v) : String(v ?? ""))) ?? null;
  const excel: Said = !cells ? "absent" : cells.some((v) => (Object.values(SEARCH_TIER_TEXT).slice(0, 2) as string[]).includes(v)) ? "pick" : Object.entries(STATUS).find(([w]) => cells.includes(w))?.[1] ?? "held";

  return { car: at ? word[at.decision.outcome] : "absent", code: at?.decision.code ?? null, r, rows: stored, items, view, report, says: { board, "held page": heldSays, "car report": reportSays, "search page": page, "phone note": phone, digest, Excel: excel } };
}

export async function manual(c: Case) {
  const a = await analyzeListing(paste(c));
  const check = fullCheck({ a, done: null, web: null, dealerWeb: null, rules: null, zip: "08540" });
  // His own report is typed into the check's history step, as on the page.
  const answers: ReportAnswers | null = c.report ? { damage: c.report.accidents ? "minor" : "none", title: "clean", commercial: null } : null;
  const known = answers ? verdictAndValue({ a, m: check.m, done: null, history: null, checklist: {}, phoneMatches: [], answers, proofHits: [], milesUsed: check.known.miles, trimUsed: check.known.trim, vinOnly: false, deal: null, guide: null, zip: "08540" }) : null;
  const decision = answers && known ? decisionFrom({ a, m: check.m, hits: known.result.hits, web: null, answers, checklist: {}, priced: false, valuation: known.valuation, dealChecked: null }) : check.decision;
  // "ask": a finding to settle, or the price row says the price has a condition or a required charge on top.
  const priceAsk = decision.areas.some((x) => x.status === "verify") || !!check.m.listing.priceTerms;
  const says: Manual = decision.level === "stop" ? "stop" : decision.level === "verify" || priceAsk ? "ask" : "clear";
  return { a, check, decision, says };
}
