/**
 * "Compare finalists" (master brief §3C): two or three cars side by side, from My list or pasted straight in.
 *
 * Rules it keeps:
 *  - A price figure is shown with what it covers (its scope). An advertised price before tax and registration and an
 *    out-the-door quote are never compared as if they were the same thing: the difference is said.
 *  - A cost nobody knows is unknown, never $0. A total that leaves something out says what it leaves out.
 *  - A disputed mileage shows as disputed, never as a number, and isn't used to compare.
 *  - Missing evidence never wins: a car with fewer findings because less was checked doesn't rank above one that was
 *    checked more and holds up.
 *  - Lines are never counted (VV-R1): concerns are grouped into one issue per fact (lib/workspace/issues.ts), and a car
 *    leads only when every open issue it has, the other car has too. Who can sell it, a lien, a branded title, an
 *    identity conflict or payment pressure keep a car from leading. Price, paperwork and readiness are said apart.
 *
 * Pure and browser-safe: no lookups, no provider. A pasted listing is read by the same parser and rules as a check,
 * without the VIN decode or any price lookup, and says so.
 */

import { decide, type Finding, type Level } from "@/lib/decision";
import { dealerFee, disputeLine, mi, notSure, usd } from "@/lib/format";
import { accidentHistoryConfirmed, EMPTY_REPORT } from "@/lib/history-report";
import { parseListing, termsTotals, type ParsedListing } from "@/lib/listing/parse";
import { normalizeText } from "@/lib/listing/text";
import { buildVerdict } from "@/lib/verdict";
import { checkVin } from "@/lib/vin";
import { groupIssues, nextAction, type Issue } from "./issues";
import type { SavedCar } from "./local";
import type { CompareSnapshot, Concern, PriceBasis, PriceScope } from "./snapshot";

export const MAX_FINALISTS = 3;

export type CompareCar = {
  id: string;
  title: string;
  /** What the comparison's sentences call it: the model ("Civic") when that tells the cars apart, else the title. */
  name?: string;
  from: "saved" | "pasted";
  level: Level;
  verdict: string;
  hasVin: boolean;
  snap: CompareSnapshot;
};

const AMT = String.raw`\$\s?(\d{1,3}(?:,\d{3})+|\d{4,6})`;
const OTD = String.raw`(?:out[- ]the[- ]door|otd)`;

/**
 * An out-the-door figure the ad itself states ("$18,450 out the door", "OTD price: $18,450"), or null. A sentence that
 * also says tax or registration is extra ("$15,900 OTD plus tax") isn't one: that figure leaves something out.
 */
export function otdQuoteIn(text: string): number | null {
  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = normalizeText(raw);
    if (!/\b(?:out[- ]the[- ]door|otd)\b/.test(s)) continue;
    if (/\b(?:plus|\+|before|excluding|excludes|not including|without)\s*(?:all\s+)?(?:sales\s+)?(?:tax|taxes|tt&?l|ttl|registration|reg|title)\b|\btax(?:es)? (?:is |are )?(?:not included|extra)\b/.test(s)) continue;
    const m = new RegExp(String.raw`\b${OTD}\b(?:\s+(?:price|total|quote|cost))?(?:\s+(?:is|of|at|for))?\s*:?\s*${AMT}`).exec(s) ?? new RegExp(String.raw`${AMT}\s*(?:total\s+)?${OTD}\b`).exec(s);
    if (!m) continue;
    const n = Number(m[1].replace(/,/g, ""));
    if (n >= 500 && n < 1_000_000) return n;
  }
  return null;
}

