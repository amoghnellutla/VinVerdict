/**
 * Whether a found car may be recommended, and if not, why and what to do next (Best so far fix, 2026-12-24). One rule
 * shared by the Best so far board, the phone alerts, the run card and the car's report, so a car can't be a pick on one
 * and a concern on another. Pure.
 *
 * The case that made it (Amogh's screenshot, Dec 24): a 2014 Camry Hybrid XLE, VIN 4T1BD1FK2EU110362, was second on Best
 * so far with a green "clean title" tag and "1 of 3 checks done", while its TrueCar listing's AutoCheck summary reported
 * 4 accidents. The collector had read only TrueCar's search card (a "Clean title" badge; TrueCar shows good-news badges
 * only) and the listing page's history section never reached it, so the car was stored with no accident fact at all,
 * and the board read "no accident seen" as "no accident". Here an unknown accident history is unknown: never a pick.
 *
 * Outcomes, first match wins:
 *  1. unavailable  its own page showed it's gone, or no search has confirmed it for days (said as "not confirmed": a
 *                  bot check or a page that didn't open is never a sale)
 *  2. excluded     outside his search or rules, passed on, a stop finding, a branded title, a deep check's Skip
 *  3. review       bad news known: accidents or damage reported, conflicting history, odometer or ownership doubts,
 *                  conflicting use or a taxi flag, two sellers far apart on the same VIN, required charges that take it
 *                  over his limit, priced like a branded title, a report's miles a year on the other side of his limit
 *                  from the model year's, a deep check that says don't buy it as listed
 *  4. checking     something a pick needs is missing, stale or unread: one next action. Last of all, a complete deep
 *                  check (the owner, 2026-12-25; lib/searches/deep-complete): `readyForDeep` is a car lacking only that
 *  5. best         everything a pick needs is present and current
 *
 * A pick needs (POLICY): a VIN whose NHTSA decode agrees with the ad's year, make and model (that is all a decode shows:
 * not who owns the car, nor that the seller has it); the offer confirmed by a search within `offerHours`; miles stated; a
 * typical price and a Fair or better price; a cash price with its fees known, not contradicted by another listing of the
 * VIN; a clean title from evidence under `titleDays` old; and an explicit "no accidents" under `zeroHistoryDays` old from
 * a named history source captured in the marketplace's own history section ("independent"), or from a report he read
 * himself and pasted ("owner reviewed", said wherever it shows); that history source names itself (Carfax, AutoCheck), so
 * a pick rests on two independent origins, the offer and the history: his tick alone, or one provider on several sites,
 * isn't a second one. Who said it decides, never the words (lib/evidence/history-facts
 * `Channel`): dealer remarks, card badges, a paste naming no VIN, a listing feed and VinVerdict's own deep check never
 * clear a car, whatever provider and date they print. Bad news counts from anywhere except a suspicious repost, whose
 * price and claims stay its own. Never "accident-free": only "no accidents reported by <source> as of <date>".
 *
 * With the owner's buyer policy on (lib/profile), the same service also reads the policy's gates (lib/profile/gates): one
 * known fail leaves the car out with every reason, records that disagree need a review, anything unknown is still being
 * checked, and only a car with every gate passed can be best. The limits of his old searches (years, price, miles, miles a
 * year, seller) and the old price rating stop deciding; every safety rule above stays. With no policy nothing changes.
 */
import { knownCost, offerDoubt, priceCard, ratingHeld, sideOf, type PriceCard, type Side as OfferSide } from "@/lib/deal/offers";
import { feeIsExact } from "@/lib/deal/fees";
import { chargesTotal, isDealerFee } from "@/lib/deal/price-terms";
import { accidentsText, confidenceOf, dateWords, type Confidence, type HistoryFacts, type UseLabel } from "@/lib/evidence/history-facts";
import { markedPending, PENDING_TEXT } from "./ad-words";
import { deepState, deepWords, type DeepState } from "./deep-complete";
import type { DeepShown } from "./deep-result";
import { yearlyMiles } from "./match";
import { listingCheck } from "./listing-check";
import { badNews, fraudDoubt, isPassed, newAccountDoubt, ODOMETER_FLAG, sameSeller, saysAsMuch, titleDoubt, VIN_MATCH_TEXT, VIN_PARTIAL_FLAG, type Reviewed, type Sighting } from "./review";
import { listingKey } from "./run-view";
import { LEAST, NOT_PRICE_FLAG } from "./real-price";
import { DEEP_NEXT, gateRev, profileGates } from "@/lib/profile/gates";
import { NATIONWIDE_SEDAN, policyRev, type BuyerPolicy } from "@/lib/profile/policy";
import type { Gate, Money } from "@/lib/profile/types";

/** How fresh each fact must be for a pick. Something exactly this old has expired (review these with Amogh). */
export const POLICY = {
  /** The offer and its price: hours since a search last read it. */
  offerHours: 24,
  /** A "no accidents" summary: days from its own date (a report he marked: from the day he marked it). */
  zeroHistoryDays: 30,
  /** Clean-title evidence for a pick: days from its own date, else from when it was read. Bad news never expires. */
  titleDays: 30,
  /** Older clean-title evidence stays shown as history up to this many days, and never makes a pick. */
  titleHistoryDays: 90,
  /** Two prices for one VIN this far apart (dollars, or share of the lower) are a price to explain. A smaller gap is too when it changes the offer (`priceStory`). */
  priceGap: { dollars: 1_000, share: 0.08 },
} as const;

export type Outcome = "unavailable" | "excluded" | "review" | "checking" | "best";
/** Why, as a code: the counts and the audit use it, people read `reason`. */
export type ReasonCode =
  | "gone" | "not-confirmed"
  | "outside-search" | "passed" | "branded" | "accident-rule" | "stop" | "deep-skip" | "overpriced"
  | "accident" | "odometer" | "mileage-basis" | "title-risk" | "new-account" | "web-damage" | "taxi" | "use-conflict" | "two-sellers" | "pending" | "charges-over-limit" | "deep-against"
  | "no-vin" | "vin-no-answer" | "vin-partial" | "vin-not-matched" | "listing-unchecked" | "no-miles" | "no-typical" | "conditional-price"
  | "history-stale" | "history-unread" | "history-missing" | "one-source" | "title-missing" | "fees-missing" | "price-unsettled" | "not-a-price" | "offer-stale"
  | "policy-fail" | "policy-conflict" | "policy-pending"
  | "records-unread" | "deep-needed" | "deep-incomplete" | "deep-outdated" | "ai-pending" | "report-pending" | "deep-open"
  | "best";
export type AccidentState = "reported" | "conflict" | "none" | "stale" | "unavailable" | "unknown";
export type CheckStatus = "ok" | "concern" | "missing" | "unavailable" | "na";
export type CheckLine = { id: string; label: string; status: CheckStatus; text: string };

export type AccidentEvidence = {
  state: AccidentState;
  /** Accidents reported (the highest count a source gives, never a sum), null when reported without a number. */
  count: number | null;
  /** Something reported as "accident or damage", kind unknown. */
  damageOnly: boolean;
  /** Where each fact came from, in words ("AutoCheck via truecar.com, Oct 24, 2026"). Each provider once. */
  sources: string[];
  /** For "none": the history providers behind it, each once however many sites print its summary. Empty when none is named. */
  providers: string[];
  /** For "none": how the zero was read. Null otherwise. */
  confidence: Confidence | null;
  /** The headline in words: "4 accidents reported (AutoCheck, Oct 24, 2026)", "Accident history unavailable". */
  text: string;
};

