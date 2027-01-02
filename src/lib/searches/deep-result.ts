/**
 * The deep check's answer for one car (Auto search plan, step 4; Amogh 2026-12-10: "should I take this car?", "only say
 * what's confirmed; anything less certain is labelled an assumption"). Built on the server from the full check's facts
 * (lib/verdict/full-check) and the verdict (the free AI analyst, fact-checked, or the code's own), carried by the PC
 * collector into its run report, and cleaned strictly when the report comes back (`cleanDeep`: known fields, short
 * plain text, https links, whole numbers), since the report is stored as it's sent. Pure.
 *
 * - Confirmed: official records (NHTSA, the maker's warranty terms), records, VIN finds confirmed on two or more sites,
 *   and the bad news a listing feed reports (a feed adds bad news; its "no accidents" never clears a car).
 * - Assumptions: the ad's own words, VinVerdict's estimates, a feed's good news, finds on one website, each with why.
 * - Still to do: the checks not done yet and his rules not known yet.
 * - What would change this: what the verdict says would move the decision (outcomes, not tasks; kept apart from the
 *   to-dos since the live audit of 2026-12-11 showed "Full accident report shows minor damage" listed as a to-do).
 */

import { DECISION_TEXT, type Decision, type Verdict } from "@/lib/verdict/analyst";
import type { Fact, Trust } from "@/lib/verdict/evidence";
import { fitCheck, type BuyerRules, type Fit, type FitCar } from "@/lib/rules/rules";
import type { PriceAnswer } from "@/lib/value/answer";
import type { Call } from "@/lib/buyer-report/report";
import type { DeepDone } from "./deep-complete";

export type DeepItem = { text: string; source: string; href: string | null };
export type DeepAssumption = DeepItem & { why: string };
export type DeepMoney = { low: number; high: number; likely: number; label: string | null; open: number | null; walkAway: number | null; basis: string; confidence: "high" | "medium" | "low" };

export type DeepResult = {
  /** The listing (lib/searches/run-view `listingKey`) and its address. */
  key: string;
  url: string;
  /** The car in words ("2016 Toyota Camry Hybrid XLE") and its asking price when it was checked. */
  name: string;
  price: number;
  /** Its miles when it was checked (for the phone note); absent on answers made before 2026-12-12. */
  miles?: number | null;
  at: string;
  decision: Decision;
  headline: string;
  /** "ai": a free AI model wrote it and code checked every claim; "code": built by code from the facts. */
  by: "ai" | "code";
  reasons: string[];
  confirmed: DeepItem[];
  assumptions: DeepAssumption[];
  money: DeepMoney | null;
  todo: string[];
  /** What would move the decision (the verdict's own words). */
  changeMind: string[];
  /** The car's facts for his rules, so the page can apply his own saved rules again (they always win). */
  fit: FitCar;
  /** The lane it was checked in, when that lane has a daily share of its own (./deep-plan). */
  lane?: "title" | "miles";
  /** The price check ran (MarketCheck, Auto.dev); else why not. */
  priced: boolean;
  /** False when the price check was left out on purpose (a free check): it may run the same day. Absent on older answers. */
  priceTried?: boolean;
  note: string | null;
  /** Deep check v2: the buyer's report made with it (its call, and where it is on the Deep checks page). */
  report?: { call: Call; /** What "don't buy it as listed" was about: only ever the money (lib/buyer-report). Absent on answers made before 2026-12-30. */ because?: "price" | "better-car"; url?: string; /** Kept where the Deep checks page reads it: the inbox took it, or a stored run report carries it. */ saved?: boolean };
  /** What its photos may show against it: `hold` before anyone goes to see it (water, an airbag, another VIN or odometer reading), `look` for when he does. Read by ./place only. */
  photoSigns?: { hold: string[]; look: string[] };
  /** What the full check left to settle (lib/searches/deep-open); absent on answers made before 2026-12-26: not complete. */
  open?: string[];
  /** The car's VIN, so an answer is never read as another car's (an address used again); absent on older answers. */
  vin?: string | null;
  /** The evidence it rests on (lib/searches/eligibility `evidenceRev`): another one now, and it's out of date. */
  rev?: string;
  /** What this check really did (lib/searches/deep-complete); absent on answers made before 2026-12-25: not complete. */
  done?: DeepDone;
};