/** The price figure an ad gives and what it covers: the ad's own arithmetic (PriceTerms) when its price isn't the cash price. */
export function priceBasisOf(l: ParsedListing, text: string): PriceBasis {
  const otd = otdQuoteIn(text);
  if (otd != null) {
    return {
      scope: "otd",
      advertised: l.price,
      subtotal: otd,
      what: `${usd(otd)} out the door, as the ad states (tax, registration and fees included). Get it on a buyer's order before you go.`,
      sellerTotal: null,
      gap: null,
    };
  }
  if (l.priceTerms) {
    const t = l.priceTerms;
    const { total, revised } = termsTotals(t);
    const parts = [
      `${usd(t.advertised)} ${t.down != null ? "advertised balance" : "advertised"}`,
      t.down != null ? `${usd(t.down)} required down` : null,
      t.fee ? `${usd(t.fee)} dealer fee` : null,
      ...t.addons.filter((x) => x.status === "required").map((x) => `${usd(x.amount)} ${x.label} (required)`),
    ].filter(Boolean);
    const unclear = t.addons.filter((x) => x.status === "unclear");
    return {
      scope: "before-tax", advertised: t.advertised, subtotal: total, what: `${parts.join(" + ")}, before tax and registration`, sellerTotal: revised, gap: null,
      ...(unclear.length ? { open: `whether ${unclear.map((x) => `the ${usd(x.amount)} ${x.label}`).join(" and ")} ${unclear.length > 1 ? "are" : "is"} required on top` } : {}),
    };
  }
  if (l.price != null) {
    const fee = dealerFee(l);
    const unclear = l.addonsUnclear ?? [];
    // What could still be added that the ad doesn't settle: an unstated dealer fee, a product of unknown status.
    const open = [
      l.feeUnstated ? "its dealer fees (the ad adds them without an amount)" : null,
      unclear.length ? `whether ${unclear.map((x) => `the ${usd(x.amount)} ${x.label}`).join(" and ")} ${unclear.length > 1 ? "are" : "is"} required on top` : null,
    ].filter(Boolean);
    return {
      scope: "before-tax",
      advertised: l.price,
      subtotal: l.price + fee,
      what: `${fee ? `${usd(l.price)} ${l.priceOptions ? "cash price" : "advertised"} + ${usd(fee)} dealer fee` : `${usd(l.price)} ${l.priceOptions ? "cash price" : "advertised"}`}, before tax and registration${l.priceOptions ? ` (${usd(l.priceOptions.financing + fee)} with dealer financing, before finance charges, ${l.priceOptions.condition})` : ""}`,
      sellerTotal: null,
      gap: null,
      ...(open.length ? { open: open.join("; ") } : {}),
    };
  }
  const unsure = notSure(l, "price");
  return {
    scope: "none",
    advertised: null,
    subtotal: null,
    what: "No usable price",
    sellerTotal: null,
    gap: unsure ? unsure.replace(/^Not sure: /, "") : "The ad gives no asking price",
  };
}

/** The snapshot from what a check knows (the result page at save time, or a pasted ad read here). */
export function snapshotFrom(i: {
  listing: ParsedListing;
  text: string;
  findings: (Pick<Finding, "title" | "severity"> & { id?: string })[];
  running: { perYear: number; label: string } | null;
  historyRead: boolean;
  sellerAnswered: boolean;
}): CompareSnapshot {
  const disputed = disputeLine(i.listing, "miles");
  const seen = new Set<string>();
  const concerns: Concern[] = [];
  for (const f of i.findings) {
    if (f.severity === "note" || seen.has(f.title)) continue;
    seen.add(f.title);
    concerns.push({ title: f.title, severity: f.severity, ...(f.id && /^[a-z0-9-]{1,40}$/.test(f.id) ? { code: f.id } : {}) });
  }
  return {
    price: priceBasisOf(i.listing, i.text),
    miles: { value: disputed ? null : i.listing.miles, disputed, unsure: disputed ? null : notSure(i.listing, "miles") },
    concerns: concerns.slice(0, 12),
    running: i.running && i.running.perYear > 0 ? { perYear: Math.round(i.running.perYear), label: i.running.label } : null,
    historyRead: i.historyRead,
    sellerAnswered: i.sellerAnswered,
  };
}

const carName = (l: ParsedListing) => [l.year, l.make, l.model, l.trim].filter(Boolean).join(" ") || "Pasted listing";

/**
 * A listing pasted straight into the comparison: the same parser, scam rules and decision as a check, with nothing
 * looked up (no VIN decode, no recalls, no price check, no running cost). Not saved anywhere.
 */
