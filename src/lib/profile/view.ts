/**
 * What Auto search shows while the nationwide profile is on: one best offer, up to five others that passed every check,
 * then the promising, checking and excluded cars with why. Built from the shared decisions and their order (lib/searches
 * `decideAll` and `bestAcross`): nothing here ranks, clears or prices a car, and what a part hasn't worked out is said
 * as not known. Every answer names the evidence it rests on. Pure.
 */
import { carName } from "@/lib/deal/market";
import { feeMoved } from "@/lib/deal/offers";
import { mi, usd } from "@/lib/format";
import type { BestCar, Grouped } from "@/lib/searches/best";
import type { DeepOption } from "@/lib/searches/car-options";
import { confirmedWords, type Outcome } from "@/lib/searches/eligibility";
import { byCarKey, sameSeller, type Reviewed } from "@/lib/searches/review";
import { listingKey, reportHref } from "@/lib/searches/run-view";
import { LEAST } from "@/lib/searches/real-price";
import { gatesOf, GATE_NAME, inOrder, leadOf, list, openGates, outcomeOf, PROOF, proven, rangeWords, sentence, vinOf, type CarFacts, type Lead } from "./facts";
import { sellerDraft } from "./message";
import type { BuyerPolicy, RankKey } from "./policy";
import { cheapestToOwn } from "./rank";
import type { Evidence, Gate, GateId, Money, Range, SourceState } from "./types";
import { lastSlot, nextSlot } from "./words";

/** "good" only for something read about this very car; a seller's word is never more than "plain". */
export type Tone = "good" | "warn" | "bad" | "plain";
export type CheckRow = { id: GateId; name: string; state: string; tone: Tone; text: string; next: string | null; from: string[] };
export type SourceRow = { id: string; field: string; says: string; from: string; dated: string | null; read: string; url: string | null; ok: boolean };
export type Answer = { q: string; a: string; evidence: string[] };
export type ProfileRow = {
  key: string;
  name: string;
  outcome: Outcome;
  status: string;
  tone: Tone;
  /** The closed row. */
  cash: string;
  delivered: string;
  miles: string;
  mpg: string;
  reason: string;
  next: string;
  /** Opened once. */
  summary: { text: string; tone: Tone }[];
  risk: string;
  fiveYear: { rows: { label: string; amount: string }[]; note: string };
  changed: string;
  answers: Answer[];
  /** Folded again: the checks, what each source said, and what they disagree on. */
  checks: CheckRow[];
  sources: SourceRow[];
  conflicts: string[];
  history: string[];
  also: { label: string; url: string }[];
  message: string | null;
  asks: string;
  report: string;
  pdf: string;
  url: string;
  /** The stored listing, for "I found an accident". */
  id: number;
  /** Nobody has shown a dated record that says no accidents were reported: said beside the car, since "unknown" isn't "none". */
  unproven: boolean;
  fill: string;
  deepLink: DeepOption | null;
  taken: boolean;
  /** Where it's sold ("Raleigh, NC"); null when its listing doesn't say. */
  place: string | null;
  /** A pick on a page left open: the last moment it still counts (lib/searches/until). Null for any other car. */
  until: string | null;
};
export type Group = { id: "promising" | "checking" | "excluded"; title: string; total: number; note: string | null; rows: ProfileRow[]; more: number };
export type ProfileBoard = {
  best: ProfileRow | null;
  others: ProfileRow[];
  /** Cars that passed every check and don't fit in the five. */
  moreBest: number;
  groups: Group[];
  counts: Record<Outcome, number>;
  total: number;
  /** Why there's no pick, in a sentence or two. Null when there is one. */
  empty: string | null;
  scan: { last: string | null; words: string; next: string; late: string | null };
  /** What the last search covered, then what it missed. */
  coverage: string;
  gaps: string[];
  sources: { name: string; state: string; note: string }[];
  builtAt: string;
  pause: Pause | null;
  audit: string[];
};

export type ProfileInput = {
  policy: BuyerPolicy;
  now: Date;
  /** Every car's shared decision, and the picks among them in the ranking's own order. */
  decided: Grouped[];
  ranked: Pick<BestCar, "r">[];
  facts: (x: Grouped) => CarFacts;
  /** Found by one of his own searches, or a model and year on his list. Left out: every car is. */
  his?: (x: Grouped) => boolean;
  options: (r: Reviewed) => { fill: string; deepLink: DeepOption | null; taken: boolean; place: string | null };
  /** How long each pick holds if nothing new is read, by its key. */
  until: (key: string) => string | null;
  /** The last finished search of the PC: pages tried, and how many of them couldn't be read. */
  scan: { at: string; pages: number; failed: number } | null;
  sources: SourceState[] | null;
  /** What couldn't be read for this page itself (lib/searches/board-view `coverage`). */
  coverage: string[];
  /** The pause in force (./guard), and the last night audit in words (./audit-report). Left out: none. */
  pause?: Pause | null;
  audit?: string[];
};
export type Pause = { id: string; words: string; found: string[] };

