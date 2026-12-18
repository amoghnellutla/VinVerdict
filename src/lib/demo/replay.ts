/**
 * The public replay on /examples (overnight brief §6, "a replay people can challenge"): two fictional cars and five
 * events a visitor can switch on and off, each worked out by the same code the owner's Auto search and Deal Check use,
 * in the browser, with no lookup, no save and no quota:
 *  - which paper belongs to which car: `paperIdentity` + `relate` (lib/dealsheet/identity), the quote's lines read by
 *    `parseDealSheet`;
 *  - each car's checks and its price plus fee: `reviewFound` (lib/searches/review);
 *  - who leads and why a car is left out: `runView` (lib/searches/run-view), the run's sentence: `runCounts` +
 *    `runSentence`;
 *  - out-the-door in New Jersey: `outTheDoor` (lib/costs).
 * Nothing here decides anything itself: it only feeds those functions fictional inputs and reads their answers. The two
 * fixed values that would come from an outside service (NHTSA's decode of the made-up VINs, the history record) are
 * example values and the page says so. Pure.
 */

import { outTheDoor } from "@/lib/costs/outTheDoor";
import type { MarketCar } from "@/lib/deal/market";
import { parseDealSheet } from "@/lib/dealsheet/parse";
import { paperIdentity, relate, type PaperVehicle, type RelationKind } from "@/lib/dealsheet/identity";
import type { RunFit, RunPage } from "@/lib/searches/collector-run";
import type { SavedSearch } from "@/lib/searches/match";
import { reviewFound, type ResearchNote, type Reviewed, type VinInfo } from "@/lib/searches/review";
import { leftFor, runCounts, runSentence, runView, type RunCounts, type RunView } from "@/lib/searches/run-view";
import type { FoundListing } from "@/lib/searches/store";
import { vinCheckDigit } from "@/lib/vin";

/** The replay's fixed clock (no `Date.now()`: the same answer on every visit). */
export const REPLAY_NOW = new Date("2026-12-17T12:00:00Z");

/** A made-up VIN with a correct check digit (a serial no real car is known to carry here; never looked up). */
function madeUpVin(serial: number): string {
  const v = `4T1B21FB0LU${String(950_000 + serial).padStart(6, "0")}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
}
export const VIN_A = madeUpVin(1);
export const VIN_B = madeUpVin(2);

export type CarId = "A" | "B";
const DEALER: Record<CarId, string> = { A: "Maple Example Motors", B: "Riverside Example Auto" };
const SITE: Record<CarId, string> = { A: "https://maple-example-motors.example/used/camry-hybrid-le", B: "https://riverside-example-auto.example/inventory/camry-hybrid" };

/** The two listings as a feed sends them: the same 2020 Camry Hybrid LE, a few hundred miles apart. B's ad says its price includes the dealer's fees. */
const LISTING: Record<CarId, { price: number; miles: number; feesIncluded: boolean | null; text: string }> = {
  A: {
    price: 14_200, miles: 61_400, feesIncluded: null,
    text: `${DEALER.A} - Listing (fictional)\n2020 Toyota Camry Hybrid LE\nVIN ${VIN_A}\n61,400 miles\n$14,200\nClean title (Carfax)`,
  },
  B: {
    price: 14_800, miles: 60_900, feesIncluded: true,
    text: `${DEALER.B} - Listing (fictional)\n2020 Toyota Camry Hybrid LE\nVIN ${VIN_B}\n60,900 miles\n$14,800, all dealer fees included\nClean title (Carfax)`,
  },
};
export const LISTING_TEXT: Record<CarId, string> = { A: LISTING.A.text, B: LISTING.B.text };

/** Car A's dealer sends its quote: the same VIN, the same dealer, and a fee the listing didn't show. */
export const QUOTE_A = `${DEALER.A} - Price Quote (fictional)
2020 Toyota Camry Hybrid LE
VIN ${VIN_A}
Vehicle Price $14,200.00
Documentation Fee $895.00`;

/** The same dealer sends a quote for another car: cheaper, and nothing to do with car A. */
export const QUOTE_OTHER = `${DEALER.A} - Price Quote (fictional)
2019 Honda Fit LX
Vehicle Price $12,900.00
Documentation Fee $0.00`;

/** The history record that arrives for car B (fictional: no record service is asked). */
export const RECORD_B: ResearchNote = { verdict: "problem", headline: "Rebuilt title record (fictional state record, dated 2025-06-01)", at: "2026-12-17T11:00:00Z", seen: 1 };

/** The buyer's search: a 2018-2024 Camry Hybrid up to $15,000 and 120,000 miles, clean title. */
const SEARCH: SavedSearch = {
  id: 1, name: "Camry Hybrid (fictional)", make: "Toyota", model: "Camry", hybrid: true, minYear: 2018, maxYear: 2024, maxPrice: 15_000, maxMiles: 120_000,
  maxPerYear: null, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: null, lastCollectorRun: null, market: null,
};
/** NHTSA's decode of the two made-up VINs, as a fixed example value (no lookup). */
const DECODE: Record<string, VinInfo> = { [VIN_A]: { valid: true, year: 2020, make: "Toyota", model: "Camry" }, [VIN_B]: { valid: true, year: 2020, make: "Toyota", model: "Camry" } };

export type EventId = "fee" | "record" | "other" | "downB" | "downA";
export type ReplayEvent = { id: EventId; moment: 1 | 2 | 3 | 4; label: string; next: string };
export const EVENTS: ReplayEvent[] = [
  { id: "fee", moment: 1, label: `${DEALER.A} sends car A's quote`, next: "Ask both dealers for an itemized out-the-door price, in writing, before you go." },
  { id: "record", moment: 2, label: "A history record arrives for car B", next: "Skip car B unless you want a rebuilt car. Its lower price is no reason to look again." },
  { id: "other", moment: 3, label: `${DEALER.A} sends a quote for a different car`, next: "Nothing to do: keep each quote with the car it names." },
  { id: "downB", moment: 4, label: "Car B's dealer site can't be read", next: "Run the search again later. Until then car B is unchecked, not gone." },
  { id: "downA", moment: 4, label: "Car A's dealer site can't be read", next: "Run the search again later. A search that read nothing says nothing about what's for sale." },
];