export type Decision = {
  outcome: Outcome;
  code: ReasonCode;
  /** The biggest reason for the outcome, one line. */
  reason: string;
  /** The one thing to do next. */
  action: string;
  /** Bad news and open questions, most serious first. */
  concerns: string[];
  accident: AccidentEvidence;
  /** The title in words: "Clean title on record (Carfax)", "Clean title reported (AutoCheck)", "The ad says clean title". */
  title: { state: "record" | "summary" | "seller" | "branded" | "stale" | "unknown"; text: string };
  /** Prior use as each source labels it, and whether they disagree or flag a taxi. */
  use: { labels: UseLabel[]; conflict: boolean; taxiFrom: string | null };
  /** This VIN's own prices (this listing's first), and what's left to settle about them. */
  price: PriceStory;
  /** Its deep check, at this price and now (`deepWords` says it): a pick needs "complete". */
  deep: DeepState;
  /** When a search last read this offer (ISO). */
  confirmedAt: string;
  checks: CheckLine[];
  /** "2 checks returned, 1 concern, 1 unavailable". */
  tally: string;
  /** The buyer policy's requirements, one answer each, and the policy they're for. Only while it's on. */
  gates?: Gate[];
  policyRev?: string;
  /** What it would be without this reason, for one the searches haven't seen lately or that only asks too much: both are said first and hide the rest (./place). */
  behind?: { outcome: Outcome; code: ReasonCode; reason: string; action: string };
};

export type DecideContext = {
  now?: Date;
  /** His saved rules, when he has them: a reported accident is then outside his rules, not just a concern. */
  rules?: { noAccidents: boolean; cleanTitle: boolean } | null;
  /** The deep check's answer for this car (lib/searches/deep-lookup). Left out, the car can never be a pick. */
  deep?: DeepShown;
  /** The other found listings of this VIN (any search, any site), for history, use and price across listings. */
  twins?: Reviewed[];
  /** His own reports attached to this VIN (track `reports`), already bound to the VIN. */
  reports?: { facts: HistoryFacts; at: string; label: string }[];
  /** The owner's buyer policy (lib/profile/policy `policyFor`). A car the server stamped for it is judged by it even when this is left out. */
  policy?: BuyerPolicy | null;
  /** Judge everything but what it asks: for `Decision.behind`, never for a pick. */
  anyPrice?: boolean;
  /** This car's money, for the policy's value gate (lib/profile/money); else what its row carries. */
  money?: Money;
};

type Obs = { facts: HistoryFacts; where: string; at: string | null; confidence: Confidence };

