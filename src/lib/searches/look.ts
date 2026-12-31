/**
 * "Have a look" and what's under it (2026-12-30): the cars worth opening that aren't picks, each with its price, what's
 * good about it, what kept it out of Best so far and what VinVerdict does next. Its part of the board comes from the one
 * rule (./place) over the board's own decisions; nothing here judges a car. One row a car (by VIN), and every other offer
 * of it under that row with its own price and address. Pure.
 */
import { carName } from "@/lib/deal/market";
import { mi, usd } from "@/lib/format";
import { aboutMiles } from "@/lib/geo/distance";
import type { Grouped } from "./best";
import { evidenceRev } from "./eligibility";
import type { LookRow, LookView, OtherOffer } from "./look-types";
import { sourceOf } from "./match";
import { asksTooMuch, hasTitle, lastSeen, mpgOf, placeOf, strengthsOf, type Need, type Place, type PlaceCode, type Section } from "./place";
import { byCarKey, sameSeller, sourceName, type Reviewed } from "./review";
import { listingKey, reportHref } from "./run-view";
import { holdsUntil } from "./until";

export type Target = { price: number; drop: number; text: string } | { withheld: string };
export type LookInput = {
  /** Every offer as the board decided it. */
  decided: Grouped[];
  now: Date;
  /** Where a car is and how far (lib/searches/board-view `placeAndCost`), and its estimated cost at home, when known. */
  where: (x: Grouped) => { place: string; away: number | null; delivered: number | null };
  /** The highest asking price the value rule would accept (./target). Asked only for a car that asks too much, the nearest to passing first. */
  target?: (x: Grouped) => Target | null;
  /** The buyer policy's own order among cars with the same evidence (lib/profile/pick-order); left out: price, then use. */
  order?: (xs: Grouped[]) => Grouped[];
  /** "The next search is due about 1:48 PM", when known. */
  next?: string | null;
};

/** The parts of the board from the top. */
export const RANK: Record<Section, number> = { best: 0, look: 1, waiting: 2, investigating: 3, excluded: 4 };
const TIER = { great: 0, good: 1, fair: 2, overpay: 3 } as const;
/** Never "great" or "good": those are words for a deal, and this car isn't one yet. */
const PRICE = { great: "Under a typical price", good: "Under a typical price", fair: "Fair price", overpay: "Overpriced" } as const;
const n = (x: number) => x.toLocaleString("en-US");
const vinOf = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
const keyOf = (r: Reviewed) => vinOf(r) || listingKey(r.url).toUpperCase();
const sentence = (t: string) => `${t.replace(/[.\s]+$/, "")}.`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

export type Placed = { x: Grouped; p: Place };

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
  return [...cars.values()].map((o) => o.sort((a, b) => RANK[a.p.section] - RANK[b.p.section] || a.x.r.price - b.x.r.price || byCarKey(a.x.r, b.x.r) || (a.x.r.url < b.x.r.url ? -1 : 1)));
}

const mpgWords = (m: { low: number; high: number } | null) => (m ? `${m.low === m.high ? m.low : `${m.low} to ${m.high}`} MPG` : null);

/** The price with every charge known to come on top; a state's limit is only the most a dealer may add. */
export function moneyWords(r: Reviewed, charges: number): string {
  const fee = r.car.feesIncluded ? 0 : r.car.fee?.amount ?? 0;
  const more = r.car.feesIncluded ? charges : charges + fee || r.cost - r.price;
  return more > 0 ? `${usd(r.price)} + ${fee && r.car.fee?.source === "cap" ? "up to " : ""}${usd(more)} fees` : usd(r.price);
}

/** The row's one line: its price, its title, and the thing most worth knowing before opening it. */
function wordsOf({ x, p }: Placed): LookRow["words"] {
  const { r, decision: d } = x;
  const first = p.needs.find((q) => q.code !== "overpriced");
  const noSaving = d.gates?.some((g) => g.id === "value" && g.state === "fail");
  return [
    p.section === "waiting" || asksTooMuch(r, d) ? { text: PRICE.overpay, tone: "warn" } : noSaving ? { text: "No saving at this price", tone: "plain" } : { text: r.tier && r.typical != null ? PRICE[r.tier === "overpay" ? "fair" : r.tier] : "Price uncertain", tone: "plain" },
    { text: d.title.state === "seller" ? "Seller says clean title" : hasTitle(d) ? "Title documented" : "Title not documented", tone: hasTitle(d) ? "good" : "plain" },
    ...(first ? [{ text: first.text, tone: "warn" as const }] : d.accident.state === "none" ? [{ text: "No accidents reported", tone: "good" as const }] : []),
  ];
}

const list = (xs: string[]) => xs.map(sentence).join(" ");
const unique = (xs: string[]) => xs.filter((t, k) => xs.indexOf(t) === k);