export function pastedCar(text: string, id: string): CompareCar {
  const listing = parseListing(text);
  const vinOk = listing.vin ? checkVin(listing.vin).ok : false;
  const result = buildVerdict({ text, listing, decoded: null }, {});
  const d = decide({
    hits: result.hits,
    kind: listing.kind,
    hasVin: vinOk,
    hasPrice: listing.price != null,
    priceNotSure: notSure(listing, "price")?.replace(/^Not sure: the ad shows /, "") ?? null,
    decoded: false,
    recalls: null,
    report: EMPTY_REPORT,
    checklist: {},
    dealer: listing.sellerType === "dealer",
    adTitle: listing.titleStatus,
    listingStatesHistory: accidentHistoryConfirmed(listing, EMPTY_REPORT),
    priced: false,
    price: null,
  });
  return {
    id,
    title: carName(listing),
    ...(listing.model ? { name: listing.model } : {}),
    from: "pasted",
    level: d.level,
    verdict: d.title,
    hasVin: vinOk,
    snap: snapshotFrom({ listing, text, findings: d.findings, running: null, historyRead: false, sellerAnswered: false }),
  };
}

/**
 * A car from My list. Cars saved with a snapshot use it; older ones are read again from the ad they kept (the ad's own
 * findings), plus the warnings saved with them, so nothing they were warned about drops out.
 */
export function savedCar(c: SavedCar): CompareCar {
  const model = c.details?.model ?? parseListing(c.title).model ?? parseListing(c.text).model;
  const name = model ? { name: model } : {};
  if (c.compare) return { id: c.id, title: c.title, ...name, from: "saved", level: c.level, verdict: c.verdict, hasVin: !!c.vin, snap: c.compare };
  const again = pastedCar(c.text, c.id);
  const have = new Set(again.snap.concerns.map((x) => x.title));
  const extra: Concern[] = c.warnings.filter((w) => !have.has(w)).map((title) => ({ title, severity: "verify" }));
  const car = c.areas.find((x) => x.area === "car");
  const deal = c.areas.find((x) => x.area === "deal");
  return {
    id: c.id,
    title: c.title,
    ...name,
    from: "saved",
    level: c.level,
    verdict: c.verdict,
    hasVin: !!c.vin,
    snap: {
      ...again.snap,
      concerns: [...again.snap.concerns, ...extra].slice(0, 12),
      historyRead: !!car && (car.status === "ok" || /history report/i.test(car.line)),
      sellerAnswered: deal?.status === "ok",
    },
  };
}

/** What's still missing before this car can be judged, most important first. */
export function missingInputs(c: CompareCar): string[] {
  const s = c.snap;
  const out: string[] = [];
  if (s.price.scope === "none") out.push(`A usable price: ${s.price.gap ?? "none given"}`);
  if (s.miles.disputed) out.push("Agreed mileage: the ad and the seller disagree");
  else if (s.miles.value == null) out.push(s.miles.unsure ? `The mileage: ${s.miles.unsure.replace(/^Not sure: /, "")}` : "The mileage");
  if (!c.hasVin) out.push("The VIN");
  if (!s.historyRead) out.push("A history report (title and accidents)");
  if (!s.sellerAnswered) out.push("The seller's answers (title, loan, inspection)");
  if (!s.running) out.push("Fuel and upkeep estimate (needs the full check's EPA match)");
  return out;
}

/** The inputs without which no car can lead the comparison. */
const coreMissing = (c: CompareCar) => c.snap.price.scope === "none" || c.snap.miles.value == null || !c.hasVin;

/**
 * The known costs, with what isn't known said rather than counted as $0. `amount` is only the known part; `complete`
 * is true only for an out-the-door quote with a running cost.
 */