const site = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "the listing";
  }
};
const dayMs = 86_400_000;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const vinOf = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
const time = (at: string | null | undefined) => (at ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00Z` : at) : NaN);

/**
 * How old evidence is, in ms: a bare date counts from its start (UTC), so it expires no later than it should. Null for a
 * missing, unreadable or future date (5 minutes of clock drift allowed): undated evidence is never fresh.
 */
export function ageOf(at: string | null | undefined, now: Date): number | null {
  const age = now.getTime() - time(at);
  return Number.isNaN(age) || age < -300_000 ? null : Math.max(0, age);
}
const within = (at: string | null | undefined, now: Date, limitMs: number) => {
  const age = ageOf(at, now);
  return age != null && age < limitMs;
};

/** A listing whose price and claims are only its own: a stop finding, an ownership or odometer doubt, a new account. */
export const suspicious = (r: Reviewed) => r.stop || fraudDoubt(r) || newAccountDoubt(r);
/** His pasted reports on a listing that name this VIN, or name none (then only a claim). One naming another VIN never counts. */
const reportsOn = (x: Reviewed) => (x.track?.reports ?? []).filter((a) => !a.vin || !vinOf(x) || a.vin.toUpperCase() === vinOf(x));
/**
 * A paste's facts with its channel. Text copied from a listing's page can carry the seller's remarks next to the
 * history section, and nothing tells them apart, so it's the listing's word: its bad news counts, its "no accidents"
 * never clears.
 */
const pasted = (a: { facts: HistoryFacts; vin?: string | null; offer?: unknown }): HistoryFacts => ({ ...a.facts, channel: a.offer ? "listing-text" : a.vin ? "owner-paste" : "owner-paste-novin" });
const bad = (f: HistoryFacts) => (f.accidents != null && f.accidents > 0) || f.accidents === null || !!f.damageReported;

/** Another listing of this VIN as a row that carries only what it said against the car (`Sighting.news`, his reports with bad news). */
const elsewhere = (r: Reviewed, s: Sighting): Reviewed =>
  ({
    url: s.url, source: s.source, vin: r.vin ?? r.car.vin ?? null, price: s.price, lastSeen: s.lastSeen ?? s.firstSeen ?? "", firstSeen: s.firstSeen ?? "", flags: [], stop: false, alsoOn: [], research: null, listing: null,
    car: { vin: r.vin ?? r.car.vin ?? null, miles: null, accident: null, ...(s.news ? { history: s.news } : {}) },
    track: { status: null, quote: null, note: "", at: s.lastSeen ?? "", reports: (s.track?.reports ?? []).flatMap((a) => { const f = badNews({ history: a.facts }); return f ? [{ ...a, facts: f }] : []; }) },
  }) as unknown as Reviewed;

/** Every history fact seen for this car: its listings' pages, his checks and reports, the deep check. */
function observations(r: Reviewed, all: Reviewed[], ctx: DecideContext): { obs: Obs[]; sellerNone: boolean; unread: Obs | null } {
  const obs: Obs[] = [];
  let sellerNone = false;
  let unread: Obs | null = null;
  for (const x of all) {
    const h = x.car.history;
    const where = site(x.url);
    // A suspicious repost's own words stay its own; the marketplace's history section and VIN records still count.
    const heard = x === r || !suspicious(x);
    const conf = h ? confidenceOf(h, !h.vin || !vinOf(x) || h.vin === vinOf(x)) : "claim";
    if (h?.unread && heard) unread = unread ?? { facts: h, where, at: x.lastSeen, confidence: "claim" };
    const summary = h && !h.unread && (h.accidents !== undefined || h.damageReported) && (heard || conf === "independent");
    if (summary) obs.push({ facts: h, where: h.provider ? `${h.provider} via ${where}` : where, at: h.asOf ?? (conf === "independent" ? null : x.lastSeen), confidence: conf });
    if (summary && h.accidents === 0 && conf === "claim") sellerNone = true;
    // The listing's own "accident reported" counts even when its summary says zero (they then disagree: a conflict).
    if (heard && x.car.accident === "reported" && !(summary && bad(h))) obs.push({ facts: { accidents: null }, where, at: x.lastSeen, confidence: "claim" });
    else if (heard && !summary && x.car.accident === "none") sellerNone = true;
    for (const a of reportsOn(x)) {
      const f = pasted(a);
      if (f.accidents !== undefined || f.damageReported) obs.push({ facts: f, where: a.label, at: f.asOf ?? null, confidence: confidenceOf(f) });
    }
    if (x.track?.history === "clean") obs.push({ facts: { accidents: 0, title: "clean", channel: "owner-check" }, where: "your history check", at: x.track.historyAt ?? x.track.at, confidence: "owner-reviewed" });
    if (x.research?.verdict === "damage") obs.push({ facts: { damageReported: true }, where: x.research.source?.label ?? "a web record of this VIN", at: x.research.at, confidence: "independent" });
    if (heard && ((x.listing?.accident && x.car.accident !== "reported" && !(summary && bad(h))) || x.flags.some((f) => f.level !== "good" && /\baccident|record of damage/i.test(f.text)))) obs.push({ facts: { accidents: null }, where, at: x.lastSeen, confidence: "claim" });
  }
  for (const a of ctx.reports ?? []) obs.push({ facts: { ...a.facts, channel: "owner-paste" }, where: a.label, at: a.facts.asOf ?? null, confidence: "owner-reviewed" });
  // The deep check only adds bad news: its "none" rests on evidence already counted above, or on none.
  const d = ctx.deep;
  if (d?.fit.accident.status === "reported") obs.push({ facts: { accidents: null }, where: d.fit.accident.from ?? "the deep check", at: d.at, confidence: "claim" });
  return { obs, sellerNone, unread };
}

/** Newest first; ties by the bigger count, then the source's name: never by which page was read first. */
const newest = (a: Obs, b: Obs) => (time(b.at) || 0) - (time(a.at) || 0) || (b.facts.accidents ?? 0) - (a.facts.accidents ?? 0) || (a.where < b.where ? -1 : a.where > b.where ? 1 : 0);

function accidentsFor(r: Reviewed, all: Reviewed[], ctx: DecideContext, now: Date): AccidentEvidence {
  const { obs, sellerNone, unread } = observations(r, all, ctx);
  const positive = obs.filter((o) => bad(o.facts)).sort(newest);
  const zeros = obs.filter((o) => o.facts.accidents === 0 && !o.facts.damageReported && o.confidence !== "claim").sort(newest);
  // One provider counts once, however many sites print its summary (two aggregators citing AutoCheck are one source);
  // the one that gives its date speaks for it.
  const byProvider = new Map<string, Obs>();
  for (const o of [...positive, ...zeros].sort((a, b) => Number(!!b.facts.asOf) - Number(!!a.facts.asOf) || newest(a, b))) {
    const k = o.facts.provider ?? o.where;
    if (!byProvider.has(k)) byProvider.set(k, o);
  }
  const sources = [...byProvider.values()].map((o) => `${o.where}${o.facts.asOf ? `, ${dateWords(o.facts.asOf)}` : ""}`);
  // Counts are never added up. Where they differ the highest stated one leads, each source listed with its own.
  const counted = positive.filter((o) => o.facts.accidents != null && o.facts.accidents > 0).sort((a, b) => b.facts.accidents! - a.facts.accidents! || Number(!!b.facts.asOf) - Number(!!a.facts.asOf));
  const count = counted[0]?.facts.accidents ?? null;
  const damageOnly = !counted.length && positive.some((o) => o.facts.damageReported) && !positive.some((o) => o.facts.accidents === null);
  const base = { count: null as number | null, damageOnly: false, sources, providers: [] as string[], confidence: null };
  if (positive.length && zeros.length) {
    return { ...base, state: "conflict", count, damageOnly, text: `History sources disagree: ${count ? `${count} accident${count === 1 ? "" : "s"} reported` : "an accident or damage reported"} by one, none by another` };
  }
  if (positive.length) {
    const top = counted[0] ?? positive[0];
    const text = accidentsText({ accidents: count ?? (damageOnly ? undefined : null), damageReported: damageOnly ? true : undefined, provider: top.facts.provider ?? null, asOf: top.facts.asOf ?? null })
      ?? "Accident reported";
    return { ...base, state: "reported", count, damageOnly, text: `${text.replace(/\.$/, "")}${/\(/.test(text) ? "" : ` (${top.where})`}` };
  }
  const fresh = zeros.filter((o) => within(o.at, now, POLICY.zeroHistoryDays * dayMs));
  // An independent source before his own reading; the newest of each.
  const z = fresh.find((o) => o.confidence === "independent") ?? fresh[0];
  if (z) return { ...base, state: "none", count: 0, confidence: z.confidence, providers: [...new Set(fresh.flatMap((o) => o.facts.provider ?? []))].sort(), text: `No accidents reported by ${z.where} as of ${dateWords(z.at!)}${z.confidence === "owner-reviewed" ? " (owner reviewed)" : ""}` };
  if (zeros.length) {
    const old = zeros[0];
    const why = !old.at || Number.isNaN(time(old.at)) ? "gives no date, so it can't be relied on" : ageOf(old.at, now) == null ? `is dated ${dateWords(old.at)}, in the future: it can't be relied on` : `is from ${dateWords(old.at)}, too old to rely on (${POLICY.zeroHistoryDays} days at most)`;
    return { ...base, state: "stale", text: `"No accidents" from ${old.where} ${why}` };
  }
  if (unread) return { ...base, state: "unavailable", sources: [], text: `Accident history unavailable: the listing shows ${unread.facts.provider ?? "a history"} summary${unread.facts.asOf ? ` (${dateWords(unread.facts.asOf)})` : ""} that couldn't be read` };
  return { ...base, state: "unknown", sources: [], text: sellerNone ? "Accident history unavailable (the listing says \"no accidents\", but no history report confirms it)" : "Accident history unavailable" };
}

/** The accident evidence for a car's listings (the first is the car itself). */
export function accidentEvidence(all: Reviewed[], ctx: DecideContext = {}): AccidentEvidence {
  return accidentsFor(all[0], all, ctx, ctx.now ?? new Date());
}

function titleOf(all: Reviewed[], r: Reviewed, ctx: DecideContext, now: Date): Decision["title"] {
  const heard = all.filter((x) => x === r || !suspicious(x));
  const reports = [...all.flatMap((x) => reportsOn(x).map((a) => ({ ...a, facts: pasted(a) }))), ...(ctx.reports ?? []).map((a) => ({ ...a, vin: "bound", facts: { ...a.facts, channel: "owner-paste" as const } }))];
  if (heard.some((x) => x.car.titleBranded || x.car.history?.title === "branded") || all.some((x) => x.track?.history === "problem" || x.track?.nicb === "record") || reports.some((a) => a.facts.title === "branded")) return { state: "branded", text: "Branded title reported" };
  // Each piece of clean-title evidence with its own date; the strongest one still fresh.
  const proof: { state: "record" | "summary"; at: string | null; text: string }[] = [
    ...reports.filter((a) => a.facts.title === "clean" && confidenceOf(a.facts) === "owner-reviewed").map((a) => ({ state: "record" as const, at: a.facts.asOf ?? a.at, text: `Clean title (${a.label}${a.facts.asOf ? `, ${dateWords(a.facts.asOf)}` : ""}, owner reviewed)` })),
    ...all.filter((x) => x.track?.history === "clean").map((x) => ({ state: "record" as const, at: x.track!.historyAt ?? x.track!.at, text: "Clean title (your history check, owner reviewed)" })),
    ...heard.filter((x) => x.car.cleanTitle === true && (x.source === "dealer" || x.source === "private seller")).map((x) => ({ state: "record" as const, at: x.lastSeen, text: "Clean title on record (Carfax, via the dealer feed)" })),
    ...all.map((x) => x.car.history).filter((h): h is HistoryFacts => h?.title === "clean" && h.channel === "history-section" && !!h.provider).map((h) => ({ state: "summary" as const, at: h.asOf ?? h.seenAt ?? null, text: `Clean title reported (${h.provider}${h.asOf ? `, ${dateWords(h.asOf)}` : ""})` })),
  ];
  const fresh = proof.find((p) => within(p.at, now, POLICY.titleDays * dayMs));
  if (fresh) return { state: fresh.state, text: fresh.text };
  // Past that, history only: shown with its date, never enough for a pick.
  const older = proof.find((p) => within(p.at, now, POLICY.titleHistoryDays * dayMs));
  if (older) return { state: "stale", text: `${older.text}: over ${POLICY.titleDays} days old, so it's history, not proof of today's title. Check it again` };
  if (proof.length) return { state: "stale", text: `${proof[0].text}: over ${POLICY.titleHistoryDays} days old or undated, check it again` };
  if (heard.some((x) => x.car.cleanTitle === true || x.car.history?.title === "clean") || reports.some((a) => a.facts.title === "clean")) return { state: "seller", text: "Clean title reported by the listing, not on record" };
  return { state: "unknown", text: "Title not confirmed" };
}