const CONFIRMED: Trust[] = ["official", "record", "web"];
/** Facts the Money section shows (lib/verdict/evidence: the price answer and the opening offer). */
const IN_MONEY = new Set(["price", "price:offer"]);
const WHY: Partial<Record<Trust, string>> = {
  feed: "listing data can add bad news but never clears a car",
  computed: "worked out by VinVerdict: an estimate",
  ad: "the seller's own words in the ad, not verified",
  told: "what was told to VinVerdict, not verified",
  outside: "found online on one site only, not confirmed",
};

/** Where a fact goes: confirmed, an assumption (with why), still to do, or nowhere (his rules: applied on the page). */
export function placeOf(f: Fact): "confirmed" | "assumption" | "todo" | null {
  if (f.topic === "rules") return null;
  if (f.source === "Not checked yet") return "todo";
  if (CONFIRMED.includes(f.trust)) return "confirmed";
  if (f.trust === "feed") return f.weight === "bad" || f.weight === "warn" ? "confirmed" : "assumption";
  return "assumption";
}

const httpsOrNull = (h: string | null | undefined) => {
  if (!h) return null;
  try {
    return new URL(h).protocol === "https:" ? h : null;
  } catch {
    return null;
  }
};

/** The answer for one car from what the full check found and the verdict on it. */
export function deepFrom(i: {
  key: string; url: string; name: string; price: number; at: string; miles?: number | null;
  verdict: Verdict; facts: Fact[]; answer: PriceAnswer | null; fit: FitCar; priced: boolean; note: string | null;
  vin?: string | null; done?: DeepDone; open?: string[]; priceTried?: boolean; rev?: string;
}): DeepResult {
  const item = (f: Fact): DeepItem => ({ text: f.text, source: f.source, href: httpsOrNull(f.href) });
  const a = i.answer;
  // The fair range and the offer are the Money section: not again as assumptions.
  const facts = a ? i.facts.filter((f) => !IN_MONEY.has(f.id)) : i.facts;
  const confirmed = facts.filter((f) => placeOf(f) === "confirmed").map(item);
  const assumptions = facts.filter((f) => placeOf(f) === "assumption").map((f) => ({ ...item(f), why: WHY[f.trust] ?? "not confirmed" }));
  const open = facts.filter((f) => placeOf(f) === "todo").map((f) => f.text);
  const reasons = i.verdict.reasons.map((r) => r.text);
  return {
    key: i.key, url: i.url, name: i.name, price: i.price, at: i.at, miles: i.miles ?? null,
    decision: i.verdict.decision, headline: i.verdict.headline, by: i.verdict.by,
    reasons,
    confirmed, assumptions,
    money: a ? { low: a.low, high: a.high, likely: a.likely, label: a.labelText, open: a.open, walkAway: a.walkAway, basis: a.basisText, confidence: a.confidence } : null,
    // What to do next, and apart from it what would change the answer; a reason already says itself above.
    todo: [...new Set(open)].filter((t) => !reasons.includes(t)),
    changeMind: [...new Set(i.verdict.changeMind)].filter((t) => !reasons.includes(t) && !open.includes(t)),
    fit: i.fit, priced: i.priced, note: i.note,
    ...(i.vin ? { vin: i.vin.toUpperCase() } : {}), ...(i.done ? { done: i.done } : {}), ...(i.open ? { open: i.open } : {}), ...(i.priceTried != null ? { priceTried: i.priceTried } : {}), ...(i.rev ? { rev: i.rev } : {}),
  };
}