/** Rows a folded group carries; the rest are counted. */
export const GROUP_ROWS = 12;
/** And the cars closest to a pick, which are in sight (the owner, 2027-01-02: always more listings). */
export const LEAD_ROWS = 30;
export const OTHERS = 5;
const TZ = "America/New_York";
const EASTERN = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: TZ });
const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? EASTERN.format(new Date(iso)) : "never");
/** A bare date is a day, not a moment: "2026-12-03" stays Dec 3 on New York's clock too. */
export const dayWords = (iso: string | null) => (!iso || Number.isNaN(Date.parse(iso)) ? null : /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : DAY.format(new Date(iso)));
const n = (x: number) => x.toLocaleString("en-US");
const s = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;

export const LEAD_STATUS = "Promising, still checking";
export const STATUS: Record<Outcome, string> = { best: "Passed every check", review: "Needs review", checking: "Still checking", excluded: "Excluded", unavailable: "Inactive" };
const OUTCOME_RANK: Record<Outcome, number> = { best: 0, review: 1, checking: 2, excluded: 3, unavailable: 4 };
const STATE: Record<Gate["state"], string> = { pass: "Passed", fail: "Failed", conflict: "Records disagree", pending: "Not known yet", na: "Doesn't apply" };

/** The EPA combined figure its MPG gate rests on; null when none was read. */
export function mpgOf(x: Grouped, evidence: Evidence[]): number | null {
  const gate = gatesOf(x.decision)?.find((g) => g.id === "mpg");
  // The gate passed on EPA's own list (./catalog): the least of the versions it can still be.
  const listed = x.r.buyer?.spec.mpg;
  if (gate?.state === "pass" && listed) return listed.low;
  const ids = gate?.evidence ?? [];
  const e = evidence.find((y) => ids.includes(y.id) && y.field === "mpg" && y.retrieval === "ok" && typeof y.value === "number");
  return e ? (e.value as number) : null;
}

/** The asking price is said as only that until the fees are known. */
export const cashWords = (r: Reviewed, m: Money | null) => (r.notPrice ? `Price not stated (the ad shows ${usd(r.price)})` : m ? `${rangeWords(m.cash)} cash` : `${usd(r.price)} asking`);
export const deliveredWords = (m: Money | null) => (m ? `${rangeWords(m.delivered)} delivered (estimate)` : "Delivered cost not worked out yet");

const one = (n: number | null | undefined): Range | null => (n == null ? null : { low: n, high: n });
/** Its own ranking points, in the policy's order; null where nothing supported is known. A cost is its whole range, as the ranking reads it (./rank). */
const POINT: Record<RankKey, { name: string; at: (c: Car) => Range | null; low: boolean; say: (c: Car) => string }> = {
  reliability: { name: "reliability", low: true, at: (c) => one(c.f.rank?.reliability?.group), say: (c) => c.f.rank!.reliability!.text },
  combined_mpg: { name: "combined MPG", low: false, at: (c) => one(c.mpg), say: (c) => `${c.mpg}` },
  cash_price: { name: "cash price", low: true, at: (c) => c.f.money?.cash ?? null, say: (c) => rangeWords(c.f.money!.cash) },
  remaining_life: { name: "remaining life", low: false, at: (c) => one(c.f.rank?.remainingLife?.band), say: (c) => c.f.rank!.remainingLife!.text },
  odometer: { name: "miles", low: true, at: (c) => one(c.x.r.car.miles), say: (c) => mi(c.x.r.car.miles) },
  five_year_cost: { name: "five-year cost", low: true, at: (c) => c.f.money?.fiveYear?.base ?? null, say: (c) => rangeWords(c.f.money!.fiveYear!.base) },
};
type Car = { x: Grouped; f: CarFacts; mpg: number | null; name: string };

const under = (a: Range, b: Range) => a.high != null && a.high < b.low;
/** What sets two picks apart: the first ranking point both have an answer for, where the two ranges don't overlap. `unknown`: earlier points one of them lacks. */
function apart(a: Car, b: Car, order: RankKey[]): { key: RankKey; aFirst: boolean; unknown: string[] } | null {
  const unknown: string[] = [];
  for (const key of order) {
    const p = POINT[key];
    const [u, v] = [p.at(a), p.at(b)];
    if (u == null || v == null) unknown.push(p.name);
    else if (under(u, v) || under(v, u)) return { key, aFirst: p.low ? under(u, v) : under(v, u), unknown };
  }
  return null;
}
/** "Ahead of the 2016 Mazda3 on combined MPG: 47 against 33." Nothing is claimed when the points don't explain the order. */
function placeWords(c: Car, other: Car, ahead: boolean, order: RankKey[]): string | null {
  const d = apart(c, other, order);
  if (!d || d.aFirst !== ahead) return null;
  const p = POINT[d.key];
  return `${ahead ? "Ahead of" : "Behind"} the ${other.name} on ${p.name}: ${p.say(c)} against ${p.say(other)}.${d.unknown.length ? ` Not compared, because one of them lacks proof: ${list(d.unknown)}.` : ""}`;
}