export function knownCosts(c: CompareCar): { amount: number | null; unknown: string[]; complete: boolean; text: string } {
  const s = c.snap;
  const unknown: string[] = [];
  if (s.price.scope === "none") unknown.push("the price itself");
  if (s.price.scope !== "otd") unknown.push("tax and registration");
  if (!s.running) unknown.push("fuel and upkeep");
  const amount = s.price.subtotal == null ? null : s.price.subtotal + (s.running?.perYear ?? 0);
  const known = [
    s.price.subtotal != null ? `${usd(s.price.subtotal)} ${s.price.scope === "otd" ? "out the door" : "to buy, before tax and registration"}` : null,
    s.running ? `${usd(s.running.perYear)} a year fuel and upkeep (estimate)` : null,
  ].filter(Boolean);
  const text = known.length
    ? `${known.join(" + ")}${unknown.length ? `. Not known yet: ${unknown.join(", ")}` : ""}`
    : `Not known yet: ${unknown.join(", ")}`;
  return { amount, unknown, complete: unknown.length === 0, text };
}

export const SCOPE_LABEL: Record<PriceScope, string> = {
  "before-tax": "Before tax and registration",
  otd: "Out-the-door quote",
  none: "No usable price",
};

/** A car's concerns as issues: one per underlying fact, whatever order or wording they were saved in (VV-R1). */
export const issuesOf = (c: CompareCar): Issue[] => groupIssues(c.snap.concerns);

export type CarStanding = {
  id: string;
  /** What the sentences call it ("Civic"). */
  name: string;
  issues: Issue[];
  /** A serious warning (the car's own check says stop, or a stop-level issue). */
  serious: boolean;
  /** Title authority, lien, a branded title, an identity conflict or payment pressure: no overall win until settled. */
  blocked: boolean;
  /** No usable price, no agreed miles or no VIN. */
  coreMissing: boolean;
  /** The one next step most likely to change the decision on it, or null when nothing is open. */
  next: string | null;
  /** Nothing open, the core facts in hand: ready for the next step (see it, with an inspection). */
  ready: boolean;
};

export type Comparison = {
  /** Serious warnings last, then blocked cars, then the most checked, then the lower figure of the same scope, then by name. */
  order: CompareCar[];
  /** The car that leads, only when it has the core facts, nothing blocking, and is ahead of every other car on something
   * real: every open issue it has, the other has too (never a count of lines), and it's checked at least as far. */
  lead: { id: string; why: string } | null;
  noLead: string | null;
  /** The one sentence group the page, the copied text and the export all show: the outcome, the price fact, next steps. */
  headline: string;
  /** Set when the price figures cover different things (an out-the-door quote next to a before-tax price). */
  scopeNote: string | null;
  /** Per scope, the car with the lowest figure, when at least two cars share that scope. */
  lowest: Partial<Record<PriceScope, string>>;
  /** The price difference in words ("The 2017 Honda Civic LX is $400 less before tax and registration"), or why there's no certain one. */
  priceGap: string | null;
  /** Per car, the open checks grouped by what they're about (one accident said three ways is one "damage history"). */
  unresolved: { id: string; title: string; topics: string[] }[];
  /** Kept apart, so a lower price never hides a paperwork problem and the reverse. */
  dimensions: {
    /** Cheapest known price (same scope only), said as a fact. */
    cheapest: { id: string; text: string } | null;
    /** Most complete paperwork: VIN, history report, seller's answers. */
    paperwork: { id: string | null; text: string };
    /** Ready for the next step, per car, in `order`. */
    ready: CarStanding[];
  };
};

