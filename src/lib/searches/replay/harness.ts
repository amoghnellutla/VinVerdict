/**
 * The Auto search offline replay (overnight brief AS-01): synthetic listings arrive as events, are stored the way the
 * collector route and `collector_add` store them, and every surface is worked out by the real selectors (`reviewFound`,
 * `runView`, `bestAcross`, `askFirst`, `recommend`, `phoneNotes`). Test-only: nothing in the app imports
 * it, no network, no clock but the one passed in, no special ids in production code.
 *
 * The adapter is the only place that knows the fixtures' shape: `observe` turns a semantic listing into the stored
 * `FoundListing` rows, and `surfaces` reads every surface from them. What it emulates outside `src/lib` (each with the
 * file it copies, so a change there shows up here):
 * - the store: insert by (search, url), else replace the car, the price and last seen, and add to the price history when
 *   the price changed (supabase/migrations/20261206_saved_searches.sql `collector_add`), after the route's own merge
 *   of what an opened page said (app/api/collector/route.ts `saveCards`);
 * - which searches a card is saved in: the collector reads active searches only, and saves a card that fits, a near
 *   miss, or an opened page (route.ts `saveCards`); a paused search keeps what it found while it was active;
 * - Best so far's inputs: every active search's own rows plus a paused search's rows that fit it
 *   (app/searches/page.tsx `reviewActive`), and the AI comparison's finalists (`BestForYou`'s `boardCars`).
 */

import type { MarketCar } from "@/lib/deal/market";
import { vinCheckDigit } from "@/lib/vin";
import { askFirst, bestAcross } from "../best";
import type { RunFit } from "../collector-run";
import { allDeep, deepOk } from "../fixtures/deep-ok";
import { keepPageReads, matches, nearMiss, whyNot, type SavedSearch, type Track } from "../match";
import { phoneNotes } from "../phone";
import type { PriceModel } from "../price-model";
import { cleanTitleFrom, reviewFound, type ResearchNote, type Reviewed, type Sighting, type VinInfo } from "../review";
import { listingKey, runView, type RunView } from "../run-view";
import { foundFrom, type FoundListing, type FoundRow } from "../store";
import { decide } from "../eligibility";
import { recommend } from "../workbook";

/** The replay's fixed clock: Thursday 17 December 2026, 08:00 UTC (the brief's event table). */
export const T0 = Date.parse("2026-12-17T08:00:00Z");
export const at = (hhmm: string, day = 0) => new Date(T0 + day * 86_400_000 + (Number(hhmm.slice(0, 2)) - 8) * 3_600_000 + Number(hhmm.slice(3, 5)) * 60_000).toISOString();