const pointEvidence = (c: Car, ids: GateId[]) => [...new Set((gatesOf(c.x.decision) ?? []).filter((g) => ids.includes(g.id)).flatMap((g) => g.evidence))];

function whyThis(c: Car, peer: Car | null, ahead: boolean, order: RankKey[], outcome: Outcome): Answer {
  const q = "Why this one?";
  if (outcome !== "best") return { q, a: `It isn't recommended. ${sentence(reasonWords(c, outcome, null))}`, evidence: openGates(c.x.decision).flatMap((g) => g.evidence) };
  const passed = pointEvidence(c, ["title", "accidents", "owners", "service", "value"]);
  const place = peer ? placeWords(c, peer, ahead, order) : null;
  const comps = c.f.money ? sentence(c.f.money.comps.text) : null;
  return { q, a: [`It passed every check.`, place ?? (peer ? "What sets it apart from the next car isn't known." : "No other car has."), comps].filter(Boolean).join(" "), evidence: passed };
}

function whatCould(c: Car, outcome: Outcome): Answer {
  const q = "What could disqualify it?";
  const gates = gatesOf(c.x.decision);
  if (!gates) return { q, a: "Not known: the nationwide rules haven't been applied to it yet.", evidence: [] };
  const failed = inOrder(gates).filter((g) => g.state === "fail");
  if (failed.length) return { q, a: `This already does: ${failed.map((g) => sentence(g.text)).join(" ")}`, evidence: failed.flatMap((g) => g.evidence) };
  if (outcome === "excluded" || outcome === "unavailable") return { q, a: `This already does: ${sentence(c.x.decision.reason)}`, evidence: [] };
  const open = openGates(c.x.decision);
  if (open.length) return { q, a: `Any of these coming back bad: ${list(open.map((g) => GATE_NAME[g.id].toLowerCase().replace("vin", "VIN").replace("mpg", "MPG")))}. ${sentence(open[0].text)}`, evidence: open.flatMap((g) => g.evidence) };
  if (outcome !== "best") return { q, a: sentence(c.x.decision.reason), evidence: [] };
  const room = c.f.money?.comps.room;
  const slack = room ? ` Its saving over similar cars is gone if it costs over ${usd(room)} more than its highest estimate.` : "";
  // Its oldest dated proof is the first thing a newer record can overturn.
  const ids = new Set(pointEvidence(c, ["title", "accidents", "owners", "use", "auction", "service", "battery"]));
  const oldest = c.f.evidence.filter((e) => ids.has(e.id) && e.effectiveAt && !Number.isNaN(Date.parse(e.effectiveAt))).sort((a, b) => Date.parse(a.effectiveAt!) - Date.parse(b.effectiveAt!))[0];
  return {
    q, evidence: oldest ? [oldest.id] : [],
    a: oldest ? `A newer record against it, or something an inspection finds. Its oldest proof is ${oldest.origin}'s ${oldest.field} record of ${dayWords(oldest.effectiveAt)}.${slack}` : `A newer record against it, or something an inspection finds. ${ids.size ? "Its checks give the source and date of each proof." : "How old its proof is isn't known."}${slack}`,
  };
}

const FEES = ["fee", "extras"];
/** The most a car could cost delivered if its unsettled fee came to its least: null when something else is open too. */
function topWithoutFee(m: Money): number | null {
  const lines = [...m.lines, ...(m.routes.find((x) => x.kind === m.cheaper)?.lines ?? [])];
  const open = lines.filter((l) => l.amount?.high == null);
  if (m.delivered.high == null) return open.length && open.every((l) => FEES.includes(l.id)) ? lines.reduce((a, l) => a + (l.amount ? l.amount.high ?? l.amount.low : 0), 0) : null;
  const spread = lines.filter((l) => FEES.includes(l.id)).reduce((a, l) => a + (l.amount!.high! - l.amount!.low), 0);
  return spread > 0 ? m.delivered.high - spread : null;
}

/**
 * Which of the two costs less delivered, and what would turn it round: worked from both whole ranges, so two that overlap
 * are said to be unsettled. The biggest known line apart is named, and a fee nobody stated when it alone decides.
 */
