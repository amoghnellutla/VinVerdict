/**
 * "Have a look" and what's under it (2026-12-30): the cars worth opening that aren't picks, each with its price, what's
 * good about it, what kept it out of Best so far and what VinVerdict does next. Its part of the board comes from the one
 * rule (./place) over the board's own decisions; nothing here judges a car. One row a car (by VIN), and every other offer
 * of it under that row with its own price and address. Since 2027-01-01 the cars that have a no-accident record and lack
 * something else, and the fair ones whose history nobody has confirmed, are listed in groups of their own (`Place.group`),
 * all in one order (./look-rank) that "Ask about your cars" and every other list of them use too (`inBoardOrder`). Pure.
 */
import { carName } from "@/lib/deal/market";
import { feeIsExact } from "@/lib/deal/fees";
import { mi, usd } from "@/lib/format";
import { aboutMiles } from "@/lib/geo/distance";
import type { Grouped } from "./best";
import { closedSite } from "./closed-pages";
import { evidenceRev, freeReport, type Decision } from "./eligibility";
import { carFill } from "@/lib/listing/paste";
import { placeSold, type DeepOption } from "./car-options";
import { inLookOrder, NEAR_EQUAL, nextLike, orderWords, pairWords, rankAll, type Ranked } from "./look-rank";
import { WHOLE, type HistoryCheck, type LookRow, type LookView, type OtherOffer, type RecordRow } from "./look-types";
import { sourceOf } from "./match";
import { asksTooMuch, cleanRecord, hasTitle, HIGH_MILES, LEAD_MILES, lastSeen, mpgOf, placeOf, strengthsOf, type Group, type Need, type Place, type PlaceCode, type Section } from "./place";
import { byCarKey, sameSeller, sellerMessage, sourceName, type Reviewed } from "./review";
import { listingKey, reportHref } from "./run-view";
import { holdsUntil } from "./until";

export type Target = { price: number; drop: number; text: string } | { withheld: string };
export type Where = (x: Grouped) => { place: string; away: number | null; /** What it costs at home, both ends; `high` null when a part of it isn't known. */ home: { low: number; high: number | null } | null };
export type LookInput = {
  /** Every offer as the board decided it. */
  decided: Grouped[];
  now: Date;
  /** Where a car is and how far (lib/searches/board-view `placeAndCost`), and its estimated cost at home, when known. */
  where: Where;
  /** The highest asking price the value rule would accept (./target). Asked only for a car that asks too much, the nearest to passing first. */
  target?: (x: Grouped) => Target | null;
  /** The offers the PC has in line for a check (lib/searches/recover), by address: "Check queued" is said of no other car. */
  queued?: ReadonlySet<string>;
  /** A car's paste and its deep check (./car-options `optionsOf`). */
  options?: (r: Reviewed) => { fill: string; deepLink: DeepOption | null };
  /** The cars the page already shows above this (`carNames`): a car is on it once, so they aren't listed here again. */
  above?: ReadonlySet<string>;
  /** "The next search is due about 1:48 PM", when known. */
  next?: string | null;
};

/** The parts of the board from the top. */
export const RANK: Record<Section, number> = { best: 0, look: 1, waiting: 2, investigating: 3, excluded: 4 };
const GROUP: Record<Group, number> = { pending: 0, unconfirmed: 1 };
/** Never "great" or "good": those are words for a deal, and this car isn't one yet. */
const PRICE = { great: "Under a typical price", good: "Under a typical price", fair: "Fair price", overpay: "Overpriced" } as const;
/** "Check these first": at most this many, and none with more miles than this. The deep-check line means the same cars (`LEAD_MILES` in ./place, `leadOffer` in ./deep-plan). */
export const FIRST = 10;
const n = (x: number) => x.toLocaleString("en-US");
const vinOf = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
const keyOf = (r: Reviewed) => vinOf(r) || listingKey(r.url).toUpperCase();
/** Every name a car goes by: its VIN, and each address it's listed at. Two rows that share one are the same car. */
export const carNames = (r: Pick<Reviewed, "vin" | "car" | "url" | "alsoOn">): string[] => [(r.vin ?? r.car.vin ?? "").toUpperCase(), ...[r.url, ...r.alsoOn.map((a) => a.url)].map((u) => listingKey(u).toUpperCase())].filter(Boolean);
const sentence = (t: string) => `${t.replace(/[.\s]+$/, "")}.`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