/** A paper the replay received, how it relates to car A's listing, and whether it was applied to car A. */
export type QuoteView = { id: "fee" | "other"; text: string; vehicle: PaperVehicle; kind: RelationKind; applied: boolean; why: string };
export type CarView = {
  id: CarId;
  dealer: string;
  url: string;
  price: number;
  miles: number;
  /** The dealer's fee: a number, or null when nothing says it yet; and where that came from. */
  fee: number | null;
  feeFrom: string;
  /** Price plus the known fee (the search's own cost: `reviewFound`'s `cost`). */
  cost: number;
  /** New Jersey estimate: price, fee, 6.625% sales tax, title and registration. `feeKnown` false: the dealer's fee is still to add. */
  otd: number;
  feeKnown: boolean;
  /** What the run card does with it: worth a look, left out (with why), or not read in this run. */
  status: "worth" | "left" | "unread";
  why: string | null;
  /** Not read this run, but its last check left it out (a record doesn't go away when a site fails). */
  stillOut: boolean;
  /** The record that arrived for it, as the review words it (null: none). */
  record: string | null;
};
export type ReplayView = {
  on: EventId[];
  cars: Record<CarId, CarView>;
  /** Who leads this run (the run card's first car worth a look), or null. */
  leader: CarId | null;
  /** One sentence on where things stand, with numbers. */
  headline: string;
  /** The run in one sentence (`runSentence`). */
  run: string;
  counts: RunCounts;
  quotes: QuoteView[];
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const carName = (v: PaperVehicle) => [v.year, v.make, v.model].filter(Boolean).join(" ") || "a car it doesn't name";

/** A quote against car A's listing: the identity check decides whether it is car A's at all; only then are its lines read. */
function readQuote(id: "fee" | "other", text: string): QuoteView & { fee: number | null } {
  const listing = paperIdentity(LISTING.A.text);
  const paper = paperIdentity(text);
  const rel = relate({ id: "listing-a", vehicle: listing.vehicle, seller: listing.seller }, { id, vehicle: paper.vehicle, seller: paper.seller });
  const applied = rel.kind === "revision";
  const sheet = applied ? parseDealSheet(text) : null;
  const fees = sheet?.lines.filter((l) => (l.kind === "docFee" || l.kind === "dealerFee") && !l.declined) ?? [];
  const why = applied
    ? `It shows car A's VIN and comes from car A's dealer, so it's car A's quote.`
    : rel.kind === "different"
      ? `It's for a ${carName(paper.vehicle)}; car A is a ${carName(listing.vehicle)}. A different car's quote is never read as a price change for car A.`
      : `${rel.why} It isn't applied to car A unless you say it's for car A.`;
  return { id, text, vehicle: paper.vehicle, kind: rel.kind, applied, why, fee: applied ? fees.reduce((s, l) => s + l.amount, 0) : null };
}

function listingRow(id: CarId, fee: number | null): FoundListing {
  const l = LISTING[id];
  const car: MarketCar = {
    id: `replay-${id}`, source: "marketcheck", vin: id === "A" ? VIN_A : VIN_B, year: 2020, make: "Toyota", model: "Camry", trim: "LE", hybrid: true,
    price: l.price, miles: l.miles, feesIncluded: l.feesIncluded, color: "Black", dealer: DEALER[id], city: "Trenton", state: "NJ", lat: null, lng: null,
    url: SITE[id], carfaxUrl: null, cleanTitle: true, accident: "none", daysListed: 12, seller: "dealer",
    ...(id === "B" ? { fee: { amount: 0, source: "included" as const } } : fee != null ? { fee: { amount: fee, source: "you" as const } } : {}),
  };
  const seen = "2026-12-17T10:00:00Z";
  return { id: id === "A" ? 1 : 2, searchId: SEARCH.id, url: SITE[id], source: "dealer", car, price: l.price, vin: car.vin, prices: [{ p: l.price, at: seen }], firstSeen: seen, lastSeen: seen, track: null };
}

/** New Jersey out-the-door for a dealer sale, cash, light passenger car, no inspection line (it's the same for both cars). */
export const otdNJ = (price: number, fee: number) =>
  outTheDoor({ state: "NJ", price, docFee: fee, seller: "dealer", modelYear: 2020, inspection: 0, nj: { weightClass: "light", financed: false }, now: REPLAY_NOW });

/** Everything on screen for these events (in the order they were switched on). */
export function replayView(on: EventId[]): ReplayView {
  const has = (e: EventId) => on.includes(e);
  const quotes = [...(has("fee") ? [readQuote("fee", QUOTE_A)] : []), ...(has("other") ? [readQuote("other", QUOTE_OTHER)] : [])];
  // Car A's fee comes only from a quote the identity check says is car A's.
  const feeA = quotes.filter((q) => q.applied).reduce<number | null>((s, q) => (q.fee == null ? s : (s ?? 0) + q.fee), null);
  const reviewed: Reviewed[] = reviewFound([listingRow("A", feeA), listingRow("B", 0)], SEARCH, {
    vins: DECODE, sightings: [], now: REPLAY_NOW, model: null, research: has("record") ? { [VIN_B]: RECORD_B } : {},
  });
  const rowOf = (id: CarId) => reviewed.find((r) => r.url === SITE[id])!;
  // The run: one page per dealer site; a site that can't be read adds an error and no listing.
  const down: Record<CarId, boolean> = { A: has("downA"), B: has("downB") };
  const pages: RunPage[] = (["A", "B"] as const).map((id) => ({ search: SEARCH.name, searchId: SEARCH.id, where: `${DEALER[id]}'s site`, url: SITE[id], read: down[id] ? 0 : 1, fit: 0, added: 0, ...(down[id] ? { error: "couldn't be read" } : {}) }));
  const fits: RunFit[] = (["A", "B"] as const).filter((id) => !down[id]).map((id) => ({ url: SITE[id], label: `Car ${id}`, where: `${DEALER[id]}'s site`, search: SEARCH.name }));
  const view: RunView = runView(fits, reviewed);
  const counts = runCounts({ pages, fits }, view);

  const car = (id: CarId): CarView => {
    const r = rowOf(id);
    const fee = id === "B" ? 0 : feeA;
    const left = view.left.flatMap((g) => g.cars).find((c) => c.r?.url === SITE[id]);
    const status = down[id] ? "unread" : left ? "left" : "worth";
    // A car the run couldn't read keeps what its last check said about it (a record doesn't go away), but isn't ranked.
    const last = down[id] ? leftFor(r) : null;
    return {
      id, dealer: DEALER[id], url: SITE[id], price: r.price, miles: r.car.miles!, fee,
      feeFrom: id === "B" ? "Included in the price (the ad says so)" : fee != null ? "From car A's quote" : "Not in the listing yet",
      cost: r.cost, otd: otdNJ(r.price, fee ?? 0).total, feeKnown: fee != null, status,
      why: left?.why ?? (last ? `Its last check: ${last.why}` : null),
      stillOut: !!last,
      record: r.research?.verdict === "problem" ? r.research.headline : null,
    };
  };
  const cars = { A: car("A"), B: car("B") };
  const leader = (view.worth[0] ? (view.worth[0].r!.url === SITE.A ? "A" : "B") : null) as CarId | null;
  return { on, cars, leader, headline: headline(cars, leader, counts), run: runSentence(counts), counts, quotes: quotes.map((q) => ({ id: q.id, text: q.text, vehicle: q.vehicle, kind: q.kind, applied: q.applied, why: q.why })) };
}

function headline(cars: Record<CarId, CarView>, leader: CarId | null, counts: RunCounts): string {
  if (!leader) {
    if (counts.pages > 0 && counts.failed === counts.pages) {
      const out = (["A", "B"] as const).filter((id) => cars[id].stillOut);
      return out.length
        ? `No leader: neither dealer site could be read this run. Car ${out.join(" and car ")} ${out.length > 1 ? "are" : "is"} still out from ${out.length > 1 ? "their" : "its"} last check.`
        : "No leader: neither dealer site could be read, so this run says nothing about either car.";
    }
    return "No leader: neither car passes the checks.";
  }
  const x = cars[leader];
  const y = cars[leader === "A" ? "B" : "A"];
  if (y.status === "unread" && y.stillOut) return `Car ${x.id} leads: car ${y.id}'s site couldn't be read this run, and its last check still rules it out. Why: ${y.why!.replace(/^Its last check: /, "")}.`;
  if (y.status === "unread") return `Car ${x.id} leads only because it's the one car this run could read: car ${y.id} is unchecked, not ruled out.`;
  if (y.status === "left") {
    const cheaper = x.feeKnown && y.otd < x.otd ? `, even though it's about ${usd(x.otd - y.otd)} less out the door` : "";
    return `Car ${x.id} leads: car ${y.id} is left out${cheaper}. Why: ${y.why}.`;
  }
  if (!x.feeKnown) return `Car ${x.id} leads by asking price: ${usd(y.price - x.price)} less than car ${y.id}. Its dealer fee isn't known yet, so this can still change.`;
  const gap = y.otd - x.otd;
  const asks = x.price > y.price ? ` That's even though it asks ${usd(x.price - y.price)} more.` : "";
  return `Car ${x.id} leads: about ${usd(gap)} less out the door than car ${y.id}.${asks}`;
}

/** What one switch changed: one sentence, the evidence behind it, and one next action. */
export type Change = { event: ReplayEvent; undone: boolean; sentence: string; evidence: string[]; next: string | null };

export function changeOf(before: ReplayView, after: ReplayView, id: EventId): Change {
  const event = EVENTS.find((e) => e.id === id)!;
  const undone = before.on.includes(id) && !after.on.includes(id);
  const moved = before.leader !== after.leader;
  const lead = (l: CarId | null) => (l ? `car ${l}` : "no car");
  const sentence = moved ? `The leader changes from ${lead(before.leader)} to ${lead(after.leader)}. ${after.headline}` : `Nothing changes for the leader (${lead(after.leader)}). ${after.headline}`;
  const evidence: string[] = [];
  if (!undone) {
    if (id === "fee" || id === "other") {
      const q = after.quotes.find((x) => x.id === id)!;
      evidence.push(q.why);
      if (q.applied) evidence.push(`Car A: ${usd(after.cars.A.price)} + ${usd(after.cars.A.fee ?? 0)} fee = ${usd(after.cars.A.cost)}. Car B: ${usd(after.cars.B.cost)}, fees included.`);
      else evidence.push(`Car A stays at ${usd(after.cars.A.cost)}${after.cars.A.feeKnown ? "" : " before its fee"}.`);
    }
    if (id === "record" && after.cars.B.record) evidence.push(`Car B: ${after.cars.B.record}.`);
    if (id === "downA" || id === "downB") evidence.push(`The run: ${after.run}`);
  }
  // A car whose site failed but whose last check already left it out needs nothing new from the buyer.
  const failed = id === "downA" ? after.cars.A : id === "downB" ? after.cars.B : null;
  const next = failed?.stillOut ? `Nothing to do for car ${failed.id}: its last check already rules it out.` : event.next;
  return { event, undone, sentence: undone ? `Undone: “${event.label}”. ${sentence}` : sentence, evidence, next: undone ? null : next };
}