/** A synthetic VIN with a correct check digit (a made-up Toyota-shaped serial, never a real car's). */
export function synthVin(serial: number): string {
  const v = `4T1B21FB0LU${String(900_000 + serial).padStart(6, "0")}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
}
export const VIN = { A: synthVin(1), B: synthVin(2), D: synthVin(4), E: synthVin(5), F: synthVin(6), G1: synthVin(7), G2: synthVin(8), H: synthVin(9), I: synthVin(10), J: synthVin(11), K: synthVin(12), L: synthVin(13) } as const;

/** NHTSA's decode, faked at the boundary: every fixture VIN is a valid 2020 Toyota Camry. */
export const fakeDecode = (vins: string[]): Record<string, VinInfo> => Object.fromEntries(vins.map((v) => [v, { valid: true, year: 2020, make: "Toyota", model: "Camry" }]));

/**
 * The frozen reference: a price model that says $16,000 (price plus fee) for every car (an intercept only), with the
 * years and miles it "learned from" wide enough to cover every fixture. It goes through `modelUsable` and
 * `outsideModel` like a trained one, and stands for the asking-price model too (a fixture car's fee is mostly not
 * known). Price fitting itself is tested apart (price-model.test.ts).
 */
export const REFERENCE: PriceModel = {
  n: 400, left: 0, errorPct: 8, trims: [], coef: [Math.log(16_000), 0, 0, 0, 0, 0, 0], features: ["base", "per year of age", "per 10,000 miles", "Northeast", "Midwest", "West", "private seller"],
  trainedAt: "2026-12-16T00:00:00Z", coverage: { years: { 2018: 60, 2019: 60, 2020: 80, 2021: 60, 2022: 60, 2023: 40, 2024: 40 }, miles: [10_000, 140_000] },
};

const search = (id: number, name: string, maxPrice: number, active: boolean): SavedSearch => ({
  id, name, make: "Toyota", model: "Camry", hybrid: true, minYear: 2018, maxYear: 2024, maxPrice, maxMiles: 120_000, maxPerYear: null,
  seller: "all", cleanTitle: true, zip: "08540", active, lastDealerRun: null, lastCollectorRun: null, market: null,
});
/**
 * Search A: active Camry Hybrid 2018-2024, at most $15,000 and 120,000 mi, within 100 mi of 08540. B overlaps at $14,000
 * and 60 mi. C is paused at $18,000. The radius isn't a field of a saved search (MISSING: distance limit), so it lives
 * here and only the `withinRadius` predicate reads it.
 */
export const SEARCHES = { A: search(1, "A", 15_000, true), B: search(2, "B", 14_000, true), C: search(3, "C", 18_000, false) } as const;
export const RADIUS: Record<keyof typeof SEARCHES, number> = { A: 100, B: 60, C: 100 };
export type SearchName = keyof typeof SEARCHES;
const NAME_OF = new Map(Object.entries(SEARCHES).map(([k, s]) => [s.id, k as SearchName]));

/** One listing as it arrives: its address, where it came from, the car's facts, and when it was observed. */
export type Obs = {
  /** The fixture's id ("A1"): an event id, never seen by production code. */
  id: string;
  url: string;
  source: string;
  price: number;
  /** Overrides of the base car (the brief's "override only fields listed"). */
  car?: Partial<MarketCar>;
  /** When it was observed (the effective time) and when it reached the server (the arrival); arrival defaults to it. */
  observed: string;
  arrives?: string;
  /** Distance from 08540 in miles, injected (MISSING: a search can't limit it). */
  distance?: number;
  /** Saved in these searches regardless of the route's rule (a paused search's old finds). */
  storedIn?: SearchName[];
};

/**
 * The base vehicle: a 2020 Camry Hybrid LE, 90,000 mi, a dealer, clean title on Carfax's record, no accident reported.
 * Since the Dec 24 Best so far fix a pick needs a named, dated "no accidents" and the fee basis, so the base dealer's
 * feed carries both (Carfax's summary of Dec 16, fees included). A listing from any other source (another site, a
 * private seller, an auction) carries neither unless its row says so: the ad's word is never a record.
 */
export function base(o: Omit<Obs, "source" | "url"> & { url?: string; source?: string }): Obs {
  const dealerFeed = (o.source ?? "dealer") === "dealer";
  return {
    url: o.url ?? `https://dealer-${o.id.toLowerCase()}.example/inventory/${o.id.toLowerCase()}`,
    source: o.source ?? "dealer",
    distance: 40,
    ...o,
    car: {
      id: o.id, source: "marketcheck", vin: null, year: 2020, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: o.price, miles: 90_000,
      feesIncluded: null, color: "Black", dealer: `Synthetic Motors ${o.id}`, city: "Trenton", state: "NJ", lat: null, lng: null, url: null, carfaxUrl: null,
      cleanTitle: true, accident: "none", daysListed: 10, seller: "dealer",
      ...(dealerFeed ? { feesIncluded: true, history: { accidents: 0, title: "clean", provider: "Carfax", asOf: "2026-12-16", channel: "history-section" } } : {}),
      ...o.car,
    } as MarketCar,
  };
}

/** Something that isn't a listing: a record, a buyer's action, a blocked source. */
export type Ev =
  | { kind: "obs"; obs: Obs }
  /** A VIN's web research came back (the `vin_research` table, by VIN: separate from the listing rows). */
  | { kind: "research"; vin: string; note: ResearchNote; arrives: string }
  /** The buyer's tracker on one stored row of one search (Not interested, Undo, a history check). */
  | { kind: "track"; search: SearchName; url: string; track: Partial<Track>; arrives: string }
  /** A source that couldn't be read: nothing is stored (the run report's page `error`). */
  | { kind: "blocked"; where: string; arrives: string };

export type Store = { rows: Map<number, Map<string, FoundRow>>; research: Record<string, ResearchNote>; nextId: number; fits: RunFit[]; pages: { where: string; error?: string }[] };

const emptyStore = (): Store => ({ rows: new Map(Object.values(SEARCHES).map((s) => [s.id, new Map()])), research: {}, nextId: 1, fits: [], pages: [] });

/**
 * One listing into the store, as route.ts `saveCards` then `collector_add` do it: per active search, what an opened page
 * said is kept against a later card (`keepPageReads`), then the card is saved when it fits, is just outside, or is an
 * opened page (it corrects the card). A paused search keeps what it found while it was active (`storedIn`).
 */