export type Placed = { x: Grouped; p: Place };

/** Which of a car's offers stands for it: on the board, and in its own report. */
export function offerOrder(a: { r: Reviewed; p: Place }, b: { r: Reviewed; p: Place }): number {
  const group = ({ p }: { p: Place }) => (p.group ? GROUP[p.group] : 2);
  const current = ({ p }: { p: Place }) => (p.group && p.needs.some((q) => q.code === "not-confirmed") ? 1 : 0);
  return RANK[a.p.section] - RANK[b.p.section] || group(a) - group(b) || current(a) - current(b) || a.r.price - b.r.price || byCarKey(a.r, b.r) || (a.r.url < b.r.url ? -1 : 1);
}

/** Each car's offers together, the one that says the most for it first, then the cheapest. */
export function byCar(decided: Grouped[], now: Date): Placed[][] {
  const cars = new Map<string, Placed[]>();
  const seen = new Set<string>();
  for (const x of decided) {
    // One listing two searches hold is one offer.
    const id = `${keyOf(x.r)}|${listingKey(x.r.url)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const k = keyOf(x.r);
    cars.set(k, [...(cars.get(k) ?? []), { x, p: placeOf(x, now) }]);
  }
  return [...cars.values()].map((o) => o.sort((a, b) => offerOrder({ r: a.x.r, p: a.p }, { r: b.x.r, p: b.p })));
}

/** Every car in the board's order: Best so far, Have a look, the two small groups, the price watch, the rest. Within a part, ./look-rank. */
export type Ordered = { offers: Placed[]; rank: Ranked; /** One of "Check these first": the front of the unconfirmed ones, and only while nothing is verified. */ first?: boolean };
export function inBoardOrder(decided: Grouped[], now: Date, where: Where): Ordered[] {
  // One page asks twice: for the board, and for the questions about it.
  const had = last.get(decided);
  if (had && had.now === now && had.where === where) return had.out;
  const out = orderOf(decided, now, where);
  last.set(decided, { now, where, out });
  return out;
}
const last = new WeakMap<Grouped[], { now: Date; where: Where; out: Ordered[] }>();
function orderOf(decided: Grouped[], now: Date, where: Where): Ordered[] {
  const cars = byCar(decided, now);
  const part = ({ p }: Placed) => (p.section === "best" ? 0 : p.section === "look" ? 1 : p.group ? 2 + GROUP[p.group] : p.section === "waiting" ? 4 : p.section === "investigating" ? 5 : 6);
  const listed = (c: Placed) => part(c) > 0 && part(c) < 5;
  const ranks = rankAll(cars.map(([c]) => ({ x: c.x, key: keyOf(c.x.r), name: carName(c.x.r.car) || "This car", home: listed(c) ? where(c.x).home?.high ?? null : null, brief: !listed(c) })), now);
  const parts: Ordered[][] = [[], [], [], [], [], [], []];
  cars.forEach((offers, k) => parts[part(offers[0])].push({ offers, rank: ranks[k] }));
  // Best so far keeps its own order, and the last two are only ever searched or counted.
  const [look, pending, unconfirmed, waiting] = parts.slice(1, 5).map(inLookOrder);
  const first = look.length ? [] : firstOnes(unconfirmed);
  return [parts[0], look, pending, first.map((c) => ({ ...c, first: true })), unconfirmed.filter((c) => !first.includes(c)), waiting, parts[5], parts[6]].flat();
}

const mpgWords = (m: { low: number; high: number } | null) => (m ? `${m.low === m.high ? m.low : `${m.low} to ${m.high}`} MPG` : null);

/** The price with every charge known to come on top; a state's limit is only the most a dealer may add. */
export function moneyWords(r: Reviewed, charges: number): string {
  const fee = r.car.feesIncluded ? 0 : r.car.fee?.amount ?? 0;
  const more = r.car.feesIncluded ? charges : charges + fee || r.cost - r.price;
  return more > 0 ? `${usd(r.price)} + ${fee && r.car.fee?.source === "cap" ? "up to " : ""}${usd(more)} fees` : usd(r.price);
}

/** What it costs before taxes: one figure when every charge is stated, and never one when a charge isn't. */
export function subtotal(r: Reviewed, charges: number): { text: string; note: string } {
  const fee = r.car.fee;
  const none = r.car.seller === "private" || r.car.feesIncluded === true || fee?.source === "included";
  if (none) return { text: usd(r.price + charges), note: "before taxes and registration" };
  if (fee?.amount != null && feeIsExact(fee)) return { text: usd(r.price + charges + fee.amount), note: "before taxes and registration" };
  if (fee?.source === "cap" && fee.amount != null) return { text: `${usd(r.price + charges)} to ${usd(r.price + charges + fee.amount)}`, note: "before taxes and registration" };
  return { text: usd(r.price + charges), note: "plus a dealer fee nobody has stated" };
}

/** Whether anyone has looked for its accident record, and only what's true: "queued" needs a job that exists. */
function checkOf(c: Placed, queued: ReadonlySet<string> | undefined): HistoryCheck {
  const { r, deep } = c.x;
  if (deep || ["stale", "unavailable"].includes(c.x.decision.accident.state)) return "done";
  return queued && [r.url, ...r.alsoOn.map((a) => a.url)].some((u) => queued.has(listingKey(u))) ? "queued" : "needed";
}
const historyWords = ({ x }: Placed, check: HistoryCheck): string =>
  x.decision.accident.state === "stale" ? "Its report is too old" : x.decision.accident.state === "none" ? "Only your own check says no accidents"
    : check === "done" ? (x.deep ? `Checked ${day(x.deep.at)}, ${x.deep.done?.pageRead === true ? "no accident record found" : "its page couldn't be read"}` : "No accident record found") : check === "queued" ? "Check queued" : "Check needed";

/** The row's one line: its price, its title, and the thing most worth knowing before opening it. */
function wordsOf(c: Placed, check: HistoryCheck | null): LookRow["words"] {
  const { x, p } = c;
  const { r, decision: d } = x;
  const noSaving = d.gates?.some((g) => g.id === "value" && g.state === "fail");
  const price: LookRow["words"][number] = r.notPrice ? { text: NO_PRICE, tone: "warn" } : p.section === "waiting" || asksTooMuch(r, d) ? { text: PRICE.overpay, tone: "warn" } : noSaving ? { text: "No saving at this price", tone: "plain" }
    : d.price.held ? { text: "Two prices for it", tone: "warn" } : { text: r.tier && r.typical != null ? PRICE[r.tier === "overpay" ? "fair" : r.tier] : "Price uncertain", tone: "plain" };
  const title: LookRow["words"][number] = { text: d.title.state === "seller" ? "Seller says clean title" : hasTitle(d) ? "Title documented" : "Title not documented", tone: hasTitle(d) ? "good" : "plain" };
  const clean: LookRow["words"][number] = { text: "No accidents reported", tone: "good" };
  const first = p.needs.find((q) => q.code !== "overpriced");
  if (p.group === "unconfirmed") return [{ text: UNCONFIRMED, tone: "warn" }, { text: historyWords(c, check ?? "needed"), tone: "plain" }, price];
  if (p.group === "pending") return [clean, ...(first ? [{ text: first.text, tone: "warn" as const }] : []), price];
  if (p.section === "look") return [clean, title, price];
  return [price, title, cleanRecord(d) ? clean : { text: UNCONFIRMED, tone: "warn" }];
}
export const UNCONFIRMED = "History unconfirmed";
const NO_PRICE = "Price not stated";

const list = (xs: string[]) => xs.map(sentence).join(" ");
const unique = (xs: string[]) => xs.filter((t, k) => xs.indexOf(t) === k);

/** What settles an unconfirmed history soonest. No free site shows a dated one to an automated visitor, so it's his to open. */
const hisStep = (free: LookRow["free"], closed: string | null): string =>
  free ? `Open its ${free.label} and add what it says here: the car moves by itself` : closed ? `${closed} keeps this page closed to automatic checks: open it yourself, and add the history report here` : "Ask the seller for its Carfax or AutoCheck and add it here: the car moves by itself";

/** What's on file about it, each with its source and date. */
function recordOf(c: Placed, at: ReturnType<Where>): string[] {
  const { r, decision: d } = c.x;
  const share = r.tier && r.typical && !d.price.held ? r.below ?? 0 : null;
  return [
    ...(c.p.group === "unconfirmed" && d.accident.state !== "stale" ? [] : [d.accident.text]), d.title.text,
    r.perYear != null ? `About ${mi(Math.round(r.perYear / 100) * 100)} a year since its model year` : null,
    r.notPrice ? `Its ad shows ${usd(r.price)}. ${r.notPrice.about ? `Cars like it ask about ${usd(r.notPrice.about)}, so` : "For its age"} that can't be its price: it may be a down payment` : d.price.held ? d.price.note : share == null ? "Too few similar cars to say what's typical" : `Similar cars are advertised around ${usd(near(r.typical!))}; it's ${Math.abs(share) < 50 ? "about the same" : `${usd(near(Math.abs(share)))} ${share > 0 ? "under" : "over"}`}. Advertised prices, not sales`,
    at.home?.high != null && !r.notPrice ? `At home it comes to about ${usd(at.home.low)} to ${usd(at.home.high)}, with tax, registration and the trip` : null,
  ].filter((t): t is string => !!t);
}
const near = (v: number) => Math.round(v / 50) * 50;