export const USE_WORD: Record<UseLabel, string> = { personal: "personal", "non-personal": "non-personal", rental: "rental", fleet: "fleet", commercial: "commercial", lease: "lease", taxi: "taxi" };

function priorUse(all: Reviewed[], r: Reviewed, ctx: DecideContext): Decision["use"] {
  const said = [
    ...all.filter((x) => x === r || !suspicious(x)).map((x) => x.car.history),
    ...all.flatMap((x) => reportsOn(x).map((a) => a.facts)),
    ...(ctx.reports ?? []).map((a) => a.facts),
  ].filter((h): h is HistoryFacts => !!h?.use?.length);
  const labels = [...new Set(said.flatMap((h) => h.use!))].sort();
  const taxi = said.filter((h) => h.use!.includes("taxi"));
  return { labels, conflict: labels.includes("personal") && labels.some((u) => u !== "personal"), taxiFrom: taxi.length ? taxi.map((h) => h.provider).filter(Boolean).sort()[0] ?? "A listing" : null };
}

/** The free history report the dealer links for this car: found on its listing, or in the dealer feed. */
export function freeReport(r: Pick<Reviewed, "dealerReport" | "car">): { url: string; label: "Carfax" | "AutoCheck" } | null {
  if (r.dealerReport) return r.dealerReport;
  const u = r.car.carfaxUrl;
  return u && /^https:\/\/(?:[a-z0-9-]+\.)*carfax\.com\//i.test(u) ? { url: u, label: "Carfax" } : null;
}

/** Every history summary of this VIN with who said it: other listings' sections, his pasted reports. Another VIN's never. */
function summaries(r: Reviewed, all: Reviewed[], ctx: DecideContext): Obs[] {
  return [
    ...all.filter((x) => x.car.history && (x === r || !suspicious(x) || confidenceOf(x.car.history) === "independent") && !(x.car.history.vin && vinOf(x) && x.car.history.vin !== vinOf(x)))
      .map((x) => ({ facts: x.car.history!, where: site(x.url), at: x.car.history!.asOf ?? null, confidence: confidenceOf(x.car.history!) })),
    ...all.flatMap((x) => reportsOn(x).map((a) => ({ facts: pasted(a), where: a.label, at: a.facts.asOf ?? null, confidence: confidenceOf(pasted(a)) }))),
    ...(ctx.reports ?? []).map((a) => ({ facts: { ...a.facts, channel: "owner-paste" as const }, where: a.label, at: a.facts.asOf ?? null, confidence: "owner-reviewed" as const })),
  ];
}
const naming = (o: Obs) => (o.facts.provider === "Carfax" ? "CARFAX" : o.facts.provider ?? "The history summary");

/**
 * His miles-a-year limit against two figures: the ad's miles over the model year's age, and the owner's rate a history
 * report documents. They differ (a 2013 first titled in February 2014 has had a year less to drive), and the first is only
 * a stand-in: on opposite sides of the limit, he decides, with both named; both over, it's outside his search. A rate that
 * lets a car in must come from a report (never the listing's words); one that puts it out counts from anywhere. A high
 * rate is miles, nothing else: never a sign of taxi, fleet or rideshare use.
 */
function mileageBasis(r: Reviewed, said: Obs[], now: Date): { state: "split" | "over"; text: string } | null {
  const limit = r.maxPerYear ?? null;
  const byYear = yearlyMiles(r.car, now);
  if (limit == null || byYear == null) return null;
  const rates = said.filter((o) => o.facts.milesPerYear != null).sort((a, b) => b.facts.milesPerYear! - a.facts.milesPerYear!);
  const over = rates.find((o) => o.facts.milesPerYear! > limit);
  const rate = over ?? (byYear > limit ? rates.find((o) => o.confidence !== "claim") : undefined);
  if (!rate) return null;
  const n = (x: number) => Math.round(x).toLocaleString("en-US");
  return {
    state: over && byYear > limit ? "over" : "split",
    text: `${naming(rate)} estimates ${n(rate.facts.milesPerYear!)} miles a year; by model year it's ${n(byYear)}; your limit is ${n(limit)}`,
  };
}

/** The ad shows this many miles fewer than a dated reading on a report: a doubt. Less is an ad written a few weeks or miles ago, never a rollback. */
const REPORT_MILES_GAP = 1_000;
/** What a report says is wrong with the odometer, or null: its own words, or a dated reading well above the ad's miles. */
function odometerDoubt(r: Reviewed, said: Obs[]): string | null {
  const flagged = said.find((o) => o.facts.odometerProblem);
  if (flagged) return `${naming(flagged)} reports an odometer problem`;
  const top = said.filter((o) => o.facts.provider && o.facts.lastReading).sort((a, b) => b.facts.lastReading!.miles - a.facts.lastReading!.miles)[0];
  const read = top?.facts.lastReading;
  if (!read || r.car.miles == null || read.miles - r.car.miles < REPORT_MILES_GAP) return null;
  return `${naming(top)} shows ${read.miles.toLocaleString("en-US")} miles on ${dateWords(read.date)}, more than the ad's ${r.car.miles.toLocaleString("en-US")}`;
}

export type Offer = { price: number; site: string; url: string | null; feesIncluded: boolean; /** The dealer's fee it states on top. */ fee?: number; /** Read by him and pasted, not by a search. */ pasted?: true };
export type PriceStory = {
  /** This listing's first, then the VIN's other credible ones, each site and price once. */
  offers: Offer[];
  /** Said about them: a gap to explain, or one the stated fees explain. */
  note: string | null;
  /** The difference changes the offer: its price isn't settled. */
  unsettled: boolean;
  /** Another listing of it by the same seller fits his limit with its fees. */
  fitsElsewhere: boolean;
  /** Why this listing's price can't be taken as the cash price: a condition, or its page's own dates (lib/deal/offers). */
  doubt: string | null;
  /** The offers side by side, when there's something to confirm about them. */
  card: PriceCard | null;
  /** Its plausible prices fall on both sides of his limit, a typical price or a deal line: no price rating. */
  held: string | null;
  /** Two sellers, far apart. */
  twoSellers: boolean;
  /** Required charges its own ad puts on top of the price. */
  charges: number;
};

/**
 * What this VIN's own prices say. Two prices are reconciled only when both sides' fees are known and the totals agree;
 * a gap is never assumed to be a particular fee. An unreconciled one leaves the price unsettled when it's large
 * (POLICY.priceGap), or when it changes something: one side of his limit or of a typical price and the other not, or
 * one price with the dealer's fees and the other without a word about them.
 */