function store(st: Store, o: Obs) {
  const now = o.arrives ?? o.observed;
  const card = { ...o.car!, price: o.price, url: o.url, seenAt: o.observed } as MarketCar;
  for (const k of Object.keys(SEARCHES) as SearchName[]) {
    const s = SEARCHES[k];
    const rows = st.rows.get(s.id)!;
    const [merged] = keepPageReads([{ url: o.url, car: card, vin: card.vin }], [...rows.values()].map((r) => ({ url: r.url, car: r.car })));
    const car = merged.car;
    if (o.storedIn ? !o.storedIn.includes(k) : !s.active || !(matches(car, s) || nearMiss(car, s) || car.adText)) continue;
    const miss = whyNot(car, s) ? nearMiss(car, s) : null;
    const row = { url: o.url, source: o.source, car: miss ? { ...car, miss } : car, price: Math.round(car.price), vin: merged.vin };
    const was = rows.get(o.url);
    if (!was) {
      rows.set(o.url, { id: st.nextId++, search_id: s.id, url: row.url, source: row.source, car: row.car, price: row.price, vin: row.vin, prices: [{ p: row.price, at: now }], first_seen: now, last_seen: now, track: null });
    } else {
      rows.set(o.url, { ...was, car: row.car, price: row.price, vin: row.vin ?? was.vin, last_seen: now, prices: was.price !== row.price ? [...was.prices, { p: row.price, at: now }].slice(-40) : was.prices });
    }
  }
  st.fits.push({ url: o.url, label: o.id, where: o.source, search: "replay" });
}

/** Events in the order they reach the server (by arrival, ties by the order given): what the server actually sees. */
export function arrival(events: Ev[]): Ev[] {
  const t = (e: Ev) => Date.parse(e.kind === "obs" ? e.obs.arrives ?? e.obs.observed : e.arrives);
  return events.map((e, i) => ({ e, i })).sort((a, b) => t(a.e) - t(b.e) || a.i - b.i).map((x) => x.e);
}

export function apply(events: Ev[], st = emptyStore()): Store {
  for (const e of events) {
    if (e.kind === "obs") store(st, e.obs);
    else if (e.kind === "research") st.research[e.vin] = e.note;
    else if (e.kind === "blocked") st.pages.push({ where: e.where, error: "blocked" });
    else {
      const rows = st.rows.get(SEARCHES[e.search].id)!;
      const r = rows.get(e.url);
      if (r) rows.set(e.url, { ...r, track: { status: null, quote: null, note: "", at: e.arrives, ...r.track, ...e.track } });
    }
  }
  return st;
}

/** The searches as they are now (a test may pause, resume or edit one). */
export type SearchState = Partial<Record<SearchName, Partial<SavedSearch>>>;

export type Surfaces = {
  now: Date;
  reviewed: Record<SearchName, Reviewed[]>;
  /** Best so far (bestAcross over active searches + a paused search's fitting rows). */
  top: BestCarLite[];
  ask: { search: SearchName; r: Reviewed }[];
  /** The workbook's "Our pick" per search (recommend). */
  workbookPick: Partial<Record<SearchName, Reviewed | null>>;
  /** The run card (runView over the run's fits). */
  view: RunView;
  /** The phone: urgent and digest listing addresses (phoneNotes, the run's own notes). */
  alerts: { urgent: string[]; digest: string[] };
};
type BestCarLite = { search: SearchName; r: Reviewed; verified: boolean };