function answersOf(c: Placed, good: string[], target: Target | null, next: string | null, at: ReturnType<Where>, order: string | null, his: string | null): LookRow["answers"] {
  const { x, p } = c;
  const missed = p.needs.length ? unique(p.needs.map((q) => q.text)).slice(0, p.group ? 4 : 3) : [x.decision.reason];
  // What VinVerdict does by itself comes first; something only he or the seller can settle is said when nothing else is left.
  const every = unique(p.needs.map((q) => q.next).filter((t): t is string => !!t));
  const own = every.filter((t) => !/^(?:Ask|Open|Settle|Attach|Compare|Wait|Look|Get|Have|Check)\b/.test(t));
  const steps = [...(his ? [his] : []), ...(own.length ? own : every.slice(0, 1))].slice(0, 2);
  // A target has its own line on the open row; without one, why there is none.
  const price = target && "withheld" in target ? `No target price: ${target.withheld}` : null;
  return [
    ...(good.length ? [{ q: "Why it stands out", a: list(good.slice(0, 3)) }] : []),
    { q: p.group ? "What's still missing" : "Why it missed Best", a: list([...missed, ...(price ? [price] : [])]) },
    { q: "What's on record", a: list(recordOf(c, at)) },
    ...(order ? [{ q: "Why this order?", a: order }] : []),
    { q: "What happens next", a: list([...(steps.length ? steps : ["It's judged again on every search"]), ...(next ? [next] : [])]) },
  ];
}