// ---- Cleaning what comes back in the collector's report ----

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const whole = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10_000_000 ? Math.round(v) : null);
const texts = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.slice(0, n).map((x) => text(x, max)).filter(Boolean) : []);
const web = (v: unknown) => {
  if (typeof v !== "string" || v.length > 1_000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};
const DECISIONS: Decision[] = ["skip", "closer-look", "strong"];
const CALLS: Call[] = ["buy", "buy-if", "not-as-listed", "skip"];
const TITLE = ["clean", "branded", "unknown"] as const;
const ACCIDENT = ["none", "reported", "unknown"] as const;
const CONF = ["high", "medium", "low"] as const;
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | null => (all.includes(v as T) ? (v as T) : null);

function cleanFit(v: unknown): FitCar | null {
  const f = v as Record<string, unknown> | null;
  if (!f || typeof f !== "object") return null;
  const t = f.title as Record<string, unknown> | null;
  const ac = f.accident as Record<string, unknown> | null;
  const year = whole(f.year);
  const fee = whole(f.fee);
  return {
    year: year && year >= 1980 && year <= 2100 ? year : null,
    make: text(f.make, 30) || null,
    model: text(f.model, 40) || null,
    hybrid: typeof f.hybrid === "boolean" ? f.hybrid : null,
    price: whole(f.price),
    fee: fee != null && fee > 0 && fee <= 5_000 ? fee : null,
    color: text(f.color, 30) || null,
    title: { status: oneOf(t?.status, TITLE) ?? "unknown", from: text(t?.from, 60) || null },
    accident: { status: oneOf(ac?.status, ACCIDENT) ?? "unknown", from: text(ac?.from, 60) || null, ...(ac?.adSaysNone === true ? { adSaysNone: true } : {}) },
  };
}

function cleanItems(v: unknown, n: number): DeepItem[] {
  return (Array.isArray(v) ? v.slice(0, n) : []).flatMap((x) => {
    const it = x as Record<string, unknown>;
    const t = text(it?.text, 320);
    return t ? [{ text: t, source: text(it.source, 80), href: web(it.href) }] : [];
  });
}

const DONE: (keyof DeepDone)[] = ["priced", "pageRead", "pageAgrees", "vinDecoded", "milesAgree", "photos", "ai"];

/** One deep result from the report, or null. */
export function cleanDeep(raw: unknown): DeepResult | null {
  const d = raw as Record<string, unknown> | null;
  if (!d || typeof d !== "object") return null;
  const url = web(d.url) ?? (typeof d.url === "string" && /^http:\/\//.test(d.url) && d.url.length <= 1_000 ? d.url : null);
  const decision = oneOf(d.decision, DECISIONS);
  const price = whole(d.price);
  const miles = whole(d.miles);
  const fit = cleanFit(d.fit);
  const key = text(d.key, 300);
  if (!url || !decision || price == null || !fit || !key) return null;
  const at = typeof d.at === "string" && !Number.isNaN(Date.parse(d.at)) ? new Date(d.at).toISOString() : new Date(0).toISOString();
  const m = d.money as Record<string, unknown> | null;
  const low = whole(m?.low), high = whole(m?.high), likely = whole(m?.likely);
  const money: DeepMoney | null =
    m && low != null && high != null && likely != null && low <= likely && likely <= high
      ? { low, high, likely, label: text(m.label, 60) || null, open: whole(m.open), walkAway: whole(m.walkAway), basis: text(m.basis, 200), confidence: oneOf(m.confidence, CONF) ?? "low" }
      : null;
  const rep = d.report as Record<string, unknown> | null | undefined;
  const assumptions = (Array.isArray(d.assumptions) ? d.assumptions.slice(0, 10) : []).flatMap((x) => {
    const [it] = cleanItems([x], 1);
    return it ? [{ ...it, why: text((x as Record<string, unknown>).why, 120) || "not confirmed" }] : [];
  });
  return {
    key, url, name: text(d.name, 120) || "This car", price, at, miles: miles != null && miles <= 1_000_000 ? miles : null, decision,
    headline: text(d.headline, 400), by: d.by === "ai" ? "ai" : "code",
    reasons: texts(d.reasons, 7, 400),
    confirmed: cleanItems(d.confirmed, 12),
    assumptions,
    money,
    todo: texts(d.todo, 8, 300),
    changeMind: texts(d.changeMind, 4, 300),
    fit, priced: d.priced === true, note: text(d.note, 200) || null,
    ...(rep && oneOf(rep.call, CALLS) ? { report: { call: oneOf(rep.call, CALLS)!, ...(rep.because === "price" || rep.because === "better-car" ? { because: rep.because } : {}), ...(web(rep.url) ? { url: web(rep.url)! } : {}), ...(rep.saved === true ? { saved: true } : {}) } } : {}),
    ...(typeof d.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(d.vin) ? { vin: d.vin } : {}),
    ...(d.done && typeof d.done === "object" ? { done: Object.fromEntries(DONE.map((k) => [k, (d.done as Record<string, unknown>)[k] === true && (k !== "ai" || d.by === "ai")])) as DeepDone } : {}),
    ...(d.photoSigns && typeof d.photoSigns === "object" ? { photoSigns: { hold: texts((d.photoSigns as Record<string, unknown>).hold, 4, 160), look: texts((d.photoSigns as Record<string, unknown>).look, 4, 160) } } : {}),
    ...(Array.isArray(d.open) ? { open: texts(d.open, 6, 200) } : {}),
    ...(text(d.rev, 120) ? { rev: text(d.rev, 120) } : {}),
    ...(d.lane === "title" || d.lane === "miles" ? { lane: d.lane } : {}),
    ...(typeof d.priceTried === "boolean" ? { priceTried: d.priceTried } : {}),
  };
}

/** Answers a run report carries at most: the week's (the collector sends the newest 10 whole, the older ones short). */
export const DEEP_KEPT = 40;
/** And one of its requests, which aren't stored: a week at up to 40 checks a day, the complete ones first. */
export const DEEP_SENT = 200;
export const cleanDeepList = (v: unknown, max = DEEP_KEPT): DeepResult[] => (Array.isArray(v) ? v.slice(0, max).map(cleanDeep).filter((x): x is DeepResult => x !== null) : []);

// ---- On the page: his own rules, applied again ----

export type DeepShown = DeepResult & {
  fitNow: Fit | null;
  corrected: string | null;
  /** Bad news an earlier check of this car found that this one didn't mention (lib/searches/deep-lookup): it isn't cleared. */
  earlier?: { at: string; text: string } | null;
};

/**
 * His saved rules always win (plan: "a broken rule always means Skip"): a rule this car breaks makes it Skip, with that
 * rule first; a rule not known yet keeps it from Strong. Never makes a decision better than the deep check's.
 */
export function withRules(d: DeepResult, rules: BuyerRules | null): DeepShown {
  if (!rules) return { ...d, fitNow: null, corrected: null };
  const fit = fitCheck(rules, d.fit);
  const broken = fit.items.filter((x) => x.status === "unmet");
  if (broken.length) {
    const first = broken.map((x) => `Doesn't meet your rule "${x.rule}": ${x.detail}.`);
    const why = `it breaks ${broken.length === 1 ? "one of your rules" : `${broken.length} of your rules`}`;
    return d.decision === "skip"
      ? { ...d, fitNow: fit, reasons: [...first, ...d.reasons.filter((r) => !first.includes(r))], corrected: null }
      : { ...d, fitNow: fit, decision: "skip", headline: `It ${why.slice(3)}.`, reasons: [...first, ...d.reasons.filter((r) => !first.includes(r))], corrected: `The deep check said ${DECISION_TEXT[d.decision]}; your saved rules change it.` };
  }
  const unknown = fit.items.filter((x) => x.status === "unknown");
  if (unknown.length && d.decision === "strong") {
    const why = `${unknown.length === 1 ? "one of your rules isn't" : `${unknown.length} of your rules aren't`} confirmed yet`;
    return { ...d, fitNow: fit, decision: "closer-look", headline: `${why[0].toUpperCase()}${why.slice(1)}.`, todo: [...unknown.map((x) => `Confirm: ${x.rule}`), ...d.todo], corrected: "The deep check said Strong candidate; your saved rules change it." };
  }
  return { ...d, fitNow: fit, corrected: null };
}

/**
 * The rules a deep check is judged by: under the buyer policy none of the older saved ones (their price, years and models
 * aren't his requirements any more; the policy's own gates judge the car in lib/searches/eligibility `decide`).
 */
export const rulesUnder = (policy: unknown, rules: BuyerRules | null): BuyerRules | null => (policy ? null : rules);
/** An answer shown without the shared decision on its car (a listing he shared, Lens): under the buyer policy never "strong". */
export const cappedUnder = <T extends DeepResult>(policy: unknown, d: T): T =>
  policy && d.decision === "strong" ? { ...d, decision: "closer-look", headline: "Nothing bad found so far, but it hasn't passed your nationwide sedan checks." } : d;

/** The headline without the decision's own words in front ("Worth a closer look: 1 thing…" under "Worth a closer look"). */
export function headlineBody(d: Pick<DeepResult, "headline">): string {
  const t = d.headline.replace(/^(skip it|worth a closer look|a strong candidate|strong candidate)\s*[:.–—-]\s*/i, "").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

const k = (n: number) => `$${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;

/** One line for the phone note: "Worth a closer look: 2016 Toyota Camry Hybrid XLE, $12,900 (fair $12.4k–13.6k)". */
export function deepLine(d: DeepResult): string {
  const fair = d.money ? ` (fair ${k(d.money.low)}–${k(d.money.high)})` : "";
  return `${DECISION_TEXT[d.decision]}: ${d.name}, $${d.price.toLocaleString("en-US")}${fair}`;
}

/** The phone note's lines for a run's deep checks, best decision first (a Skip isn't news); null when there are none. */
export function deepSummary(list: DeepResult[]): string | null {
  list = list.filter((d) => d.decision !== "skip");
  if (!list.length) return null;
  const rank: Record<Decision, number> = { strong: 0, "closer-look": 1, skip: 2 };
  return [...list].sort((a, b) => rank[a.decision] - rank[b.decision]).slice(0, 3).map(deepLine).join("; ");
}