function whatCheaper(c: Car, next: Car | null): Answer {
  const q = "What would make the runner-up cheaper?";
  if (!next) return { q, a: "There's no runner-up: no other car has passed every check.", evidence: [] };
  const [mine, its] = [c.f.money, next.f.money];
  if (!mine || !its) return { q, a: `Not known: the delivered cost of ${!its ? `the ${next.name}` : "this car"} isn't worked out yet.`, evidence: [] };
  const ids = pointEvidence(next, ["offer", "value"]);
  const gap = Math.round(its.delivered.low - mine.delivered.low);
  const open = its.lines.filter((l) => l.amount == null || l.amount.high == null).map((l) => l.label.toLowerCase());
  const unsure = open.length ? ` Not settled for it: ${list(open.slice(0, 3))}.` : "";
  if (under(its.delivered, mine.delivered)) return { q, a: `It already is, by about ${usd(-gap)} delivered, at the low end of both estimates. It ranks below on what comes before price.${unsure}`, evidence: ids };
  if (!under(mine.delivered, its.delivered)) {
    // Overlapping: neither is cheaper on what's known. One unstated fee may be all that's between them.
    const alone = ([[mine, its, "this car"], [its, mine, `the ${next.name}`]] as const).flatMap(([a, b, name]) => { const top = topWithoutFee(a); return top != null && top < b.delivered.low ? [` It turns on one amount, ${name}'s unsettled fee: at ${usd(b.delivered.low - top)} or more it may not be the cheaper one.`] : []; })[0];
    return { q, a: `Which costs less isn't settled: ${rangeWords(mine.delivered)} delivered against ${rangeWords(its.delivered)} for the ${next.name}.${alone ?? ""}${unsure}`, evidence: ids };
  }
  const lineOf = (m: Money, id: string) => m.lines.find((l) => l.id === id)?.amount?.low ?? null;
  const apartBy = its.lines.flatMap((l) => { const [u, v] = [l.amount?.low ?? null, lineOf(mine, l.id)]; return u != null && v != null && u - v > 0 ? [{ label: l.label.toLowerCase(), by: u - v }] : []; }).sort((a, b) => b.by - a.by)[0];
  return { q, a: `The ${next.name} would have to cost about ${usd(gap)} less delivered, at the low end of both estimates.${apartBy ? ` Its biggest extra cost is ${apartBy.label}, ${usd(apartBy.by)} more.` : ""} This car stays cheaper until getting it home costs over ${usd(its.delivered.low - mine.delivered.high!)} more than its highest estimate.${unsure}`, evidence: ids };
}

/**
 * The gate that speaks for the car's outcome: the failed one when it's left out, the split one when records disagree, the
 * first open one while it's being checked. None when the shared decision held it for something that isn't a gate.
 */
const speaks = (d: Grouped["decision"], outcome: Outcome): Gate | undefined => {
  const state: Partial<Record<Outcome, Gate["state"]>> = { excluded: "fail", review: "conflict", checking: "pending" };
  return openGates(d).find((g) => g.state === state[outcome]);
};

/** One reason for the closed row. */
function reasonWords(c: Car, outcome: Outcome, lead: Lead | null): string {
  const d = c.x.decision;
  if (outcome === "best") return c.f.money?.comps.text ?? d.reason;
  if (lead?.state === "promising") return `${sentence(lead.why)} Still missing: ${list(lead.missing)}.`;
  if (outcome === "unavailable") return d.reason;
  const g = speaks(d, outcome);
  return g ? g.text : gatesOf(d) ? d.reason : outcome === "checking" || d.outcome === "best" ? "The nationwide rules haven't been applied to it yet" : d.reason;
}

/** What to know before driving it home, as its own sentence. */
export const driveWords = (safety: string) => sentence(`Driving it home: ${safety[0].toLowerCase()}${safety.slice(1)}`);

function nextWords(c: Car, outcome: Outcome): string {
  const d = c.x.decision;
  if (outcome === "best") return `Confirm it's still for sale, then see it in person. Decide about an inspection after you've seen it.${c.f.money?.cheaper === "drive" && c.f.money.safety ? ` ${driveWords(c.f.money.safety)}` : ""}`;
  if (outcome === "excluded" || outcome === "unavailable") return d.action;
  return speaks(d, outcome)?.next ?? openGates(d).find((g) => g.next)?.next ?? (gatesOf(d) ? d.action : "Nothing to do: the next search checks it");
}

function changedWords(r: Reviewed): string {
  const p = r.prices.filter((x) => Number.isFinite(x.p));
  const [was, now] = [p.at(-2), p.at(-1)];
  const since = `First found ${DAY.format(new Date(r.firstSeen))}.`;
  if (!was || !now || was.p === now.p) return `${since} Its price hasn't changed since.`;
  const at = dayWords(now.at);
  if (Math.min(was.p, now.p) < LEAST * Math.max(was.p, now.p)) return `It showed ${usd(was.p)} and now shows ${usd(now.p)}${at ? `, seen ${at}` : ""}: one of them isn't its price, so this isn't a price change. ${since}`;
  if (feeMoved(r.car, was.p, now.p)) return `The advertised price went from ${usd(was.p)} to ${usd(now.p)}${at ? `, seen ${at}` : ""}, by what it now adds in fees: not a price drop. ${since}`;
  return `The asking price went ${now.p < was.p ? "down" : "up"} ${usd(Math.abs(now.p - was.p))}, from ${usd(was.p)} to ${usd(now.p)}${at ? `, seen ${at}` : ""}. ${since}`;
}

