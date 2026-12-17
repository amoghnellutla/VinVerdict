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
import type { SavedCar } from "./local";
import type { CompareSnapshot, Concern, PriceBasis, PriceScope } from "./snapshot";

export const MAX_FINALISTS = 3;

export type CompareCar = {
  id: string;
  title: string;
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
    return { scope: "before-tax", advertised: t.advertised, subtotal: total, what: `${parts.join(" + ")}, before tax and registration`, sellerTotal: revised, gap: null };
  }
  if (l.price != null) {
    const fee = dealerFee(l);
    return {
      scope: "before-tax",
      advertised: l.price,
      subtotal: l.price + fee,
      what: fee ? `${usd(l.price)} advertised + ${usd(fee)} dealer fee, before tax and registration` : `${usd(l.price)} advertised, before tax and registration`,
      sellerTotal: null,
      gap: null,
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
  findings: Pick<Finding, "title" | "severity">[];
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
    concerns.push({ title: f.title, severity: f.severity });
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
  if (c.compare) return { id: c.id, title: c.title, from: "saved", level: c.level, verdict: c.verdict, hasVin: !!c.vin, snap: c.compare };
  const again = pastedCar(c.text, c.id);
  const have = new Set(again.snap.concerns.map((x) => x.title));
  const extra: Concern[] = c.warnings.filter((w) => !have.has(w)).map((title) => ({ title, severity: "verify" }));
  const car = c.areas.find((x) => x.area === "car");
  const deal = c.areas.find((x) => x.area === "deal");
  return {
    id: c.id,
    title: c.title,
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

export type Comparison = {
  /** Fewest serious problems, then the most evidence, then the fewest open questions, then the lower figure of the same scope. */
  order: CompareCar[];
  /** The car that leads, only when it has the core facts and is ahead on something real; else null with `noLead`. */
  lead: { id: string; why: string } | null;
  noLead: string | null;
  /** Set when the price figures cover different things (an out-the-door quote next to a before-tax price). */
  scopeNote: string | null;
  /** Per scope, the car with the lowest figure, when at least two cars share that scope. */
  lowest: Partial<Record<PriceScope, string>>;
};

const stopsOf = (c: CompareCar) => c.snap.concerns.filter((x) => x.severity === "stop").length;
const checksOf = (c: CompareCar) => c.snap.concerns.filter((x) => x.severity === "verify").length;

function rankKey(c: CompareCar): number[] {
  // A car whose own check says stop is last, whatever else it has; a missing input counts against a car, never for it.
  return [stopsOf(c) || c.level === "stop" ? 1 : 0, stopsOf(c), missingInputs(c).length, checksOf(c)];
}

function cmp(a: CompareCar, b: CompareCar): number {
  const ka = rankKey(a);
  const kb = rankKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  // Only figures of the same scope are compared.
  const pa = a.snap.price;
  const pb = b.snap.price;
  if (pa.scope === pb.scope && pa.scope !== "none" && pa.subtotal != null && pb.subtotal != null) return pa.subtotal - pb.subtotal;
  return 0;
}

export function compareFinalists(cars: CompareCar[]): Comparison {
  const list = cars.slice(0, MAX_FINALISTS);
  const order = [...list].sort(cmp);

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
    if (same.length < 2) continue;
    const min = Math.min(...same.map((c) => c.snap.price.subtotal!));
    const at = same.filter((c) => c.snap.price.subtotal === min);
    if (at.length === 1) lowest[s] = at[0].id;
  }

  // The lead: only a car with the core facts (a price, agreed miles, a VIN) and no serious warning, and only when it's
  // actually ahead of the next car (not tied).
  let lead: Comparison["lead"] = null;
  let noLead: string | null = null;
  const first = order[0];
  const second = order[1];
  if (!first || !second) {
    noLead = "Add at least two cars.";
  } else if (rankKey(first)[0] === 1) {
    noLead = "Every car here has a serious warning. Settle those first.";
  } else if (coreMissing(first)) {
    const gaps = missingInputs(first).filter((x) => /^(A usable price|Agreed mileage|The mileage|The VIN)/.test(x));
    noLead = `No car leads yet: ${first.title} is missing ${gaps.map((x) => x.split(":")[0].replace(/^A /, "a ").replace(/^The /, "the ").replace(/^Agreed/, "agreed")).join(", ")}. Missing facts never count in a car's favor.`;
  } else if (cmp(first, second) === 0) {
    noLead = "No car leads: they're even on what's known so far.";
  } else {
    const k = rankKey(first);
    const reasons = [
      stopsOf(second) || second.level === "stop" ? `no serious warning (${second.title} has one)` : null,
      k[2] < rankKey(second)[2] ? `more of it checked (${k[2]} input${k[2] === 1 ? "" : "s"} missing, against ${rankKey(second)[2]})` : null,
      k[2] === rankKey(second)[2] && k[3] < rankKey(second)[3] ? `fewer open questions (${k[3]} against ${rankKey(second)[3]})` : null,
      k.every((x, i) => x === rankKey(second)[i]) ? `a lower ${SCOPE_LABEL[first.snap.price.scope].toLowerCase()} figure` : null,
    ].filter(Boolean);
    lead = { id: first.id, why: `${first.title} leads on what's known: ${reasons.join("; ")}.` };
  }
  return { order, lead, noLead, scopeNote, lowest };
}

/** The miles cell: a number only when the ad gives one and nobody disputes it. */
export function milesCell(c: CompareCar): { text: string; note: string | null } {
  const m = c.snap.miles;
  if (m.disputed) return { text: "Mileage disputed", note: `${m.disputed[0].toUpperCase()}${m.disputed.slice(1)}. Not compared until it's settled.` };
  if (m.value != null) return { text: mi(m.value), note: null };
  if (m.unsure) return { text: "Not sure", note: m.unsure.replace(/^Not sure: /, "") };
  return { text: "Not given", note: null };
}