function answersOf(c: Placed, good: string[], target: Target | null, next: string | null): LookRow["answers"] {
  const { x, p } = c;
  const missed = p.needs.length ? unique(p.needs.map((q) => q.text)).slice(0, 3) : [x.decision.reason];
  // What VinVerdict does by itself comes first; something only he or the seller can settle is said when nothing else is left.
  const every = unique(p.needs.map((q) => q.next).filter((t): t is string => !!t));
  const own = every.filter((t) => !/^(?:Ask|Open|Settle|Attach|Compare|Wait|Look|Get|Have)\b/.test(t));
  const steps = (own.length ? own : every.slice(0, 1)).slice(0, 2);
  // A target has its own line on the open row; without one, why there is none.
  const price = target && "withheld" in target ? `No target price: ${target.withheld}` : null;
  return [
    { q: "Why it stands out", a: good.length ? list(good.slice(0, 3)) : "Its clean title is on record." },
    { q: "Why it missed Best", a: list([...missed, ...(price ? [price] : [])]) },
    { q: "What happens next", a: list([...(steps.length ? steps : ["It's judged again on every search"]), ...(next ? [next] : [])]) },
  ];
}

/** How much more it costs than the price rule allows, in the figures its row was judged on: the smallest is the nearest to passing. */
function overBy(r: Reviewed): number {
  const m = r.buyer?.money;
  if (r.buyer) return m?.delivered.high != null && m.comps.q1 != null ? m.delivered.high - m.comps.q1 : Infinity;
  return r.cuts?.length ? r.cost - r.cuts.at(-1)! : Infinity;
}

function rowOf(offers: Placed[], i: LookInput, aim: Target | null): LookRow {
  const c = offers[0];
  const { r, decision: d } = c.x;
  const at = i.where(c.x);
  const rated = mpgOf(r);
  const mpg = rated?.low ?? null;
  const seen = lastSeen(c.x, i.now);
  const good = strengthsOf(r, { away: at.away });
  const report = reportHref(r);
  const others = [
    ...offers.slice(1).map(({ x: o, p }): OtherOffer => ({ url: o.r.url, site: sourceName(o.r), money: usd(o.r.price), note: p.section === c.p.section ? (sameSeller(r, o.r) ? null : "Another seller") : p.needs[0]?.text ?? o.decision.reason })),
    ...r.alsoOn.map((a): OtherOffer => ({ url: a.url, site: sourceName({ source: a.source, car: r.car }), money: usd(a.price), note: null })),
  ].filter((o, k, all) => listingKey(o.url) !== listingKey(r.url) && all.findIndex((y) => listingKey(y.url) === listingKey(o.url)) === k);
  // The listing he pinned keeps its own price: another one's lower price isn't a drop.
  const pinned = [r, ...(r.merged ?? []), ...offers.slice(1).flatMap((o) => [o.x.r, ...(o.x.r.merged ?? [])])].find((y) => !!y.track?.watch) ?? null;
  const eye = pinned?.track?.watch ?? null;
  const moved = eye ? eye.price - pinned!.price : 0;
  return {
    key: keyOf(r), section: c.p.section, name: carName(r.car) || "This car", price: r.price, money: moneyWords(r, d.price.charges),
    facts: [r.car.miles != null ? mi(r.car.miles) : "Miles not stated", mpgWords(rated), [at.place || null, at.away != null ? `${aboutMiles(at.away)} away` : null].filter(Boolean).join(", ") || null].filter((t): t is string => !!t),
    words: wordsOf(c), answers: answersOf(c, good, aim, i.next ?? null),
    url: r.url, site: /^(?:facebook|craigslist|web)$/.test(r.source) ? sourceName(r) : sourceOf(r.url), others, report, pdf: `${report}&print=quick`,
    seenAt: seen.at, priceAt: seen.price,
    until: holdsUntil(i.now, (t) => placeOf(c.x, t).section === c.p.section, 72),
    target: aim && "price" in aim ? { price: aim.price, text: aim.text } : null,
    watch: eye ? { at: eye.at, text: `Watching since ${day(eye.at)}: ${moved === 0 ? "same price" : `${usd(Math.abs(moved))} ${moved > 0 ? "lower" : "higher"} now`}${listingKey(pinned!.url) === listingKey(r.url) ? "" : ` on ${sourceName(pinned!)}`}` } : null,
    id: pinned?.id ?? r.id,
    sort: { rank: 0, price: r.price, home: at.away, delivered: at.delivered, miles: r.car.miles ?? null, mpg, found: r.firstSeen },
    cleanHistory: d.accident.state === "none" && d.accident.providers.length > 0, privateSeller: r.car.seller === "private", titled: c.p.titled,
    rev: evidenceRev(r, d),
  };
}