/** Every surface, from what's stored (each car with a complete deep check, which these rules come before), as the pages and the collector route work them out. */
export function surfaces(st: Store, o: { now: Date; since?: string; state?: SearchState; fits?: RunFit[] }): Surfaces {
  const s = (k: SearchName): SavedSearch => ({ ...SEARCHES[k], ...o.state?.[k] });
  const all = (Object.keys(SEARCHES) as SearchName[]).map(s);
  const rowsOf = (x: SavedSearch) => [...st.rows.get(x.id)!.values()].map((r) => foundFrom(r));
  const sightings: Sighting[] = all.flatMap(rowsOf).filter((f) => f.vin).map((f) => ({ vin: f.vin!, url: f.url, price: f.price, source: f.source, miles: f.car.miles, firstSeen: f.firstSeen, track: f.track }));
  const vins = fakeDecode([...new Set(all.flatMap(rowsOf).map((f) => f.vin ?? f.car.vin).filter((v): v is string => !!v))]);
  const review = (x: SavedSearch, found: FoundListing[]) => reviewFound(found, x, { vins, sightings, now: o.now, lastDealerRun: x.lastDealerRun, model: REFERENCE, askModel: REFERENCE, research: st.research });
  const reviewed = Object.fromEntries(all.map((x) => [NAME_OF.get(x.id)!, review(x, rowsOf(x))])) as Record<SearchName, Reviewed[]>;
  // Best so far: active searches, each with a paused search's rows that fit it (page.tsx reviewActive).
  const paused = all.filter((x) => !x.active).flatMap(rowsOf);
  const items = all.filter((x) => x.active).map((x) => {
    const own = rowsOf(x);
    const have = new Set(own.map((f) => listingKey(f.url)));
    const found = [...own, ...paused.filter((f) => !have.has(listingKey(f.url)) && matches({ ...f.car, price: f.price, url: f.url }, x, o.now))];
    return { search: { id: x.id, name: x.name }, reviewed: review(x, found) };
  });
  const best = bestAcross(items, 8, allDeep(o.now), { now: o.now });
  const top = best.map((b) => ({ search: NAME_OF.get(b.search.id)!, r: b.r, verified: b.verified }));
  const ask = askFirst(items).map((a) => ({ search: NAME_OF.get(a.search.id)!, r: a.r }));
  const workbookPick = Object.fromEntries(all.map((x) => [NAME_OF.get(x.id)!, recommend(reviewed[NAME_OF.get(x.id)!], (r) => decide(r, { now: o.now, deep: deepOk(r, o.now) }).outcome === "best").pick])) as Surfaces["workbookPick"];
  // The run card and the phone read every search the collector has (active ones only: collector_searches).
  const active = all.filter((x) => x.active).flatMap((x) => reviewed[NAME_OF.get(x.id)!]);
  const view = runView(o.fits ?? st.fits, active, undefined, allDeep(o.now));
  // Checked just before the run, so each car's own note is still the run's to make.
  const since = o.since ?? new Date(T0 - 3_600_000).toISOString();
  const notes = phoneNotes(active.map((r) => deepOk(r, new Date(Date.parse(since) - 60_000))), view, since);
  return { now: o.now, reviewed, top, ask, workbookPick, view, alerts: { urgent: notes.urgent.map((n) => n.url), digest: notes.digest.map((d) => d.url) } };
}

/** A car's key on every surface: its VIN, else its listing. */
export const keyOf = (r: Pick<Reviewed, "vin" | "car" | "url">) => (r.vin ?? r.car.vin ?? listingKey(r.url)).toUpperCase();

/** Which cars (by key) each surface recommends. */
export function recommended(x: Surfaces) {
  const k = (rs: (Reviewed | null | undefined)[]) => [...new Set(rs.filter((r): r is Reviewed => !!r).map(keyOf))].sort();
  return {
    top: k(x.top.map((t) => t.r)),
    workbookPick: k(Object.values(x.workbookPick)),
    positiveAlerts: [...new Set([...x.alerts.urgent, ...x.alerts.digest].map((u) => carOfUrl(x, u)))].sort(),
    worth: k(x.view.worth.map((c) => c.r)),
  };
}
const carOfUrl = (x: Surfaces, url: string) => {
  const r = Object.values(x.reviewed).flat().find((r) => r.url === url || r.alsoOn.some((a) => a.url === url));
  return r ? keyOf(r) : listingKey(url);
};

/** Every reviewed row of one car (by key) in one search. */
export const rowFor = (x: Surfaces, k: SearchName, key: string) => x.reviewed[k].find((r) => keyOf(r) === key) ?? null;

/** A record-backed clean title (the brief's strict preference): Carfax via the dealer feed or the owner's history check, never the ad's word. MISSING as a product setting. */
export const recordBackedClean = (r: Reviewed) => {
  const f = cleanTitleFrom(r);
  return f === "carfax" || f === "you";
};
/** The search's radius, from the injected distance (MISSING as a product field). */
export const withinRadius = (o: Obs, k: SearchName) => (o.distance ?? Infinity) <= RADIUS[k];

/** Replays events in arrival order and returns the surfaces at `now`. */
export function replay(events: Ev[], o: { now: string; since?: string; state?: SearchState }): Surfaces & { store: Store } {
  const st = apply(arrival(events));
  return { ...surfaces(st, { now: new Date(o.now), since: o.since, state: o.state }), store: st };
}

/** A JSON round trip of the store (what Supabase keeps), for "after serialization". */
export const roundTrip = (st: Store): Store => {
  const j = JSON.parse(JSON.stringify({ rows: [...st.rows].map(([id, m]) => [id, [...m]]), research: st.research, nextId: st.nextId, fits: st.fits, pages: st.pages }));
  return { rows: new Map(j.rows.map(([id, m]: [number, [string, FoundRow][]]) => [id, new Map(m)])), research: j.research, nextId: j.nextId, fits: j.fits, pages: j.pages };
};