function fiveYearWords(c: Car, peer: Car | null, picks: Car[]): ProfileRow["fiveYear"] {
  const f = c.f.money?.fiveYear;
  if (!f) return { rows: [], note: "Five years of ownership hasn't been worked out for this car yet." };
  const p = peer?.f.money?.fiveYear ?? null;
  const open = f.unresolved.length ? ` Not included: ${list(f.unresolved)}.` : "";
  // The order puts reliability first; the cheapest to own is named beside its winner, never put in its place.
  const own = (x: Car) => ({ id: (vinOf(x.x.r) ?? x.x.r.url).toUpperCase(), name: x === c ? "this car" : `The ${x.name}`, fiveYear: x.f.money?.fiveYear?.base ?? null });
  const all = picks.map(own);
  const least = c === picks[0] ? cheapestToOwn(all[0], all) : null;
  return {
    rows: [{ label: "If little goes wrong", amount: rangeWords(f.low) }, { label: "In between", amount: rangeWords(f.base) }, { label: "If a lot goes wrong", amount: rangeWords(f.high) }],
    note: `Estimates for five years, not a forecast, after what it could still sell for.${open}${p ? ` In between, the ${peer!.name} comes to ${rangeWords(p.base)}.` : peer ? ` The ${peer.name}'s isn't worked out yet.` : ""}${least ? ` ${least.text}` : ""}`,
  };
}

/** Evidence keeps the first 160 characters of a sentence: shown to its last whole sentence or word, never cut inside one ("a monthly payment o."). */
export function wholeWords(t: string): string {
  if (t.length < 160) return t;
  const end = Math.max(t.lastIndexOf(". "), t.lastIndexOf("? "));
  return end > 60 ? t.slice(0, end) : `${t.slice(0, 160).replace(/[\s,;:(]*\s\S*$/, "")}…`;
}
const saysWords = (e: Evidence) => (e.value == null ? "nothing given" : typeof e.value === "boolean" ? (e.value ? "yes" : "no") : `${typeof e.value === "number" ? n(e.value) : wholeWords(e.value)}${e.unit ? ` ${e.unit}` : ""}`);
const RETRIEVAL: Record<Evidence["retrieval"], string> = { ok: "", blocked: "The site refused to be read", failed: "Couldn't be read", empty: "Came back empty", "not-found": "Not found there" };
export function sourceRows(evidence: Evidence[]): SourceRow[] {
  return evidence.map((e) => ({ id: e.id, field: e.field, says: e.retrieval === "ok" ? saysWords(e) : `${RETRIEVAL[e.retrieval]}, so nothing is known from it`, from: e.origin, dated: dayWords(e.effectiveAt), read: when(e.observedAt), url: e.url ?? null, ok: e.retrieval === "ok" }));
}

/** What changes from day to day or seller to seller: two answers aren't a disagreement about the car. */
const MOVES = /^(?:price|offer|fees?|charge|odometer|miles|reading|listed|availability|photos?|lien|recalls|report|service|seller doubt|deep check)$/;
/** Where records word the same news differently ("branded", "total loss"): they disagree only when one is bad and one isn't. */
const NEWS = /^(?:title|accidents|damage|use|auction|battery)$/;
/** Fields two records answer differently: said side by side, never settled by counting. One event copied to two sites is one record. */
export function conflictRows(evidence: Evidence[]): string[] {
  const by = new Map<string, Map<string, string>>();
  const news = new Map<string, Set<boolean | undefined>>();
  for (const e of evidence) {
    if (e.retrieval !== "ok" || e.value == null || e.scope === "model") continue;
    const m = by.get(e.field) ?? new Map<string, string>();
    const k = saysWords(e);
    news.set(e.field, (news.get(e.field) ?? new Set()).add(e.adverse));
    if (!m.has(k)) m.set(k, `${e.origin}${e.effectiveAt ? ` (${dayWords(e.effectiveAt)})` : ""} says ${k}`);
    by.set(e.field, m);
  }
  return [...by].filter(([field, m]) => m.size > 1 && !MOVES.test(field) && !(NEWS.test(field) && news.get(field)!.size === 1 && !news.get(field)!.has(undefined))).map(([field, m]) => `${field[0].toUpperCase()}${field.slice(1)}: ${list([...m.values()])}.`);
}

export function checkRows(x: Grouped, evidence: Evidence[]): CheckRow[] {
  const vin = vinOf(x.r);
  return inOrder(gatesOf(x.decision) ?? []).map((g) => ({
    id: g.id, name: GATE_NAME[g.id], state: STATE[g.state], text: sentence(g.text), next: g.next ? sentence(g.next) : null, from: g.evidence.filter((id) => evidence.some((e) => e.id === id)),
    tone: g.state === "fail" ? "bad" : g.state === "conflict" ? "warn" : proven(g, evidence, vin) ? "good" : "plain",
  }));
}

