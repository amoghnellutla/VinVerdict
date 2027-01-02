/**
 * The read-only replay (`npm run replay -- <private file>`): stored listings, or cards as a page sends them, taken
 * through the app's own adapters, review, decision, notes and board on a frozen clock, and every one of them accounted
 * for (./funnel). It holds no rule of its own: each step is read off what the app decided. It asks nobody anything and
 * saves nothing; the runner (./replay.run.ts) also shuts the network, the database and the clock, so it can't.
 */
import { cardAside } from "@/lib/deal/collect";
import { carOfCard, sentCards } from "@/lib/deal/cards";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { standings, type Standing } from "@/lib/profile/alerts";
import { namedCar, whyNotProfile } from "@/lib/profile/card";
import { gatesOf } from "@/lib/profile/facts";
import { factsWith, PARTS } from "@/lib/profile/parts";
import { homeZip, NATIONWIDE_SEDAN, policyRev, PROFILE_MAKE, PROFILE_MODEL } from "@/lib/profile/policy";
import { stampFor } from "@/lib/profile/stamp";
import type { GateId } from "@/lib/profile/types";
import { profileBoard } from "@/lib/profile/view";
import { withWorth } from "@/lib/profile/worth";
import type { Grouped } from "@/lib/searches/best";
import { boardView, type BoardItem } from "@/lib/searches/board-view";
import { deepLookup } from "@/lib/searches/deep-lookup";
import type { DeepShown } from "@/lib/searches/deep-result";
import type { Decision } from "@/lib/searches/eligibility";
import { ledgerOf, strictLedger, type Ledger } from "@/lib/searches/listed";
import type { LookTask } from "@/lib/searches/look-report";
import { sourceOf, toRow, whyNot, type SavedSearch } from "@/lib/searches/match";
import { trainPriceModels } from "@/lib/searches/price-model";
import { phoneWorthy, reviewFound, sightingsOf, type Reviewed, type VinInfo } from "@/lib/searches/review";
import { listingKey } from "@/lib/searches/run-view";
import { foundFrom, fromRow, type FoundListing, type FoundRow } from "@/lib/searches/store";
import { checkVin } from "@/lib/vin";
import { audit, complete, count, offersOf, vinsOf, zeroPicks, type Block, type Blocked, type Count, type Step, type Stop, type Trace, type Zero } from "./funnel";

export type ReplayFile = {
  /** The frozen clock. */
  at: string;
  searches: Parameters<typeof fromRow>[0][];
  /** Stored rows, by search or in one list. */
  found: Record<string, FoundRow[]> | FoundRow[];
  /** NHTSA's stored answers by VIN. A VIN with none is "no answer", never a fact. */
  vins: Record<string, DecodedVin>;
  /** Cards as a results page sends them ({ u, t, p? }), for the nationwide rules only. */
  cards?: unknown[];
  /** Stored deep checks and the ledger of re-opened pages, when the file has them. */
  deep?: DeepShown[];
  listed?: Parameters<typeof ledgerOf>[0][number];
  /** For the audit of "Have a look" (lib/searches/look-report), when the file has them: the PC's line, and when the low-budget search last read a page. */
  line?: LookTask[];
  budget?: { last: string };
};
export type Rules = "nationwide" | "older";
export type Replay = {
  rules: Rules;
  policy: string;
  observations: Trace[];
  counts: Count[];
  /** What doesn't add up (./funnel `audit`). Anything here means the replay can't be trusted. */
  wrong: string[];
  outcomes: Record<string, number>;
  /** Offers the phone would be told of as promising, and those that passed every check. */
  told: { lead: number; best: number };
  zero: Zero | null;
  decided: Map<string, { x: Grouped; row: FoundListing }>;
};

const vinOf = (r: { vin: string | null; car: { vin: string | null } }) => (r.vin ?? r.car.vin ?? "").toUpperCase() || null;
const validVin = (v: string | null) => (v && checkVin(v).ok ? v : null);
export const vinInfos = (d: ReplayFile["vins"]): Record<string, VinInfo> =>
  Object.fromEntries(Object.entries(d).map(([v, x]) => [v, { valid: true, status: x.year && x.make && x.model ? "decoded" : "partial", year: x.year, make: x.make, model: x.model, decoded: x }]));