/** Why a car isn't shown, in the words of a count: each car once, by what decides it first. */
const WHY: Partial<Record<PlaceCode, { text: string; kind: "missing" | "failed" | "ruled-out" }>> = {
  title: { text: "No record of its title", kind: "missing" }, vin: { text: "No VIN, or it isn't matched yet", kind: "missing" }, miles: { text: "Miles not stated", kind: "missing" },
  fees: { text: "The dealer's fee isn't stated", kind: "missing" }, research: { text: "Waiting for its deep check", kind: "missing" }, spec: { text: "Its version isn't settled", kind: "missing" },
  "no-strength": { text: "Nothing stands out about it", kind: "missing" }, "price-open": { text: "Its price isn't settled", kind: "missing" }, conflict: { text: "Records disagree about it", kind: "missing" }, lien: { text: "A lien on its title", kind: "missing" },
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

export function lookView(i: LookInput): LookView {
  const cars = byCar(i.decided, i.now);
  const counts: Record<Section, number> = { best: 0, look: 0, waiting: 0, investigating: 0, excluded: 0 };
  const why = new Map<string, LookView["blockers"][number]>();
  const left = new Map<string, string>();
  let saidClean = 0;
  for (const c of cars) {
    const { x, p } = c[0];
    counts[p.section]++;
    if (p.titleSaid && p.section === "investigating") saidClean++;
    if (p.section !== "investigating" && p.section !== "excluded") continue;
    const b = blockerOf(c[0]);
    why.set(b.text, { ...b, n: (why.get(b.text)?.n ?? 0) + 1 });
    // Said when a car leaves while he reads it: kept for the ones that could have been on the page.
    if (p.titled || x.deep) left.set(keyOf(x.r), p.needs[0]?.text ?? x.decision.reason);
  }
  const shown = cars.filter((c) => ["look", "waiting"].includes(c[0].p.section) || (c[0].p.titled && c[0].p.section === "investigating"));
  // A dated history without accidents comes before one nobody has read; then his policy's order, or price and use.
  const share = (r: Reviewed) => (r.typical ? (r.below ?? 0) / r.typical : -Infinity);
  const known = (c: Placed[]) => (c[0].x.decision.accident.state === "none" && c[0].x.decision.accident.providers.length ? 0 : 1);
  const place = new Map(i.order ? i.order(shown.map((c) => c[0].x)).map((x, k) => [x, k]) : []);
  const tier = (r: Reviewed) => (r.tier ? TIER[r.tier] : 2.5);
  const ordered = shown.sort((a, b) => {
    const [x, y] = [a[0].x, b[0].x];
    return RANK[a[0].p.section] - RANK[b[0].p.section] || known(a) - known(b) || (place.get(x) ?? 0) - (place.get(y) ?? 0)
      || tier(x.r) - tier(y.r) || share(y.r) - share(x.r) || (x.r.perYear ?? Infinity) - (y.r.perYear ?? Infinity) || byCarKey(x.r, y.r);
  });
  // A target says what its price would have to be, so it's only for one whose price is what's wrong. Few are worked out a
  // page, so the nearest are asked for first.
  const dear = i.target ? ordered.filter((c) => c[0].p.section === "waiting").map((c) => c[0].x).sort((a, b) => { const [p, q] = [overBy(a.r), overBy(b.r)]; return p === q ? 0 : p - q; }) : [];
  const aims = new Map(dear.map((x) => [x, i.target!(x)]));
  const rows = ordered.map((c) => rowOf(c, i, aims.get(c[0].x) ?? null));
  // The ones waiting for a better price: the nearest to its target first, the ones without a target last.
  const gap = (r: LookRow) => (r.target ? r.price - r.target.price : Infinity);
  const waiting = rows.filter((r) => r.section === "waiting").sort((a, b) => (gap(a) === gap(b) ? 0 : gap(a) - gap(b)));
  const all = [...rows.filter((r) => r.section === "look"), ...waiting, ...rows.filter((r) => r.section === "investigating")];
  return {
    rows: all.map((r, k) => ({ ...r, sort: { ...r.sort, rank: k } })), counts,
    blockers: [...why.values()].sort((a, b) => b.n - a.n || (a.text < b.text ? -1 : 1)), left: Object.fromEntries(left), saidClean, next: i.next ?? null, builtAt: i.now.toISOString(),
  };
}

/** What the board says in one line when nothing passed every check: only real counts, and never a car made to look like one. */
export function emptyBest(v: Pick<LookView, "counts">): string {
  const k = v.counts.look;
  return k ? `No verified bargains yet. ${n(k)} clean-title car${k === 1 ? " is" : "s are"} worth comparing.` : "No verified bargains yet.";
}

/** The same status in a car's own report: its part of the board and why, in a sentence. */
export const SECTION_NAME: Record<Section, string> = { best: "Best so far", look: "Have a look", waiting: "Waiting for a better price", investigating: "Still investigating", excluded: "Excluded" };
export function statusWords(p: Pick<Place, "section"> & { needs: Pick<Need, "text">[] }): string {
  return p.section === "best" ? "Best so far: it passed every check." : `${SECTION_NAME[p.section]}${p.needs[0] ? `: ${sentence(p.needs[0].text)}` : "."}`;
}