/** The dealer's own report link for this car, from any of its offers. A link that names another VIN is another car's. */
export function reportOf(offers: Placed[]): LookRow["free"] {
  const own = vinOf(offers[0].x.r);
  for (const r of offers.flatMap((o) => [o.x.r, ...(o.x.r.merged ?? [])])) {
    const f = freeReport(r);
    const named = f?.url.toUpperCase().match(/(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/g)?.filter((t) => /\d/.test(t) && /[A-Z]/.test(t)) ?? [];
    if (f && (!own || !named.length || named.includes(own))) return f;
  }
  return null;
}

/** How much more it costs than the price rule allows, in the figures its row was judged on: the smallest is the nearest to passing. */
function overBy(r: Reviewed): number {
  const m = r.buyer?.money;
  if (r.buyer) return m?.delivered.high != null && m.comps.q1 != null ? m.delivered.high - m.comps.q1 : Infinity;
  return r.cuts?.length ? r.cost - r.cuts.at(-1)! : Infinity;
}

/** `said`: what its place in the list says about it, worked out from the cars around it. */
function rowOf({ offers, rank }: Ordered, i: LookInput, aim: Target | null, said: { why: string | null; order: string | null; first: boolean; whole: boolean }): LookRow {
  const c = offers[0];
  const { r, decision: d } = c.x;
  const at = i.where(c.x);
  const rated = mpgOf(r);
  const mpg = rated?.low ?? null;
  const seen = lastSeen(c.x, i.now);
  // Two sites ask different prices for it: nothing is said about its price until that's settled.
  const good = strengthsOf(d.price.held ? { ...r, tier: null, typical: null, below: null } : r, { away: at.away });
  const report = reportHref(r);
  const check = c.p.group === "unconfirmed" ? checkOf(c, i.queued) : null;
  const free = reportOf(offers);
  const sum = r.notPrice ? { text: NO_PRICE, note: `the ad shows ${usd(r.price)}` } : subtotal(r, d.price.charges);
  const opts = i.options?.(r);
  const sold = placeSold(r.car);
  const answers = answersOf(c, good, aim, i.next ?? null, at, said.order, c.p.group === "unconfirmed" ? hisStep(free, closedSite(r.url)) : null);
  const others = [
    ...offers.slice(1).map(({ x: o, p }): OtherOffer => ({ url: o.r.url, site: sourceName(o.r), money: usd(o.r.price), note: p.section === c.p.section ? (sameSeller(r, o.r) ? null : "Another seller") : p.needs[0]?.text ?? o.decision.reason })),
    ...r.alsoOn.map((a): OtherOffer => ({ url: a.url, site: sourceName({ source: a.source, car: r.car }), money: usd(a.price), note: null })),
  ].filter((o, k, all) => listingKey(o.url) !== listingKey(r.url) && all.findIndex((y) => listingKey(y.url) === listingKey(o.url)) === k);
  // The listing he pinned keeps its own price: another one's lower price isn't a drop.
  const pinned = [r, ...(r.merged ?? []), ...offers.slice(1).flatMap((o) => [o.x.r, ...(o.x.r.merged ?? [])])].find((y) => !!y.track?.watch) ?? null;
  const eye = pinned?.track?.watch ?? null;
  const moved = eye ? eye.price - pinned!.price : 0;
  return {
    key: keyOf(r), section: c.p.section, group: c.p.group, unpriced: rank.score == null && !rank.high, high: rank.high, noPrice: !!r.notPrice, first: said.first, check, name: rank.name, price: r.price, total: sum.text, totalNote: sum.note, money: r.notPrice ? sum.text : moneyWords(r, d.price.charges),
    facts: [r.car.miles != null ? mi(r.car.miles) : "Miles not stated", mpgWords(rated), [at.place ? `Sold in ${at.place}` : "Location not stated", at.away != null ? `${aboutMiles(at.away)} away` : null].filter(Boolean).join(", ") || null].filter((t): t is string => !!t),
    words: wordsOf(c, check), why: said.why ?? (good[0] ? sentence(good[0]) : null), answers: said.whole ? answers : answers.filter((x) => x.q === "What's still missing" || x.q === "Why it missed Best"), brief: !said.whole,
    fill: said.whole && opts ? opts.fill : carFill({ name: rank.name, price: r.notPrice ? null : r.price, miles: r.car.miles, vin: vinOf(r) || null, place: sold, url: r.url }), deep: opts?.deepLink ?? null,
    free, attach: `${report}#paste`, ask: said.whole && !free && c.p.group ? sellerMessage(r, [], () => null) : null, closed: closedSite(r.url),
    url: r.url, site: siteOf(r), others, report, pdf: `${report}&print=quick`,
    seenAt: seen.at, priceAt: seen.price,
    until: c.p.group === "unconfirmed" ? new Date(i.now.getTime() + 72 * 3_600_000).toISOString() : holdsUntil(i.now, (t) => { const p = placeOf(c.x, t); return p.section === c.p.section && p.group === c.p.group; }, 72),
    target: aim && "price" in aim ? { price: aim.price, text: aim.text } : null,
    watch: eye ? { at: eye.at, text: `Watching since ${day(eye.at)}: ${moved === 0 ? "same price" : `${usd(Math.abs(moved))} ${moved > 0 ? "lower" : "higher"} now`}${listingKey(pinned!.url) === listingKey(r.url) ? "" : ` on ${sourceName(pinned!)}`}` } : null,
    id: pinned?.id ?? r.id,
    sort: { rank: 0, price: r.price, cost: r.notPrice ? null : rank.cost, home: at.away, delivered: r.notPrice ? null : at.home?.high ?? null, miles: r.car.miles || null, mpg, found: r.firstSeen },
    cleanHistory: cleanRecord(d.behind ? { ...d, ...d.behind } : d), privateSeller: r.car.seller === "private", titled: c.p.titled,
    rev: evidenceRev(r, d),
  };
}

/** Why a car isn't shown, in the words of a count: each car once, by what decides it first. */
const WHY: Partial<Record<PlaceCode, { text: string; kind: "missing" | "failed" | "ruled-out" }>> = {
  title: { text: "No record of its title", kind: "missing" }, vin: { text: "No VIN, or it isn't matched yet", kind: "missing" }, miles: { text: "Miles not stated", kind: "missing" },
  fees: { text: "The dealer's fee isn't stated", kind: "missing" }, research: { text: "Waiting for its deep check", kind: "missing" }, spec: { text: "Its version isn't settled", kind: "missing" },
  "accidents-open": { text: "No dated accident record", kind: "missing" }, "price-unknown": { text: "Too few similar cars to judge its price", kind: "missing" }, "deep-open": { text: "Its deep check isn't finished", kind: "missing" }, "price-open": { text: "Its price isn't settled", kind: "missing" }, conflict: { text: "Records disagree about it", kind: "missing" }, lien: { text: "A lien on its title", kind: "missing" },
  link: { text: "No link to its own page", kind: "failed" }, "not-confirmed": { text: "Not seen again lately", kind: "failed" }, listing: { text: "Its listing couldn't be checked", kind: "failed" }, "records-unread": { text: "Saved listings couldn't be read", kind: "failed" },
  review: { text: "Something in it needs review", kind: "ruled-out" }, "taken-down": { text: "Taken down", kind: "ruled-out" }, damage: { text: "Its ad admits damage", kind: "ruled-out" }, service: { text: "Its service records have a gap", kind: "ruled-out" }, use: { text: "Rental, fleet or taxi use", kind: "ruled-out" }, owners: { text: "Too many owners", kind: "ruled-out" }, auction: { text: "Sold at auction before", kind: "ruled-out" },
};
const FAILED: Record<string, string> = { "outside-search": "Outside your limits", passed: "You said Not interested", branded: "Branded title", "accident-rule": "Accident or damage reported", "deep-skip": "Its deep check says skip", "policy-fail": "Breaks one of your rules" };
function blockerOf({ x, p }: Placed): { text: string; kind: "missing" | "failed" | "ruled-out" } {
  const code = p.needs[0]?.code;
  if (code === "hard-fail") return { text: x.decision.accident.state === "reported" ? FAILED["accident-rule"] : FAILED[x.decision.code] ?? "A serious warning", kind: "ruled-out" };
  if (code === "title" && x.decision.title.state === "summary") return { text: "Its listing's summary says clean title, but your rules need the full report", kind: "missing" };
  return (code && WHY[code]) || { text: "Still being checked", kind: "missing" };
}

/** Where a car with a no-accident record is now, in words: every one of them has an answer. */
function recordRow({ offers, rank }: Ordered): RecordRow {
  const { x, p } = offers[0];
  const where = p.section === "look" && rank.high ? "Higher mileage" : p.group ? GROUP_NAME[p.group] : p.section === "investigating" ? (p.apart ? "Held: records disagree" : "Held for review") : SECTION_NAME[p.section];
  return {
    key: rank.key, name: rank.name, miles: rank.miles != null ? mi(rank.miles) : "Miles not stated", total: subtotal(x.r, x.decision.price.charges).text, where,
    why: p.needs[0]?.text ?? (p.section === "best" ? "It passed every check" : "Nothing is missing"), section: p.section, record: x.decision.accident.text, report: reportHref(x.r), url: x.r.url, site: siteOf(x.r),
  };
}
const siteOf = (r: Reviewed) => (/^(?:facebook|craigslist|web)$/.test(r.source) ? sourceName(r) : sourceOf(r.url));
const behind = (d: Decision): Decision => (d.behind ? { ...d, ...d.behind } : d);

/** "Check these first": the unconfirmed cars most worth five minutes, in the same order; among near-equals, one whose report is a tap away. */
function firstOnes(unconfirmed: Ordered[]): Ordered[] {
  const left = unconfirmed.filter(({ rank, offers: [{ x, p }] }) => !x.r.notPrice && rank.miles != null && rank.miles <= LEAD_MILES && rank.score != null && !(rank.tier & 2) && !x.decision.price.held && !p.needs.some((q) => q.code === "link") && !!vinOf(x.r));
  const out: Ordered[] = [];
  while (left.length && out.length < FIRST) {
    const top = left[0].rank;
    const k = left.findIndex((c) => c.rank.tier === top.tier && c.rank.score! >= top.score! - NEAR_EQUAL && !!reportOf(c.offers));
    out.push(...left.splice(Math.max(0, k), 1));
  }
  return out;
}

/** Without the cars in `above`: every offer of one goes with it, whichever of its addresses or VIN was the one shown. */
function notAbove(decided: Grouped[], above: ReadonlySet<string>): Grouped[] {
  const gone = new Set(decided.filter((x) => carNames(x.r).some((k) => above.has(k))).map((x) => keyOf(x.r)));
  return decided.filter((x) => !gone.has(keyOf(x.r)));
}

export function lookView(i: LookInput): LookView {
  const cars = inBoardOrder(i.decided, i.now, i.where);
  const listed = i.above?.size ? inBoardOrder(notAbove(i.decided, i.above), i.now, i.where) : cars;
  const counts: Record<Section, number> = { best: 0, look: 0, waiting: 0, investigating: 0, excluded: 0 };
  const groups: LookView["groups"] = { pending: 0, unconfirmed: 0, checked: 0, queued: 0, needed: 0, apart: 0, risky: 0 };
  const why = new Map<string, LookView["blockers"][number]>();
  const left = new Map<string, string>();
  let saidClean = 0;
  for (const { offers: c, rank } of cars) {
    const { x, p } = c[0];
    counts[p.section]++;
    if (p.apart) groups.apart++;
    if (p.section === "investigating" && !p.group && !p.apart && x.r.titleRisk && !x.r.maybeSold) groups.risky++;
    if (p.titleSaid && p.section === "investigating") saidClean++;
    if (p.section !== "investigating" && p.section !== "excluded") continue;
    const b = blockerOf(c[0]);
    why.set(b.text, { ...b, n: (why.get(b.text)?.n ?? 0) + 1 });
    // Said when a car leaves while he reads it: kept for the ones that could have been on the page.
    if (!p.group && (p.titled || x.deep || cleanRecord(behind(x.decision)) || (x.r.tier && x.r.tier !== "overpay" && rank.miles != null && rank.miles <= LEAD_MILES))) left.set(rank.key, p.needs[0]?.text ?? x.decision.reason);
  }
  for (const { offers: [c] } of listed) {
    if (c.p.group) groups[c.p.group]++;
    if (c.p.group === "unconfirmed") groups[({ done: "checked", queued: "queued", needed: "needed" } as const)[checkOf(c, i.queued)]]++;
  }
  const of = (f: (p: Place) => boolean) => listed.filter((c) => f(c.offers[0].p));
  // A target says what its price would have to be, so it's only for one whose price is what's wrong. Few are worked out a
  // page, so the nearest are asked for first.
  const watch = of((p) => p.section === "waiting");
  const dear = i.target ? watch.map((c) => c.offers[0].x).sort((a, b) => { const [p, q] = [overBy(a.r), overBy(b.r)]; return p === q ? 0 : p - q; }) : [];
  const aims = new Map(dear.map((x) => [x, i.target!(x)]));
  const unconfirmed = of((p) => p.group === "unconfirmed");
  const rowsOf = (xs: Ordered[]) => xs.map((c, k) => {
    const pair = nextLike(xs, k);
    return rowOf(c, i, aims.get(c.offers[0].x) ?? null, { why: pair && pairWords(c.rank, pair.rank), order: xs.length > 1 ? orderWords(xs, k, !!reportOf(c.offers)) : null, first: c.first === true, whole: k < WHOLE });
  });
  // The ones waiting for a better price: a documented history first, then the nearest to its target, the ones without a target last.
  const gap = (r: LookRow) => (r.target ? r.price - r.target.price : Infinity);
  const waiting = rowsOf(watch).map((r) => ({ ...r, answers: r.answers.filter((a) => a.q !== "Why this order?") }))
    .sort((a, b) => Number(b.cleanHistory) - Number(a.cleanHistory) || (gap(a) === gap(b) ? 0 : gap(a) - gap(b)));
  const all = [...rowsOf(of((p) => p.section === "look")), ...rowsOf(of((p) => p.group === "pending")), ...rowsOf(unconfirmed), ...waiting];
  return {
    rows: all.map((r, k) => ({ ...r, sort: { ...r.sort, rank: k } })), counts, groups, highMiles: HIGH_MILES,
    records: cars.filter((c) => cleanRecord(behind(c.offers[0].x.decision))).map(recordRow),
    blockers: [...why.values()].sort((a, b) => b.n - a.n || (a.text < b.text ? -1 : 1)), left: Object.fromEntries(left), saidClean, next: i.next ?? null, builtAt: i.now.toISOString(),
  };
}

/** His own searches' cars, then the ones only a nationwide search (`wide`) found: each car whole, with every offer of its VIN. */
export function ownAndNation(decided: Grouped[], wide: ReadonlySet<number>): [Grouped[], Grouped[]] {
  const mine = new Set(decided.filter((x) => !wide.has(x.search.id)).flatMap((x) => carNames(x.r)));
  const keys = new Set(decided.filter((x) => carNames(x.r).some((k) => mine.has(k))).map((x) => keyOf(x.r)));
  return [decided.filter((x) => keys.has(keyOf(x.r))), decided.filter((x) => !keys.has(keyOf(x.r)))];
}

/** What the board says in one line when nothing passed every check: only real counts, and never a car made to look like one. */
export function emptyBest(v: Pick<LookView, "counts">): string {
  const k = v.counts.look;
  return k ? `No verified bargains yet. ${n(k)} car${k === 1 ? " with no accidents reported is" : "s with no accidents reported are"} worth comparing below.` : "No verified bargains yet.";
}

/** The same status in a car's own report: its part of the board and why, in a sentence. */
export const SECTION_NAME: Record<Section, string> = { best: "Best so far", look: "Have a look", waiting: "Waiting for a better price", investigating: "Still investigating", excluded: "Excluded" };
export const GROUP_NAME: Record<Group, string> = { pending: "No accidents reported, other checks pending", unconfirmed: UNCONFIRMED };
/** The words for where a car is: its group's when it has one. */
export const placeName = (p: Pick<Place, "section" | "group">): string => (p.group ? GROUP_NAME[p.group] : SECTION_NAME[p.section]);
export function statusWords(p: Pick<Place, "section" | "group"> & { needs: Pick<Need, "text">[] }): string {
  return p.section === "best" ? "Best so far: it passed every check." : `${placeName(p)}${p.needs[0] ? `: ${sentence(p.needs[0].text)}` : "."}`;
}