const GATE_STEP: Record<GateId, Step> = {
  identity: "identified", year: "matched", body: "matched", transmission: "matched", mpg: "matched", offer: "evidence", title: "evidence", accidents: "evidence", owners: "evidence", use: "evidence",
  auction: "evidence", service: "evidence", battery: "evidence", recalls: "evidence", value: "priced", mechanical: "scored",
};
/** The older rules' checks (lib/searches/eligibility `CheckLine`), by the step they belong to. */
const CHECK_STEP: Record<string, Step> = { vin: "identified", listed: "evidence", miles: "evidence", title: "evidence", accidents: "evidence", use: "evidence", odometer: "evidence", price: "priced", fees: "priced", deep: "scored" };

/** Everything in an offer's way, from its decision alone. */
export function blocksOf(d: Decision, vin: string | null): Block[] {
  if (d.outcome === "best") return [];
  const out: Block[] = [];
  const gates = gatesOf(d);
  if (gates) {
    for (const g of gates) if (g.state !== "pass" && g.state !== "na") out.push({ step: GATE_STEP[g.id], stop: g.state === "fail" ? "excluded" : "pending", code: `${g.id}:${g.id === "identity" && !vin ? "no-vin" : g.state}` });
  } else {
    for (const c of d.checks) if (c.status !== "ok" && c.status !== "na") out.push({ step: CHECK_STEP[c.id] ?? "scored", stop: "pending", code: c.id === "vin" && !vin ? "vin:no-vin" : `${c.id}:${c.status}` });
  }
  // The decision's own reason, when no gate or check already says it's out.
  const stop: Stop = d.outcome === "excluded" || (d.outcome === "unavailable" && d.code === "gone") ? "excluded" : "pending";
  if (!out.length || (stop === "excluded" && !out.some((b) => b.stop === "excluded"))) out.push({ step: d.code === "outside-search" ? "matched" : d.outcome === "unavailable" || d.code === "accident-rule" || d.code === "branded" ? "evidence" : d.code === "overpriced" ? "priced" : "scored", stop, code: `decision:${d.code}` });
  return out;
}

/** Cards through the reader and the policy, as op "add" does for the nationwide search (app/api/collector `saveProfile`). */
function readCards(cards: unknown[], now: Date, search: number): { rows: FoundRow[]; entrants: Trace[]; stopped: Trace[] } {
  const rows: FoundRow[] = [], entrants: Trace[] = [], stopped: Trace[] = [];
  const first = new Map<string, string>();
  cards.forEach((raw, k) => {
    const id = `card:${k + 1}`;
    const u = (raw as { u?: unknown } | null)?.u;
    const e: Trace = { id, source: typeof u === "string" ? sourceOf(u) : "?", offer: typeof u === "string" ? listingKey(u) : id, vin: null, blocks: [] };
    entrants.push(e);
    const stop = (step: Step, s: Stop, code: string, of?: string) => void stopped.push({ ...e, blocks: [{ step, stop: s, code }], ...(of ? { of } : {}) });
    const card = sentCards([raw])[0];
    if (!card) return stop("found", "error", "not-a-card");
    if (cardAside(card)) return stop("parsed", "excluded", "page-is-another-car");
    const read = carOfCard(card, now.getTime());
    if (!read?.url) return stop("parsed", "error", "no-price-or-year-read");
    const same = first.get(read.url);
    if (same) return stop("identified", "duplicate", "same-address", same);
    first.set(read.url, id);
    const car = namedCar(read, card.t);
    e.vin = validVin(car.vin);
    const why = whyNotProfile(car, card.t);
    if (why) return stop("matched", "excluded", `card:${why}`);
    const row = toRow(car, sourceOf(read.url));
    if (!row) return stop("parsed", "error", "address-not-kept");
    rows.push({ ...row, id: -(k + 1), search_id: search, prices: [{ p: row.price, at: now.toISOString() }], first_seen: now.toISOString(), last_seen: now.toISOString() });
  });
  return { rows, entrants, stopped };
}