function priceStory(r: Reviewed, others: Reviewed[], all: Reviewed[], now: Date): PriceStory {
  const docKnown = r.car.fee?.amount != null;
  const charges = r.car.feesIncluded ? 0 : chargesTotal({ charges: (r.car.priceTerms?.charges ?? []).filter((c) => !docKnown || !isDealerFee(c.label)) });
  type Side = OfferSide & { r: Reviewed | null };
  const side = (x: Reviewed): Side => ({ ...sideOf(x, site(x.url), confirmedWords(x.car.priceTerms?.readAt ?? x.lastSeen)), r: x });
  const bare = { private: false, state: null, fee: null, charges: [], terms: null, seen: null, r: null };
  const known = new Set(others.map((x) => x.url));
  const rest: Side[] = [
    ...others.map(side),
    ...r.alsoOn.filter((a) => !known.has(a.url) && a.url !== r.url && a.price >= LEAST * r.price).map((a) => ({ ...bare, price: a.price, site: site(a.url), url: a.url, feesIncluded: false, total: null })),
    ...all.flatMap((x) => reportsOn(x)).filter((a) => a.vin && a.offer?.price).map((a) => ({ ...bare, price: a.offer!.price!, site: a.offer!.site, url: a.offer!.url, feesIncluded: a.offer!.feesIncluded === true, total: a.offer!.feesIncluded === true ? a.offer!.price : null, seen: confirmedWords(a.at), pasted: true as const })),
  ].filter((o, k, a) => a.findIndex((y) => y.site === o.site && y.price === o.price) === k).sort((a, b) => a.price - b.price || (a.site < b.site ? -1 : 1));
  const own = side(r);
  const far = (a: number, b: number) => Math.abs(a - b) >= POLICY.priceGap.dollars || (Math.min(a, b) > 0 && Math.abs(a - b) / Math.min(a, b) >= POLICY.priceGap.share);
  const settled = (o: Side) => own.total != null && o.total != null && Math.abs(own.total - o.total) <= 1;
  // The same asking price is a different offer when one page adds a fee and the other says it's included.
  const differs = rest.filter((o) => o.price !== own.price || (own.total != null && o.total != null && !settled(o)));
  const crosses = (limit: number | null | undefined, o: Side) => limit != null && limit > 0 && (own.price <= limit !== o.price <= limit || knownCost(own) <= limit !== knownCost(o) <= limit);
  const open = differs.filter((o) => !settled(o));
  const matters = open.filter((o) => far(o.price, own.price) || crosses(r.budget, o) || crosses(r.typical, o) || (r.cuts ?? []).some((n) => knownCost(own) <= n !== knownCost(o) <= n) || o.feesIncluded !== own.feesIncluded);
  const doubt = offerDoubt(own.terms, now);
  const held = matters.length || doubt ? ratingHeld([own, ...open], now, { budget: r.budget, typical: r.typical, cuts: r.cuts }) : null;
  // A "dealer" that is only the listing site's own name (an aggregator that hid the dealer) is an unknown seller.
  const named = (x: Reviewed) => (x.car.dealer && x.car.dealer.toLowerCase().replace(/^www\./, "") !== site(x.url) ? x : { car: { ...x.car, dealer: null } });
  const twoSellers = open.some((o) => o.r && !sameSeller(named(r), named(o.r)) && far(o.price, own.price));
  const prices = [own.price, ...open.map((o) => o.price)];
  const [lo, hi] = [Math.min(...prices), Math.max(...prices)];
  const compared = open.length > 0 && [own, ...open].every((o) => o.total != null);
  const [least, most] = [Math.min(...[own, ...open].map(knownCost)), Math.max(...[own, ...open].map(knownCost))];
  const note = matters.length && compared
    ? twoSellers ? `Listed by different sellers: ${money(least)} to ${money(most)} before tax, each with its own fees (${money(most - least)} apart)` : `${open.length === 1 ? "Two prices" : "Prices"} before tax, each with its own fees: ${money(least)} ${open.length === 1 ? "and" : "to"} ${money(most)} (${money(most - least)} apart)`
    : matters.length
    ? `Listed at ${money(lo)} to ${money(hi)} ${twoSellers ? "by different sellers" : "on different sites"} (${money(hi - lo)} apart), fees unclear`
    : differs.length && !open.length ? `Listed at ${money(Math.min(own.price, ...differs.map((o) => o.price)))} to ${money(Math.max(own.price, ...differs.map((o) => o.price)))}: the stated fees explain the difference` : null;
  // Shown as a card once every open offer is on the same money, or when a page's own terms put its price in doubt.
  const doubts = [own, ...rest].some((o) => offerDoubt(o.terms, now));
  const card = doubts || (matters.length && compared) ? priceCard(doubts ? [own, ...rest] : [own, ...open], now, held) : null;
  const strip = (o: Side): Offer => ({ price: o.price, site: o.site, url: o.url, feesIncluded: o.feesIncluded, ...(o.fee != null ? { fee: o.fee } : {}), ...(o.pasted ? { pasted: true as const } : {}) });
  return { offers: [strip(own), ...rest.map(strip)], note, unsettled: matters.length > 0, fitsElsewhere: !twoSellers && r.budget != null && open.some((o) => o.total != null && o.total <= r.budget!), doubt, card, held, twoSellers, charges };
}

/** Made once: a new one for every date took most of a second on a full board (2026-12-26). */
const EASTERN = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
/** "Dec 24, 9:05 AM" (Eastern): when a search last read an offer. */
export const confirmedWords = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "an unknown time" : EASTERN.format(d);
};

/**
 * What a deep check rests on besides the price, the miles and the VIN, as one short code: this car's fees, history, title
 * and use as known without the check itself. Its answer carries it (`DeepResult.rev`), and counts only while it's the same:
 * a review written before the history was known isn't a review of this car as it's now known (2026-12-26).
 */
export function evidenceRev(r: Reviewed, d: Pick<Decision, "accident" | "title" | "use" | "price" | "gates" | "policyRev">): string {
  const fee = r.car.feesIncluded === true ? "in" : r.car.fee?.amount != null && feeIsExact(r.car.fee) ? `${r.car.fee.amount}` : "?";
  // Under a buyer policy: which one, and where each gate stood. Not the evidence's dates: a summary redated every day isn't news.
  return [...(d.policyRev ? [`${d.policyRev} ${gateRev(d.gates ?? [])}`] : []), `fee ${fee}+${d.price.charges}${d.price.doubt ? " doubt" : ""}`, `history ${d.accident.state} ${d.accident.count ?? "-"}`, `title ${d.title.state}`, `use ${d.use.taxiFrom ? "taxi" : d.use.conflict ? "conflict" : "-"}`].join("|").slice(0, 120);
}

/** The car without the limits of the search that found it: under a buyer policy only the policy's own limits count. */
const underPolicy = (r: Reviewed, p: BuyerPolicy): Reviewed => ({ ...r, budget: p.hardPriceCeilingUsd, maxPerYear: null, car: { ...r.car, miss: undefined } });