const carOf = (x: Grouped, i: Pick<ProfileInput, "facts">): Car => {
  const f = i.facts(x);
  return { x, f, mpg: mpgOf(x, f.evidence), name: carName(x.r.car) || "unnamed car" };
};
/** The facts worth saying first, and only ones with something behind them: a passed check names what it read (./gates). */
const TELL: GateId[] = ["accidents", "title", "service", "battery", "owners", "use"];

/**
 * One car's row. `peer`: the pick it's compared with (the runner-up for the best offer, the best offer for the others);
 * `runnerUp`: the pick below it.
 */
export function profileRow(c: Car, i: Pick<ProfileInput, "policy" | "options" | "decided" | "until">, o: { peer: Car | null; ahead: boolean; runnerUp: Car | null; place: boolean; /** Every pick, in order. */ picks?: Car[] }): ProfileRow {
  const { r, decision: d } = c.x;
  const outcome = outcomeOf(d);
  const lead = leadUnder(i, c.x, c.f.money);
  const checks = checkRows(c.x, c.f.evidence);
  const behind = new Set((gatesOf(d) ?? []).filter((g) => g.state === "pass" && g.evidence.length).map((g) => g.id));
  const told = TELL.map((id) => checks.find((g) => g.id === id)).filter((g): g is CheckRow => !!g && behind.has(g.id)).slice(0, 3);
  const open = openGates(d);
  const bad = speaks(d, outcome);
  const report = reportHref(r);
  const vin = vinOf(r);
  const copies = i.decided.filter((y) => y.r.url !== r.url && !!vin && vinOf(y.r) === vin).map((y) => ({ label: `${sameSeller(r, y.r) ? "The same car" : "The same VIN from another seller"}, ${usd(y.r.price)}${sameSeller(r, y.r) ? "" : `, its own offer: ${STATUS[outcomeOf(y.decision)].toLowerCase()}`}`, url: y.r.url }));
  const also = [...r.alsoOn.map((a) => ({ label: `The same car on ${a.source}, ${usd(a.price)}`, url: a.url })), ...copies].filter((a, k, all) => all.findIndex((b) => listingKey(b.url) === listingKey(a.url)) === k);
  return {
    key: (vin ?? listingKey(r.url)).toUpperCase(),
    name: carName(r.car) || "This car",
    outcome,
    status: lead.state === "promising" ? LEAD_STATUS : STATUS[outcome],
    tone: outcome === "best" ? "good" : outcome === "excluded" ? "bad" : outcome === "review" ? "warn" : "plain",
    cash: cashWords(r, c.f.money),
    delivered: deliveredWords(c.f.money),
    miles: r.car.miles != null ? mi(r.car.miles) : "Miles not stated",
    mpg: c.mpg != null ? `${n(c.mpg)} MPG combined` : "MPG not confirmed",
    reason: sentence(reasonWords(c, outcome, lead)),
    next: sentence(nextWords(c, outcome)),
    summary: told.length ? told.map((g) => ({ text: g.text, tone: g.tone })) : [{ text: "Nothing about its history is confirmed by a record yet.", tone: "plain" }],
    risk: bad ? sentence(bad.text) : outcome === "best" ? "Nothing on record is against it. Records can't show wear or damage nobody reported: only seeing it and an inspection can." : sentence(d.concerns[0] ?? d.reason),
    fiveYear: fiveYearWords(c, o.peer, o.picks ?? []),
    changed: changedWords(r),
    answers: [whyThis(c, o.peer, o.ahead, i.policy.ranking, outcome), whatCould(c, outcome), ...(o.place ? [whatCheaper(c, o.runnerUp)] : [])],
    checks,
    sources: sourceRows(c.f.evidence),
    conflicts: [...new Set([...open.filter((g) => g.state === "conflict").map((g) => sentence(g.text)), ...conflictRows(c.f.evidence)])],
    history: [`Offer last read ${confirmedWords(d.confirmedAt)}.`, sentence(d.checks.length ? d.tally : "No check has run yet")],
    also,
    message: sellerDraft(r, d),
    asks: r.car.seller === "private" ? "Copy seller question" : "Copy dealer question",
    report,
    pdf: `${report}&print=quick`,
    url: r.url,
    id: r.id,
    unproven: d.accident.state !== "none" || !checks.some((g) => g.id === "accidents" && g.state === STATE.pass),
    ...i.options(r),
    until: outcome === "best" ? i.until((vin ?? listingKey(r.url)).toUpperCase()) : null,
  };
}