/** What an open question is about, so the same issue said several ways counts once and unlike issues stay named. */
const TOPICS: [string, RegExp][] = [
  ["payment safety", /\b(?:pay|payment|wire|deposit|gift card|zelle|venmo|cash ?app|money)\b/i],
  ["damage history", /\b(?:accident|damage|collision|crash|frame|airbag|flood|hail|repair)\b/i],
  ["loan on the car", /\b(?:lien|loan|payoff|lender)\b/i],
  ["title and ownership", /\b(?:title|owner|name on|curbston|seller'?s name|registration)\b/i],
  ["mileage", /\b(?:miles|mileage|odometer)\b/i],
  ["pressure to rush", /\b(?:rush|hurry|today only|pressure|fast)\b/i],
  ["past use (rental, fleet)", /\b(?:fleet|rental|commercial|taxi|rideshare|lease)\b/i],
  ["inspection", /\b(?:inspect|mechanic|scanner|test drive)\b/i],
  ["recalls", /\brecall/i],
  ["VIN", /\bvin\b/i],
];
export function topicsOf(titles: string[]): string[] {
  const out: string[] = [];
  for (const t of titles) {
    const hit = TOPICS.find(([, re]) => re.test(t))?.[0] ?? t.replace(/\.$/, "");
    if (!out.includes(hit)) out.push(hit);
  }
  return out;
}

const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);
const missingKeys = (c: CompareCar) => new Set(missingInputs(c).map((x) => x.split(":")[0]));
const isSerious = (c: CompareCar) => c.level === "stop" || c.snap.concerns.some((x) => x.severity === "stop");

/** Short names that tell the cars apart: the model when every car's differs, else the full title. */
function namesOf(cars: CompareCar[]): Map<string, string> {
  const short = cars.map((c) => (c.name ?? "").trim());
  const unique = short.every((n, i) => n && short.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
  return new Map(cars.map((c, i) => [c.id, unique ? short[i] : c.title]));
}

function standingOf(c: CompareCar, name: string): CarStanding {
  const issues = issuesOf(c);
  const serious = isSerious(c);
  const blocked = issues.some((i) => i.blocks);
  const core = coreMissing(c);
  const next = nextAction(issues, name) ?? (core ? `Get the ${name}'s ${missingInputs(c).filter((x) => /^(A usable price|Agreed mileage|The mileage|The VIN)/.test(x)).map((x) => x.split(":")[0].replace(/^(A|The) /, "").toLowerCase()).join(" and ")}.` : null);
  return { id: c.id, name, issues, serious, blocked, coreMissing: core, next, ready: !serious && !blocked && !core && issues.length === 0 };
}

/** Is `a` ahead of `b` on something real? Returns the reason in words, or null. Never counts lines. */
function aheadOf(a: CompareCar, sa: CarStanding, b: CompareCar, sb: CarStanding): string | null {
  if (sb.serious) return `the ${sb.name} has a serious warning`;
  if (sb.coreMissing) return `the ${sb.name} is still missing ${missingInputs(b).filter((x) => /^(A usable price|Agreed mileage|The mileage|The VIN)/.test(x)).map((x) => x.split(":")[0].toLowerCase()).join(", ")}`;
  const mine = new Set(sa.issues.map((i) => i.code));
  const theirs = new Set(sb.issues.map((i) => i.code));
  // Every open issue of the leader, the other has too; and nothing the other has checked is missing on the leader.
  if (![...mine].every((c) => theirs.has(c))) return null;
  const ma = missingKeys(a);
  const mb = missingKeys(b);
  if (![...ma].every((k) => mb.has(k))) return null;
  const extra = sb.issues.filter((i) => !mine.has(i.code));
  if (extra.length) return `the ${sb.name} also has ${extra.map((i) => `"${i.text}"`).join(" and ")} to settle`;
  if (ma.size < mb.size) return `more of it is checked (the ${sb.name} still needs ${[...mb].filter((k) => !ma.has(k)).map((k) => k.replace(/^(A|The) /, "the ").toLowerCase()).join(", ")})`;
  // Only a certain price difference counts: a figure the ad leaves open (an unstated fee, a product of unknown status) could still go up.
  const sure = certainPrices(a, b);
  if (sure && sure[0] < sure[1]) {
    return `the same open questions, at a ${usd(sure[1] - sure[0])} lower ${SCOPE_LABEL[a.snap.price.scope].toLowerCase()} figure`;
  }
  return null;
}

function sortKey(c: CompareCar): number[] {
  return [isSerious(c) ? 1 : 0, issuesOf(c).some((i) => i.blocks) ? 1 : 0, missingInputs(c).length];
}

/** Two same-scope figures, when both are certain (nothing the ad leaves open could still be added to either). */
const certainPrices = (a: CompareCar, b: CompareCar) => {
  const pa = a.snap.price;
  const pb = b.snap.price;
  return pa.scope === pb.scope && pa.scope !== "none" && pa.subtotal != null && pb.subtotal != null && !pa.open && !pb.open ? [pa.subtotal, pb.subtotal] : null;
};

function cmp(a: CompareCar, b: CompareCar): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  // Only figures of the same scope are compared; then a fixed order, so the cards' order never changes the outcome.
  const pa = a.snap.price;
  const pb = b.snap.price;
  if (pa.scope === pb.scope && pa.scope !== "none" && pa.subtotal != null && pb.subtotal != null && pa.subtotal !== pb.subtotal) return pa.subtotal - pb.subtotal;
  return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

/** The price difference between two cars in words, only for same-scope figures, and only as certain as the ads are. */
export function priceGapText(a: CompareCar, b: CompareCar): string | null {
  const pa = a.snap.price;
  const pb = b.snap.price;
  if (pa.scope === "none" || pb.scope === "none" || pa.subtotal == null || pb.subtotal == null || pa.scope !== pb.scope) return null;
  const scope = SCOPE_LABEL[pa.scope].toLowerCase();
  const open = [a, b].filter((c) => c.snap.price.open).map((c) => `${c.title}: ${c.snap.price.open}`);
  if (open.length) return `No certain price winner yet: ${open.join("; ")}. Ask for an itemized out-the-door price in writing.`;
  const sure = certainPrices(a, b)!;
  if (sure[0] === sure[1]) return `Same figure, ${scope}: ${usd(sure[0])} each.`;
  const [lo, hi] = sure[0] < sure[1] ? [a, b] : [b, a];
  return `The ${lo.title} is ${usd(Math.abs(sure[0] - sure[1]))} less than the ${hi.title}, ${scope}.`;
}

/** The price fact: which car is cheaper on figures that cover the same thing, by how much. Null when none can be said. */
function cheapestOf(list: CompareCar[], names: Map<string, string>): { id: string; text: string } | null {
  for (const scope of ["before-tax", "otd"] as const) {
    const same = list.filter((c) => c.snap.price.scope === scope && c.snap.price.subtotal != null).sort((a, b) => a.snap.price.subtotal! - b.snap.price.subtotal! || a.title.localeCompare(b.title));
    if (same.length < 2) continue;
    // A figure the ad leaves open can still go up: no "cheaper" claim (the price gap says why instead).
    if (same.some((c) => c.snap.price.open)) return null;
    const [lo, next] = same;
    const diff = next.snap.price.subtotal! - lo.snap.price.subtotal!;
    if (diff <= 0) return null;
    const plain = same.every((c) => c.snap.price.subtotal === c.snap.price.advertised);
    const what = scope === "otd" ? "out-the-door quotes" : plain ? "advertised prices" : "prices plus the fees the ads name, before tax and registration";
    const name = names.get(lo.id)!;
    const text = list.length === 2 && same.length === 2
      ? `The ${name} is ${usd(diff)} cheaper on the ${what}.`
      : `The ${name} has the lowest ${what.replace(/s\b/, "")}, ${usd(diff)} below the next.`;
    return { id: lo.id, text };
  }
  return null;
}

/** Most complete paperwork: the VIN, a history report, the seller's answers. A car leads only when it has all the others have. */
function paperworkOf(list: CompareCar[], names: Map<string, string>): { id: string | null; text: string } {
  const ITEMS = [
    { word: "the VIN", has: (c: CompareCar) => c.hasVin },
    { word: "a history report", has: (c: CompareCar) => c.snap.historyRead },
    { word: "the seller's answers", has: (c: CompareCar) => c.snap.sellerAnswered },
  ];
  const haves = list.map((c) => ITEMS.filter((x) => x.has(c)));
  const best = list.findIndex((_, i) => haves.every((h, j) => j === i || (h.every((x) => haves[i].includes(x)) && h.length < haves[i].length)));
  if (best >= 0) return { id: list[best].id, text: `The ${names.get(list[best].id)} has the most paperwork in hand: ${haves[best].map((x) => x.word).join(", ")}.` };
  const all = ITEMS.filter((x) => list.every(x.has)).map((x) => x.word);
  const none = ITEMS.filter((x) => !list.some(x.has)).map((x) => x.word);
  const each = list.length === 2 ? "both have" : "each has";
  const neither = list.length === 2 ? "neither has" : "none has";
  const parts = [all.length ? `${each} ${all.join(" and ")}` : null, none.length ? `${all.length ? neither : sentence(neither)} ${none.join(" or ")} yet` : null].filter(Boolean);
  return { id: null, text: `No car is ahead on paperwork${parts.length ? `: ${parts.join("; ")}` : ""}.` };
}

export function compareFinalists(cars: CompareCar[]): Comparison {
  const list = cars.slice(0, MAX_FINALISTS);
  const order = [...list].sort(cmp);
  const names = namesOf(list);
  const standing = new Map(list.map((c) => [c.id, standingOf(c, names.get(c.id)!)]));

  // Scopes: say when the figures can't be set side by side.
  const priced = list.filter((c) => c.snap.price.scope !== "none");
  const scopes = [...new Set(priced.map((c) => c.snap.price.scope))];
  let scopeNote: string | null = null;
  if (scopes.length > 1) {
    const by = (s: PriceScope) => priced.filter((c) => c.snap.price.scope === s).map((c) => c.title).join(" and ");
    scopeNote = `These figures cover different things: ${by("otd")} ${priced.filter((c) => c.snap.price.scope === "otd").length > 1 ? "have" : "has"} an out-the-door quote (tax and registration included); ${by("before-tax")} ${priced.filter((c) => c.snap.price.scope === "before-tax").length > 1 ? "are" : "is"} before tax and registration. Ask for an out-the-door price in writing before comparing totals.`;
  }
  const unpriced = list.filter((c) => c.snap.price.scope === "none");
  if (unpriced.length) {
    const line = `${unpriced.map((c) => c.title).join(" and ")} ${unpriced.length > 1 ? "have" : "has"} no usable price yet, so ${unpriced.length > 1 ? "they aren't" : "it isn't"} in any price comparison.`;
    scopeNote = scopeNote ? `${scopeNote} ${line}` : line;
  }
  const lowest: Partial<Record<PriceScope, string>> = {};
  for (const s of ["before-tax", "otd"] as const) {
    const same = priced.filter((c) => c.snap.price.scope === s && c.snap.price.subtotal != null);
    // A figure the ad leaves open (an unstated fee, a product of unknown status) can't be "lowest".
    if (same.length < 2 || same.some((c) => c.snap.price.open)) continue;
    const min = Math.min(...same.map((c) => c.snap.price.subtotal!));
    const at = same.filter((c) => c.snap.price.subtotal === min);
    if (at.length === 1) lowest[s] = at[0].id;
  }

  // The lead: a car with the core facts, nothing serious and nothing blocking, ahead of every other car on something real.
  let lead: Comparison["lead"] = null;
  let noLead: string | null = null;
  if (list.length < 2) {
    noLead = "Add at least two cars.";
  } else {
    for (const a of order) {
      const sa = standing.get(a.id)!;
      if (sa.serious || sa.blocked || sa.coreMissing) continue;
      const reasons = order.filter((b) => b.id !== a.id).map((b) => aheadOf(a, sa, b, standing.get(b.id)!));
      if (reasons.every(Boolean)) {
        lead = { id: a.id, why: `The ${sa.name} leads on what's known: ${reasons.join("; ")}.` };
        break;
      }
    }
    if (!lead) {
      const st = order.map((c) => standing.get(c.id)!);
      const first = order[0];
      if (st.every((s) => s.serious)) noLead = "Every car here has a serious warning. Settle those first.";
      else if (st.every((s) => s.serious || s.coreMissing) && st.some((s) => s.coreMissing)) {
        const c = order.find((x) => standing.get(x.id)!.coreMissing)!;
        const gaps = missingInputs(c).filter((x) => /^(A usable price|Agreed mileage|The mileage|The VIN)/.test(x));
        noLead = `No car leads yet: ${c.title} is missing ${gaps.map((x) => x.split(":")[0].replace(/^A /, "a ").replace(/^The /, "the ").replace(/^Agreed/, "agreed")).join(", ")}. Missing facts never count in a car's favor.`;
      } else if (st.every((s) => s.ready) || (order.length > 1 && order.every((c) => cmp(c, first) === 0 || sameStanding(c, first)))) {
        noLead = "No car leads: they're even on what's known so far.";
      } else {
        noLead = `${list.length === 2 ? "Neither car" : "No car"} is ready to choose.`;
      }
    }
  }

  const cheapest = cheapestOf(list, names);
  // Next steps: cheapest first, as the price fact reads; then by name. Each car's one most decisive step.
  const byPrice = [...list].sort((a, b) => (a.snap.price.subtotal ?? Infinity) - (b.snap.price.subtotal ?? Infinity) || a.title.localeCompare(b.title));
  const steps = byPrice.map((c) => standing.get(c.id)!.next).filter((x): x is string => !!x);
  const head = lead ? lead.why : noLead!;
  const priceGap = order.length >= 2 ? priceGapText(order[0], order[1]) : null;
  const unresolved = order.map((c) => ({ id: c.id, title: c.title, topics: topicsOf(c.snap.concerns.map((x) => x.title)) }));
  // With a figure still open, the headline says there's no certain price winner, never which car is cheaper.
  const priceFact = cheapest?.text ?? (priceGap?.startsWith("No certain price winner") ? priceGap : null);
  const headline = list.length < 2 ? head : [head, priceFact, ...steps].filter(Boolean).join(" ");

  return {
    order, lead, noLead, headline, scopeNote, lowest, priceGap, unresolved,
    dimensions: { cheapest, paperwork: list.length < 2 ? { id: null, text: "" } : paperworkOf(list, names), ready: order.map((c) => standing.get(c.id)!) },
  };
}

/** Two cars with the same open issues, the same inputs missing and no lower same-scope figure: even. */
function sameStanding(a: CompareCar, b: CompareCar): boolean {
  const ca = issuesOf(a).map((i) => i.code).sort().join();
  const cb = issuesOf(b).map((i) => i.code).sort().join();
  const ma = [...missingKeys(a)].sort().join();
  const mb = [...missingKeys(b)].sort().join();
  const pa = a.snap.price;
  const pb = b.snap.price;
  const priceEven = !(pa.scope === pb.scope && pa.scope !== "none" && pa.subtotal != null && pb.subtotal != null && pa.subtotal !== pb.subtotal);
  return ca === cb && ma === mb && priceEven && isSerious(a) === isSerious(b);
}

/**
 * The comparison as plain text for copying or saving (the same data the page shows): the headline, the price note, and
 * per car its price figure, miles, issues (with how many saved lines back each) and next step. No VIN, no seller
 * contact, no listing text.
 */
export function comparisonText(r: Comparison, date = new Date()): string {
  const lines = [`VinVerdict comparison, ${date.toISOString().slice(0, 10)}`, "", r.headline];
  if (r.scopeNote) lines.push("", r.scopeNote);
  lines.push("", r.dimensions.paperwork.text);
  for (const c of r.order) {
    const s = r.dimensions.ready.find((x) => x.id === c.id)!;
    const p = c.snap.price;
    lines.push("", c.title);
    lines.push(`- Price: ${p.scope === "none" ? `no usable price (${p.gap ?? "none given"})` : `${usd(p.subtotal)} (${p.what})`}`);
    lines.push(`- Miles: ${milesCell(c).text}`);
    if (s.issues.length) for (const i of s.issues) lines.push(`- ${i.severity === "stop" ? "Serious: " : ""}${i.text}${i.evidence.length > 1 ? ` (${i.evidence.length} saved mentions, one issue)` : ""}`);
    else lines.push("- No open questions found so far");
    lines.push(`- Next step: ${s.ready ? "go see it, with a mechanic's inspection" : s.next ?? "settle what's still missing"}`);
  }
  return lines.join("\n");
}

/** The miles cell: a number only when the ad gives one and nobody disputes it. */
export function milesCell(c: CompareCar): { text: string; note: string | null } {
  const m = c.snap.miles;
  if (m.disputed) return { text: "Mileage disputed", note: `${m.disputed[0].toUpperCase()}${m.disputed.slice(1)}. Not compared until it's settled.` };
  if (m.value != null) return { text: mi(m.value), note: null };
  if (m.unsure) return { text: "Not sure", note: m.unsure.replace(/^Not sure: /, "") };
  return { text: "Not given", note: null };
}