/** The decision for one found car. */
export function decide(row: Reviewed, ctx: DecideContext = {}): Decision {
  const policy = ctx.policy ?? (row.buyer ? NATIONWIDE_SEDAN : null);
  const r = policy ? underPolicy(row, policy) : row;
  // The review's own clock (deterministic: a re-render doesn't change a decision), else now.
  const now = ctx.now ?? (r.checkedAt ? new Date(r.checkedAt) : new Date());
  const vin = vinOf(r);
  const twins = (ctx.twins ?? []).filter((t) => t !== row && vin && vinOf(t) === vin);
  // The same listing can be a row in two searches, each with its own tracker: every row's checks and reports count.
  const live = [r, ...(r.merged ?? []), ...twins.flatMap((t) => [t, ...(t.merged ?? [])])];
  // And what any other listing of this VIN ever said against it: outside his search now, in a paused search, or not seen
  // for weeks. Bad news never expires with the listing that carried it.
  const all = [...live, ...(r.outside ?? []).filter((s) => !live.some((x) => saysAsMuch(x, s))).map((s) => elsewhere(r, s))];
  const accident = accidentsFor(r, all, ctx, now);
  const title = titleOf(all, r, ctx, now);
  const use = priorUse(all, r, ctx);
  // For prices each other listing once, as last read; this listing's row in another search isn't another price.
  const others = live.slice(1).filter((x) => listingKey(x.url) !== listingKey(r.url) && !suspicious(x)).sort((a, b) => (time(b.lastSeen) || 0) - (time(a.lastSeen) || 0));
  const price = priceStory(r, others.filter((x, k) => others.findIndex((y) => listingKey(y.url) === listingKey(x.url)) === k), live, now);
  // The offer as last read at this price, by this listing or its copy on another site.
  const confirmedAt = [r, ...(r.merged ?? [])].filter((x) => x.price === r.price).map((x) => x.lastSeen).sort((a, b) => (time(b) || 0) - (time(a) || 0))[0];
  const offerFresh = within(confirmedAt, now, POLICY.offerHours * 3_600_000);
  const deep = deepState(ctx.deep, r.price, now, r.car.miles, ctx.deep?.rev ? evidenceRev(r, decide(row, { ...ctx, deep: undefined })) : null);
  const said = summaries(r, all, ctx);
  // The free check of the listing's own words: worked out by the review, or here when this row came without one.
  const words = r.listing !== undefined ? r.listing : listingCheck(r);
  const basis = mileageBasis(r, said, now);
  const totalLoss = said.find((o) => o.facts.totalLoss) ?? null;
  const reportOdo = odometerDoubt(r, said);
  // One VIN, one odometer: a reading that went down on any believable listing of it holds them all, also the one with
  // more miles (2026-12-26: 97,800 then 64,200, and the 97,800 one was still a pick).
  const wentDown = (x: Reviewed) => x.flags.some((f) => f.text.startsWith(ODOMETER_FLAG));
  const odoDoubt = fraudDoubt(r) || !!reportOdo || live.some((x) => wentDown(x) && !x.stop && !newAccountDoubt(x));
  const concerns: string[] = [];
  const checks: CheckLine[] = [];
  const check = (id: string, label: string, status: CheckStatus, text: string) => checks.push({ id, label, status, text });
  const useWords = use.labels.map((u) => USE_WORD[u]);
  const useNote = use.conflict ? `Prior-use labels differ across sites (${useWords.join(" vs ")})` : null;
  const taxiNote = use.taxiFrom ? `${use.taxiFrom} flags taxi use (when and for how long isn't said)` : null;

  // --- the checks, in a fixed order ---
  const realVin = /^[A-HJ-NPR-Z0-9]{17}$/.test(vin);
  const vinOk = r.flags.some((f) => f.text === VIN_MATCH_TEXT);
  const vinPartial = r.flags.some((f) => f.text.startsWith(VIN_PARTIAL_FLAG));
  const vinText = !realVin ? "No VIN in the listing" : vinOk ? "The VIN decodes to the ad's year, make and model (NHTSA)" : vinPartial ? "NHTSA decoded only part of this VIN" : r.vinStatus === "no-answer" ? "NHTSA hasn't answered for this VIN yet" : "VIN not matched to NHTSA's record yet";
  check("vin", "VIN", !realVin ? "missing" : vinOk ? "ok" : r.vinStatus === "no-answer" ? "unavailable" : "missing", vinText);
  const listed = r.gone ? "Taken down" : r.maybeSold ? `Not confirmed since ${confirmedWords(confirmedAt)}` : offerFresh ? `Confirmed ${confirmedWords(confirmedAt)}` : `Last confirmed ${confirmedWords(confirmedAt)}, over ${POLICY.offerHours} hours ago`;
  check("listed", "Still listed", r.gone || r.maybeSold ? "unavailable" : offerFresh ? "ok" : "missing", listed);
  const miles = r.car.miles;
  const milesOk = miles != null && miles >= 100;
  check("miles", "Miles", milesOk ? "ok" : "missing", milesOk ? `${miles.toLocaleString("en-US")} miles` : "Miles not stated");
  const condition = r.car.priceTerms?.condition ?? null;
  // A price that isn't settled can't be too high either: it's a question, not a reason to leave the car out.
  // Under a buyer policy its value gate judges the price, by the cost at home.
  const overpay = r.tier === "overpay" && !price.held && !policy && !ctx.anyPrice;
  // His limit is before tax and with every required charge (2026-12-26: $14,200 plus an $895 dealer fee is $15,095, over a
  // $14,500 limit). A fee already in the price isn't added again, and a state's maximum isn't what this dealer charges.
  const docFee = r.car.feesIncluded ? 0 : r.car.fee?.amount ?? 0;
  const exactFee = !r.car.fee || feeIsExact(r.car.fee);
  const required = price.charges + (exactFee ? docFee : 0);
  // The same seller's other ad fitting it, fees included, makes that a question to settle, not a reason to leave the car.
  const passes = (add: number) => add > 0 && r.budget != null && r.price <= r.budget && r.price + add > r.budget;
  const overWithCharges = passes(price.charges) || (passes(required) && !(price.unsettled && price.fitsElsewhere));
  const priceBad = overpay || price.unsettled || overWithCharges || !!price.doubt;
  check("price", "Price", r.typical == null && !policy ? "missing" : priceBad ? "concern" : "ok",
    overpay ? "Priced over most similar cars" : price.doubt ? price.doubt : overWithCharges ? `${money(r.price)} plus ${money(required)} in required charges` : price.unsettled ? price.note! : policy ? "No open question about its asking price" : r.typical == null ? "No typical price to compare with" : "Priced against similar cars");
  // Only a maximum is known, and at that maximum it would pass his limit: what the dealer really charges decides.
  const feeDecides = !exactFee && r.budget != null && r.price <= r.budget && r.price + price.charges + docFee > r.budget;
  const feeKnown = r.car.feesIncluded === true || (r.car.fee?.amount != null && !feeDecides) || r.car.seller === "private";
  check("fees", "Fees", feeKnown ? "ok" : "missing", r.car.feesIncluded === true ? "Price includes the dealer's fees" : r.car.seller === "private" ? "Private sale: no dealer fees" : r.car.fee?.source === "dealer" && r.car.fee.amount != null ? `${money(r.car.fee.amount)} dealer fee, stated on the dealer's own site` : r.car.fee?.source === "ad" && r.car.fee.amount != null ? `${money(r.car.fee.amount)} dealer fee, stated in the listing` : feeKnown ? "Dealer fee looked up" : r.car.priceTerms?.feeOpen ? `${r.car.priceTerms.feeOpen}: ask for an itemized quote` : "Fees not stated: ask for an itemized out-the-door quote");
  const titleOk = title.state === "record" || title.state === "summary";
  check("title", "Title", title.state === "branded" ? "concern" : titleOk ? "ok" : "missing", title.text);
  const hurt = accident.state === "reported" || accident.state === "conflict";
  // Two independent origins behind a pick: the offer, and a history provider that names itself. One provider on three sites
  // is one; NHTSA's decode of the VIN says nothing about the car's past; his own tick, without the report, names nobody.
  const unnamed = accident.state === "none" && !accident.providers.length;
  check("accidents", "Accidents", hurt ? "concern" : accident.state === "none" ? (unnamed ? "missing" : "ok") : accident.state === "unavailable" ? "unavailable" : "missing", unnamed ? `${accident.text}: its report isn't attached, so nothing names who said it` : accident.text);
  check("use", "Prior use", useNote || taxiNote ? "concern" : useWords.length ? "ok" : "na", [taxiNote, useNote].filter(Boolean).join(". ") || (useWords.length ? `${useWords.join(", ")} use reported` : "Not reported"));
  const odo = r.flags.find((f) => /^Miles went down|^A dealer lists/.test(f.text))?.text ?? reportOdo ?? "Odometer or ownership doubt";
  check("odometer", "Odometer", odoDoubt ? "concern" : "ok", odoDoubt ? odo : "No conflicting reading seen");

  // --- the buyer policy's gates ---
  const wrongVin = (x: Reviewed) => (x.flags ?? []).find((f) => f.level === "stop" && /^The VIN .*(?:decodes to a different car|fails its check digit)/.test(f.text))?.text ?? null;
  const decodedOther = wrongVin(r);
  // An ad that names a branded title gets a serious warning for it, which would make it "suspicious" and unheard. The gates
  // read only bad news from another ad, so they hear every one but an ad whose VIN is another car's.
  const heard = policy ? all.filter((x) => x === r || !wrongVin(x)) : [];
  const gates = policy ? profileGates(r, heard, {
    policy, now, said, hurt: observations(r, all, ctx).obs, price, titleBranded: title.state === "branded" || heard.some((x) => x.car.titleBranded || x.car.history?.title === "branded"),
    confirmed: { fresh: offerFresh, text: listed }, vin: { state: decodedOther ? "conflict" : realVin && vinOk ? "match" : "unknown", text: decodedOther ?? vinText },
    feeKnown, odometer: odoDoubt ? odo : null, deepComplete: deep.state === "complete", money: ctx.money ?? r.buyer?.money,
  }) : null;
  const inState = (s: Gate["state"]) => (gates ?? []).filter((g) => g.state === s);

  // --- concerns, most serious first ---
  concerns.push(...inState("fail").map((g) => g.text), ...inState("conflict").map((g) => g.text));
  if (hurt) concerns.push(`${accident.text}. Severity unknown`);
  if (title.state === "branded") concerns.push("Branded title reported");
  if (totalLoss) concerns.push(`${naming(totalLoss)} reports a total loss`);
  if (odoDoubt) concerns.push(odo);
  // A dated clean title on record is said, never called missing: it doesn't settle the question by itself (`TITLE_RECORD_ON`).
  const doubt = titleDoubt(r);
  const titleAsk = doubt && (title.state === "record" || title.state === "summary") ? doubt.replace(/, and its title isn't on record yet$/, `. ${title.text}: the low price still isn't explained`) : doubt;
  if (titleAsk) concerns.push(titleAsk);
  if (newAccountDoubt(r)) concerns.push("A new Facebook account selling well under typical");
  if (taxiNote) concerns.push(taxiNote);
  if (useNote && gates?.find((g) => g.id === "use")?.state !== "pass") concerns.push(useNote);
  if (overWithCharges) concerns.push(`${money(r.price)} plus ${money(required)} in required charges is ${money(r.price + required)}, over your ${money(r.budget!)} limit`);
  if (basis) concerns.push(basis.text);
  const pending = [r, ...(r.merged ?? [])].some((x) => markedPending(x.car.adText)) || !!ctx.deep?.open?.includes(PENDING_TEXT);
  if (pending) concerns.push(PENDING_TEXT);
  if (price.doubt) concerns.push(condition && condition !== "a printed copy of the page" ? `${price.doubt}: the cash price isn't given` : price.doubt);
  if (price.unsettled) concerns.push(price.note!);
  if (r.research?.verdict === "problem") concerns.push(r.research.headline);
  if (deep.state === "against") concerns.push(ctx.deep?.report?.call === "not-as-listed" ? "The deep check says don't buy it as listed" : "The deep check said skip");

  const returned = checks.filter((c) => c.status === "ok" || c.status === "concern").length;
  const flagged = checks.filter((c) => c.status === "concern").length;
  const unav = checks.filter((c) => c.status === "unavailable").length;
  const tally = [`${returned} check${returned === 1 ? "" : "s"} returned`, flagged ? `${flagged} concern${flagged === 1 ? "" : "s"}` : null, unav ? `${unav} unavailable` : null].filter(Boolean).join(", ");
  const out = (outcome: Outcome, code: ReasonCode, reason: string, action: string): Decision => ({ outcome, code, reason, action, concerns: policy ? [...new Set(concerns)] : concerns, accident, title, use, price, deep, confirmedAt, checks, tally, ...(policy && gates ? { gates, policyRev: policyRev(policy) } : {}) });
  const free = freeReport(r);
  const askHistory = free ? `Open the dealer's free ${free.label} and paste it here` : "Ask the seller for the full Carfax or AutoCheck, or paste the history here";

  // 1. Unavailable.
  if (r.gone) return out("unavailable", "gone", "Its listing was taken down", "Nothing to do unless it's relisted");
  if (r.maybeSold) {
    const seen = decide({ ...row, maybeSold: false }, { ...ctx, now, twins });
    const { outcome, code, reason, action } = seen.behind ?? seen;
    return { ...out("unavailable", "not-confirmed", `Not confirmed since ${confirmedWords(confirmedAt)}: that doesn't mean it sold`, "Open the listing to see if it's still there"), behind: { outcome, code, reason, action } };
  }
  // 2. Excluded.
  // Over his miles a year by model year only, with a report's own figure under it: his to decide (below), not left out.
  if (basis?.state === "over") return out("excluded", "outside-search", `Over your miles a year either way: ${basis.text}`, "Nothing to do");
  if (r.car.miss && !(r.car.miss === "perYear" && basis)) return out("excluded", "outside-search", "Outside your search", "Nothing to do");
  if (isPassed(r)) return out("excluded", "passed", "You said Not interested", "Put it back if you change your mind");
  if (title.state === "branded") return out("excluded", "branded", "Branded title reported", "Skip it");
  if (totalLoss) return out("excluded", "stop", `${naming(totalLoss)} reports a total loss`, "Skip it");
  if (hurt && ctx.rules?.noAccidents) return out("excluded", "accident-rule", `Excluded by your accident filter: ${accident.text}`, "Kept here with its report; skip it unless you change your rules");
  if (words?.serious.length) return out("excluded", "stop", `The free listing check found: ${words.serious.slice(0, 2).join("; ")}`, "Skip it");
  const serious = r.flags.find((f) => f.level === "stop" && !f.text.startsWith(NOT_PRICE_FLAG));
  if ((r.stop && (serious || !r.notPrice)) || r.check?.level === "stop") return out("excluded", "stop", serious?.text ?? r.check?.text ?? "A serious warning", "Skip it");
  if (ctx.deep?.decision === "skip" || ctx.deep?.report?.call === "skip") return out("excluded", "deep-skip", `The deep check said skip${ctx.deep.reasons[0] ? `: ${ctx.deep.reasons[0]}` : ""}`, "Skip it");
  const failed = inState("fail").filter((g) => !ctx.anyPrice || g.id !== "value");
  /** Its price is the only thing known against it: what else there is to say is kept with it. */
  const behindPrice = () => {
    const { outcome, code, reason, action } = decide(row, { ...ctx, now, twins, anyPrice: true });
    return { behind: { outcome, code, reason, action } };
  };
  if (failed.length && failed.every((g) => g.id === "value")) return { ...out("excluded", "policy-fail", failed.map((g) => g.text).join("; "), "Skip it: these are known, not missing"), ...behindPrice() };
  if (failed.length) return out("excluded", "policy-fail", failed.map((g) => g.text).join("; "), "Skip it: these are known, not missing");
  // 3. Needs review: known bad news, shown even while other checks are pending.
  const useAsk = useNote || taxiNote ? ", use timeline" : "";
  const split = inState("conflict")[0];
  if (split) return out("review", "policy-conflict", split.text, split.next ?? "Ask the seller which record is right");
  if (hurt) return out("review", "accident", concerns[0], `Ask for the full history, collision repairs${useAsk} and itemized cash quote`);
  // Not worth more checking at this price; a car with accidents reported says that first.
  if (overpay) return { ...out("excluded", "overpriced", "Priced over most similar cars", "Only if the price comes down"), ...behindPrice() };
  if (odoDoubt) return out("review", "odometer", odo, "Ask for the title, an odometer photo and the service records before going");
  if (r.titleRisk) return out("review", "title-risk", titleAsk!, "Check the title first: NICB VINCheck (free) and a photo of the title");
  if (newAccountDoubt(r)) return out("review", "new-account", "A new Facebook account selling well under typical", "See the car and the seller's ID matching the title before paying anything");
  if (r.research?.verdict === "damage") return out("review", "web-damage", r.research.headline, "Ask for the damage and repair records");
  if (taxiNote) return out("review", "taxi", taxiNote, "Ask for the full history: when it was a taxi, for how long, and its service records");
  if (useNote && !policy) return out("review", "use-conflict", useNote, "Ask the seller for the full history: how the car was used, and by whom");
  if (price.twoSellers) return out("review", "two-sellers", price.note!, "Ask the seller to show the title in their name, and why the same VIN is listed elsewhere");
  if (pending) return out("review", "pending", PENDING_TEXT, "Ask if it's still for sale before anything else");
  if (overWithCharges) return out("review", "charges-over-limit", concerns.find((c) => c.includes("required charges"))!, "Ask for an itemized cash price without the add-ons, in writing");
  if (basis) return out("review", "mileage-basis", basis.text, "Decide which figure your limit is about: the report's rate for its owner, or the miles over the model year's age");
  if (deep.state === "against") return out("review", "deep-against", "The deep check says don't buy it as listed", "Open its deep check for what has to change first");
  // 4. Checking: the first missing fact, with its one action.
  if (r.notPrice) return out("checking", "not-a-price", r.flags.find((f) => f.text.startsWith(NOT_PRICE_FLAG))?.text ?? NOT_PRICE_FLAG, "Ask for the full cash price");
  if (!realVin) return out("checking", "no-vin", "No VIN in the listing", "Ask the seller for the VIN");
  if (!vinOk) return r.vinStatus === "no-answer" ? out("checking", "vin-no-answer", vinText, "Nothing to do: the next run asks NHTSA again") : out("checking", vinPartial ? "vin-partial" : "vin-not-matched", vinText, "Check the VIN on the car's title and dashboard, or paste it into VinVerdict");
  if (!words) return out("checking", "listing-unchecked", "The free check of its listing couldn't run", "Nothing to do: the next look runs it again");
  if (!milesOk) return out("checking", "no-miles", "Miles not stated", "Ask for a photo of the odometer");
  if (!policy && (r.typical == null || r.tier == null)) return out("checking", "no-typical", "No typical price to compare with yet", "Wait for more similar cars, or run a price check");
  if (accident.state === "stale") return out("checking", "history-stale", accident.text, askHistory);
  if (accident.state === "unavailable") return out("checking", "history-unread", accident.text, "Open the listing's History section and paste it here, or attach the report");
  if (accident.state === "unknown") return out("checking", "history-missing", accident.text, askHistory);
  if (!titleOk && !policy) return out("checking", "title-missing", title.text, "Run the VIN through NICB VINCheck (free) and ask for a photo of the title");
  if (unnamed) return out("checking", "one-source", "Only your own history check says its past is clean: no Carfax or AutoCheck report is attached to back it", free ? `Open the dealer's free ${free.label} and paste it here, so its date, VIN and findings are on file` : "Paste the Carfax or AutoCheck you read here, so its date, VIN and findings are on file");
  if (price.doubt) return out("checking", "conditional-price", price.doubt, "Ask for the cash price, itemized");
  if (!feeKnown) return out("checking", "fees-missing", "Fees not stated", "Ask for an itemized cash out-the-door quote");
  if (price.unsettled) return out("checking", "price-unsettled", price.note!, "Ask which price is the cash price, and for an itemized quote");
  if (!offerFresh) return out("checking", "offer-stale", `Last confirmed ${confirmedWords(confirmedAt)}, over ${POLICY.offerHours} hours ago`, "Open the listing to confirm the car and its price, or wait for the next run");
  // The policy's own open questions. The mechanical one waits for the deep check alone, which says so itself below.
  const open = inState("pending");
  const next = open.find((g) => g.id !== "mechanical" || g.next !== DEEP_NEXT);
  if (next) return out("checking", "policy-pending", next.text, next.next ?? "Wait for the next run");
  // Last, so these codes mean everything else passes (`readyForDeep`).
  if (deep.state === "none") return out("checking", "deep-needed", deepWords(deep), "Nothing to do: it's among the first cars the next runs deep-check, as the day's free checks allow");
  if (deep.state === "partial" && deep.free === "ai") return out("checking", "ai-pending", deepWords(deep), "Nothing to do: the next run asks the free AI again, with no new price check");
  if (deep.state === "partial" && deep.free === "report") return out("checking", "report-pending", deepWords(deep), "Nothing to do: the next run's report brings it");
  if (deep.state === "partial") return out("checking", "deep-incomplete", deepWords(deep), "Open its deep check to settle what's missing, or wait for its next one");
  if (deep.state === "outdated") return out("checking", "deep-outdated", deepWords(deep), "Wait for a new deep check before relying on it");
  if (deep.state === "open") return out("checking", "deep-open", deepWords(deep), "Open its deep check and settle this with the seller first");
  if (r.unread) return out("checking", "records-unread", "Some of your saved listings couldn't be read, so another listing of this car with bad news could be missing", "Nothing to do: the next look reads them again");
  if (open.length) return out("checking", "policy-pending", open[0].text, open[0].next ?? "Wait for the next run");
  // 5. Best.
  return out("best", "best", [accident.text, title.text].join("; "), "Ask the dealer for an itemized out-the-door quote and an independent inspection");
}

/** Passes everything a pick needs except a complete, current deep check: the cars to deep-check first (lib/searches/deep-plan). */
export const readyForDeep = (d: Pick<Decision, "code">): boolean => d.code === "deep-needed" || d.code === "deep-incomplete" || d.code === "deep-outdated" || d.code === "ai-pending" || d.code === "report-pending";

/** One VIN's listings across all searches, for `twins`. */
export function twinsByVin(items: { reviewed: Reviewed[] }[]): Map<string, Reviewed[]> {
  const m = new Map<string, Reviewed[]>();
  for (const x of items.flatMap((i) => i.reviewed)) {
    const v = (x.vin ?? x.car.vin ?? "").toUpperCase();
    if (!v) continue;
    m.set(v, [...(m.get(v) ?? []), x]);
  }
  return m;
}