/** Each car once (by VIN, else by its listings), as the outcome that says the most for it: what the counts are of. */
function onePerCar(decided: Grouped[]): Grouped[] {
  const seen = new Set<string>();
  return [...decided].sort((a, b) => OUTCOME_RANK[outcomeOf(a.decision)] - OUTCOME_RANK[outcomeOf(b.decision)] || byCarKey(a.r, b.r) || (a.r.url < b.r.url ? -1 : a.r.url > b.r.url ? 1 : 0)).filter((x) => {
    const keys = [vinOf(x.r), ...[x.r.url, ...x.r.alsoOn.map((a) => a.url)].map((u) => listingKey(u).toUpperCase())].filter((k): k is string => !!k);
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}

/** Why nothing is recommended: the check most often in the way, by count. */
function emptyWords(all: Grouped[], counts: Record<Outcome, number>, coverage: string[]): string {
  if (!all.length) return coverage.length ? "Nothing could be read, so nothing is known about what's for sale." : "No car has been found yet.";
  const top = (rows: Grouped[], states: Gate["state"][]) => {
    const by = new Map<GateId, number>();
    for (const x of rows) for (const g of gatesOf(x.decision) ?? []) if (states.includes(g.state)) by.set(g.id, (by.get(g.id) ?? 0) + 1);
    return [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  };
  const waiting = all.filter((x) => ["checking", "review"].includes(outcomeOf(x.decision)));
  const unapplied = waiting.filter((x) => !gatesOf(x.decision)).length;
  if (waiting.length && unapplied === waiting.length) return `${s(waiting.length, "car is", "cars are")} waiting for the nationwide rules to be applied.`;
  const wait = top(waiting, ["pending", "conflict"]);
  if (wait) return `What's missing most often is ${PROOF[wait[0]]}: ${n(wait[1])} of the ${s(waiting.length, "car")} still being checked ${wait[1] === 1 ? "lacks" : "lack"} it.`;
  const out = top(all.filter((x) => outcomeOf(x.decision) === "excluded"), ["fail"]);
  if (out) return `The rule that left out the most cars is ${GATE_NAME[out[0]].toLowerCase()}: ${n(out[1])} of ${n(counts.excluded)}.`;
  return `None of the ${s(all.length, "car")} found passes every check.`;
}

const ACCESS: Record<SourceState["access"], string> = { automated: "Read by itself", import: "Only from what you add", "owner-only": "Only you can open it", refused: "Doesn't allow automatic reading", "needs-key": "Needs a free key", paid: "Paid, so it isn't used", "not-built": "Not connected yet" };
/** Hours after which an automatic source that hasn't been read is a gap worth naming. */
const SOURCE_HOURS = 24;
const stale = (x: SourceState, now: Date) => x.access === "automated" && !(x.lastSuccess && now.getTime() - Date.parse(x.lastSuccess) < SOURCE_HOURS * 3_600_000);

function scanWords(i: ProfileInput): ProfileBoard["scan"] {
  const next = `Next search ${EASTERN.format(nextSlot(i.policy, i.now))}`;
  const due = lastSlot(i.policy, i.now);
  // An hour to run and send its report before it counts as late.
  const late = i.now.getTime() - due.getTime() > 3_600_000 && (!i.scan || Date.parse(i.scan.at) < due.getTime()) ? `The search due ${EASTERN.format(due)} hasn't come in. Your PC may be off or asleep.` : null;
  return { last: i.scan?.at ?? null, words: i.scan ? `Last finished search ${when(i.scan.at)}` : "No search has finished yet", next, late };
}

function coverageWords(i: ProfileInput): { coverage: string; gaps: string[] } {
  const pages = i.scan ? `${n(i.scan.pages - i.scan.failed)} of ${s(i.scan.pages, "search page")} read` : null;
  const auto = i.sources?.filter((x) => x.access === "automated") ?? null;
  const fresh = auto?.filter((x) => !stale(x, i.now)).length ?? 0;
  const coverage = [auto ? `${n(fresh)} of ${s(auto.length, "automatic source")} read in the last ${SOURCE_HOURS} hours` : null, pages].filter(Boolean).join(", ");
  const old = auto?.filter((x) => stale(x, i.now)) ?? [];
  return {
    coverage: coverage ? `${coverage}.` : "What the last search covered isn't known.",
    gaps: [...i.coverage.map(sentence), ...(old.length ? [`Not read lately: ${list([...old.slice(0, 4).map((x) => `${x.name} (${x.lastSuccess ? `last ${when(x.lastSuccess)}` : "never"})`), ...(old.length > 4 ? [`${old.length - 4} more`] : [])])}.`] : []), ...(i.scan?.failed ? [`${s(i.scan.failed, "page")} couldn't be read, so cars there may be missing.`] : [])],
  };
}

/** The ranking's own order, each car's row the one that was ranked. */
const picksOf = (i: ProfileInput): Car[] => i.ranked.map((b) => i.decided.find((x) => x.r === b.r)).filter((x): x is Grouped => !!x && outcomeOf(x.decision) === "best").map((x) => carOf(x, i));
/** `at`: its place among the picks; null for a car that isn't one. */
const rowAt = (i: ProfileInput, picks: Car[], c: Car, at: number | null) => profileRow(c, i, { peer: at == null ? null : at === 0 ? picks[1] ?? null : picks[0], ahead: at === 0, runnerUp: at == null ? null : picks[at + 1] ?? null, place: at === 0, picks });

/** The same row the board has for this car, for its own report: the listing the board goes by when it has several. */
export function rowFor(i: ProfileInput, is: (r: Reviewed) => boolean): { x: Grouped; row: ProfileRow; money: Money | null } | null {
  const mine = i.decided.filter((x) => is(x.r));
  if (!mine.length) return null;
  const picks = picksOf(i);
  const at = picks.findIndex((c) => mine.includes(c.x));
  const c = at >= 0 ? picks[at] : carOf([...mine].sort((a, b) => OUTCOME_RANK[outcomeOf(a.decision)] - OUTCOME_RANK[outcomeOf(b.decision)] || Number(!!a.r.gone) - Number(!!b.r.gone))[0], i);
  return { x: c.x, row: rowAt(i, picks, c, at >= 0 ? at : null), money: c.f.money };
}

/** Under a pause nothing is called promising either: it goes on being researched. */
const leadUnder = (i: Pick<ProfileInput, "policy">, x: Grouped, m: Money | null): Lead => {
  const lead = leadOf(x, m);
  return i.policy.paused && lead.state === "promising" ? { ...lead, state: "research" } : lead;
};

export function profileBoard(i: ProfileInput): ProfileBoard {
  const all = onePerCar(i.decided);
  const counts: Record<Outcome, number> = { best: 0, review: 0, checking: 0, excluded: 0, unavailable: 0 };
  for (const x of all) counts[outcomeOf(x.decision)]++;
  const picks = picksOf(i);
  const row = (c: Car, at: number | null) => rowAt(i, picks, c, at);
  const rest = all.filter((x) => outcomeOf(x.decision) !== "best").map((x) => ({ x, m: i.facts(x).money }));
  const isLead = new Map(rest.map(({ x, m }) => [x, leadUnder(i, x, m).state] as const));
  const fewest = (a: { x: Grouped }, b: { x: Grouped }) => openGates(a.x.decision).length - openGates(b.x.decision).length || byCarKey(a.x.r, b.x.r);
  const group = (id: Group["id"], title: string, xs: { x: Grouped }[], note: string | null, most = GROUP_ROWS): Group => ({ id, title, total: xs.length, note, rows: xs.slice(0, most).map(({ x }) => row(carOf(x, i), null)), more: Math.max(0, xs.length - most) });
  // Every car that got through the VIN match and VinVerdict's own check with nothing against it (./facts `leadOf`), the ones
  // whose price is already compared first. Under a pause nothing is put forward.
  const near = (x: Grouped) => (i.his?.(x) ?? true) && (isLead.get(x) === "promising" || (!i.policy.paused && isLead.get(x) === "research"));
  const promising = rest.filter(({ x }) => near(x)).sort((a, b) => Number(isLead.get(b.x) === "promising") - Number(isLead.get(a.x) === "promising") || fewest(a, b));
  // A car whose deep research goes first (thin comparisons) leads the ones still being checked.
  const checking = rest.filter(({ x }) => ["checking", "review"].includes(outcomeOf(x.decision)) && !near(x)).sort((a, b) => Number(isLead.get(b.x) === "research") - Number(isLead.get(a.x) === "research") || fewest(a, b));
  const excluded = rest.filter(({ x }) => ["excluded", "unavailable"].includes(outcomeOf(x.decision))).sort((a, b) => OUTCOME_RANK[outcomeOf(a.x.decision)] - OUTCOME_RANK[outcomeOf(b.x.decision)] || (a.x.r.lastSeen < b.x.r.lastSeen ? 1 : a.x.r.lastSeen > b.x.r.lastSeen ? -1 : byCarKey(a.x.r, b.x.r)));
  const cover = coverageWords(i);
  return {
    best: picks[0] ? row(picks[0], 0) : null,
    others: picks.slice(1, 1 + OTHERS).map((c, k) => row(c, k + 1)),
    moreBest: Math.max(0, picks.length - 1 - OTHERS),
    groups: [
      group("promising", "Closest to a pick", promising, "VIN matched, checked by VinVerdict, no accident on any record it could read", LEAD_ROWS),
      group("checking", "Checking", checking, counts.review ? `${n(counts.review)} ${counts.review === 1 ? "needs" : "need"} review` : null),
      group("excluded", "Excluded", excluded, counts.unavailable ? `${n(counts.unavailable)} no longer listed or not confirmed lately` : null),
    ],
    counts,
    total: all.length,
    empty: picks.length ? null : i.policy.paused ? "Nothing is recommended while the search is paused." : emptyWords(all, counts, i.coverage),
    scan: scanWords(i),
    ...cover,
    sources: (i.sources ?? []).map((x) => ({ name: x.name, state: x.access === "automated" ? (stale(x, i.now) ? (x.lastSuccess ? `Not read since ${when(x.lastSuccess)}` : "Not read yet") : `Read ${when(x.lastSuccess)}`) : ACCESS[x.access], note: x.note })),
    builtAt: i.now.toISOString(),
    pause: i.pause ?? null,
    audit: i.audit ?? [],
  };
}