export async function replay(file: ReplayFile, rules: Rules): Promise<Replay> {
  const now = new Date(file.at);
  const nationwide = rules === "nationwide";
  const saved = file.searches.map(fromRow);
  const zip = saved.find((s) => s.zip)?.zip ?? null;
  const MARKER = 1 + Math.max(0, ...saved.map((s) => s.id));
  const marker: SavedSearch = { id: MARKER, name: "Nationwide sedans", make: PROFILE_MAKE, model: PROFILE_MODEL, hybrid: null, minYear: NATIONWIDE_SEDAN.modelYearMin, maxYear: NATIONWIDE_SEDAN.modelYearMin + 15, maxPrice: null, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: true, zip, active: true, lastDealerRun: null, lastCollectorRun: null };
  const searches = nationwide ? [marker] : saved.filter((s) => s.active);
  const stored = (Array.isArray(file.found) ? file.found : Object.values(file.found).flat()).map((r) => (nationwide ? { ...r, search_id: MARKER } : r));
  const cards = nationwide && file.cards?.length ? readCards(file.cards, now, MARKER) : { rows: [], entrants: [], stopped: [] };
  const idOf = (r: { id: number }) => (r.id < 0 ? `card:${-r.id}` : `row:${r.id}`);
  const rows = [...stored, ...cards.rows].map(foundFrom);
  const entrant = (r: FoundListing): Trace => ({ id: idOf(r), source: r.source, offer: listingKey(r.url), vin: validVin(vinOf(r)), blocks: [] });
  const entrants: Trace[] = [...rows.filter((r) => r.id >= 0).map(entrant), ...cards.entrants];

  const listed: Ledger | undefined = file.listed ? (nationwide ? strictLedger(ledgerOf([file.listed])) : ledgerOf([file.listed])) : undefined;
  const vins = vinInfos(file.vins);
  const sightings = sightingsOf(rows);
  const buyer = stampFor(searches);
  const items: BoardItem[] = searches.map((s) => {
    const own = rows.filter((r) => r.searchId === s.id);
    const models = nationwide ? {} : trainPriceModels(own, now);
    return { search: { id: s.id, name: s.name }, zip: s.zip, reviewed: reviewFound(own, s, { vins, sightings, now, lastDealerRun: s.lastDealerRun, ...models, listed, ...(nationwide ? { strict: true } : {}), buyer }) };
  });
  if (nationwide) items[0].reviewed = await withWorth(items[0].reviewed, { zip: homeZip(searches), now, fuelPrice: null });
  const policy = nationwide ? NATIONWIDE_SEDAN : null;
  const deepOf = deepLookup(file.deep ?? []);
  const board = boardView({ searches, items, deepOf, deepRead: true, rules: { noAccidents: true, cleanTitle: true }, now, policy });
  const every = board.groups.every;

  // The notes and the rows the board shows, from the same decisions.
  const facts = policy ? factsWith(PARTS, { policy, now, all: every }, () => zip) : null;
  const standing: Standing[] = facts ? standings(every, facts) : [];
  const told = new Set(policy ? standing.filter((s) => s.flag === "best").flatMap((s) => s.urls) : every.filter((x) => phoneWorthy(x.r, { now, deep: x.deep })).map((x) => x.r.url));
  const page = policy && facts ? profileBoard({ policy, now, decided: every, ranked: board.ranked, facts, sources: null, coverage: [], options: (r) => ({ fill: r.url, deepLink: null, taken: false, place: null }), until: () => null, scan: null }) : null;
  const shown = new Set(page ? [page.best, ...page.others].flatMap((r) => (r ? [r.url] : [])) : board.picks.map((p) => p.url));

  // Every stored row to the offer that speaks for it.
  const speaks = new Map<string, { x: Grouped; r: Reviewed; lead: boolean }>();
  const byKey = new Map<string, { x: Grouped; r: Reviewed; lead: boolean }>();
  for (const x of every) for (const r of [x.r, ...(x.r.merged ?? [])]) {
    const it = { x, r, lead: r === x.r };
    speaks.set(`${x.search.id}|${r.url}`, it);
    byKey.set(`${x.search.id}|${listingKey(r.url)}|${vinOf(r) ?? ""}`, it);
    if (!byKey.has(`${x.search.id}|${listingKey(r.url)}`)) byKey.set(`${x.search.id}|${listingKey(r.url)}`, it);
  }
  const lead = new Map<Grouped, string>();
  for (const f of rows) { const it = speaks.get(`${f.searchId}|${f.url}`); if (it?.lead) lead.set(it.x, idOf(f)); }
  const firstOf = new Map<string, string>();
  const decided: Replay["decided"] = new Map();
  const traces = rows.map((f): Trace | null => {
    const e = entrant(f);
    const it = speaks.get(`${f.searchId}|${f.url}`) ?? byKey.get(`${f.searchId}|${e.offer}|${vinOf(f) ?? ""}`) ?? byKey.get(`${f.searchId}|${e.offer}`);
    if (it) {
      const own = it.lead && it.r.url === f.url;
      if (!own) return { ...e, blocks: [{ step: "identified", stop: "duplicate", code: it.r.url === f.url ? "same-offer-elsewhere" : "same-listing" }], of: lead.get(it.x) };
      // One listing two searches found is one offer: it's traced in the first.
      const before = searches.length > 1 ? firstOf.get(f.url) : undefined;
      if (before) return { ...e, blocks: [{ step: "identified", stop: "duplicate", code: "in-another-search" }], of: before };
      firstOf.set(f.url, e.id);
      decided.set(e.id, { x: it.x, row: f });
      // The review may know its VIN from an older read of the same listing.
      const vin = vinOf(it.r);
      const blocks = blocksOf(it.x.decision, vin);
      if (!blocks.length && !told.has(f.url)) blocks.push({ step: "alerted", stop: "pending", code: "no-note" });
      if (!blocks.length && !shown.has(f.url)) blocks.push({ step: "shown", stop: "pending", code: "past-the-rows-shown" });
      return { ...e, vin: validVin(vin), blocks };
    }
    // Not in the review at all: the search's own rule says why, or nobody does.
    const s = searches.find((x) => x.id === f.searchId);
    if (!s) return { ...e, blocks: [{ step: "matched", stop: "excluded", code: "search-paused" }] };
    if (!f.car.make && !f.car.model) return { ...e, blocks: [{ step: "parsed", stop: "error", code: "no-make-or-model-read" }] };
    const why = whyNot({ ...f.car, price: f.price }, s, now);
    return why ? { ...e, blocks: [{ step: "matched", stop: "excluded", code: `outside:${why}` }] } : null;
  }).filter((t): t is Trace => !!t);

  const observations = complete(entrants, [...traces, ...cards.stopped]);
  const offers = offersOf(observations);
  const valid = new Set(entrants.flatMap((e) => (e.vin ? [e.vin] : [])));
  const outcomes: Record<string, number> = {};
  for (const { x } of decided.values()) outcomes[x.decision.outcome] = (outcomes[x.decision.outcome] ?? 0) + 1;
  const blocked: Blocked[] = [...decided].flatMap(([id, { x }]) => { const g = gatesOf(x.decision); return g ? [{ id, gates: g.map((y) => ({ id: y.id, state: y.state })) }] : []; });
  return {
    rules, policy: policy ? policyRev(policy) : "older searches", observations, counts: [count("observations", observations), count("offers", offers), count("vins", vinsOf(offers))],
    wrong: audit(entrants, observations, valid), outcomes, told: { lead: standing.filter((s) => s.flag === "lead").length, best: policy ? standing.filter((s) => s.flag === "best").length : told.size },
    zero: blocked.length ? zeroPicks(blocked) : null, decided,
  };
}
