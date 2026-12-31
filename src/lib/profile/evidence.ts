/**
 * Every fact behind a car as one observation each: what it says, who made the record, which VIN it names, its own date
 * and when it was read. The owner's profile (sections 4, 5 and 9): observations are only ever added, copies of one record
 * count once, bad news stays through later blank or good reads, and a correction has to name what it replaces.
 *
 * `evidenceOf` works them out from what's stored today (the found car, its other listings, reports he attached, the
 * listing ledger, the deep check). Kept older ones come from supabase/migrations/20261228c_evidence.sql; without it
 * `complete` is false and it says that older readings weren't kept. Nothing here decides anything. Pure.
 *
 * The ids are the ones lib/profile/gates names as its evidence, so a gate and the record behind it meet on every page.
 */
import { confidenceOf, type HistoryFacts } from "@/lib/evidence/history-facts";
import { suspicious, type Decision } from "@/lib/searches/eligibility";
import type { DeepShown } from "@/lib/searches/deep-result";
import { listedKey, siteOf, type Ledger } from "@/lib/searches/listed";
import { BRANDED_COPY_FLAG, dealerOf, DEALER_COPY_FLAG, DEALER_TOO_FLAG, NEW_ACCOUNT_FLAG, ODOMETER_FLAG, TITLE_RISK_FLAG, VIN_MATCH_TEXT, type Reviewed, type Sighting } from "@/lib/searches/review";
import { listingKey } from "@/lib/searches/run-view";
import { policyRev, type BuyerPolicy } from "./policy";
import type { Evidence, Gate } from "./types";

export type Observation = Evidence & {
  /** Which reader made it, and its version: a broken reader's work can be set aside (./drift). */
  extractor: string;
  /** Speaks against the car or the offer. */
  adverse: boolean;
  /** A provider it only quotes: the seller's words "AutoCheck: no accidents" are the seller's, and AutoCheck is quoted. */
  quotes: string | null;
  /** The listing it was read on, and who sells there. Null when it isn't from a listing. */
  offer: string | null;
  seller: string | null;
  /** The few words behind it, at most WORDS characters, when they were kept. */
  words: string | null;
  /** The hash of the observation it corrects. */
  replaces: string | null;
  /** What it says and where, without when it was read: the same fact read twice has one. */
  hash: string;
};

export const WORDS = 240;
/** Raised when how facts are read from a stored car changes. */
export const READER = "stored-car@1";
/** Observations taken from a gate's own words: they explain a decision and can never prove it (./auditor). */
export const GATE_READER = "gates@1";

/** How old good news may be, in days, from the record's own date (the owner's section 5). Not listed: it doesn't go stale. */
export const FRESH_DAYS: Record<string, number> = { offer: 1, accidents: 30, title: 90, owners: 90, use: 90, auction: 90, lien: 90, battery: 90, recalls: 30 };
const DAY = 86_400_000;
const time = (at: string | null | undefined) => (at ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00Z` : at) : NaN);
export type Bucket = "always" | "fresh" | "expired" | "undated" | "future";
/** Where an observation stands in time. Bad news never expires; undated or future-dated good news is never fresh. */
export function bucketOf(o: Pick<Observation, "field" | "adverse" | "effectiveAt">, now: Date): Bucket {
  const days = FRESH_DAYS[o.field];
  if (o.adverse || days == null) return "always";
  const age = now.getTime() - time(o.effectiveAt);
  if (Number.isNaN(age)) return "undated";
  return age < -300_000 ? "future" : age < days * DAY ? "fresh" : "expired";
}

/** A short fixed code for a text (128 bits, not a secret). */
export function digest(s: string): string {
  const lane = (seed: number, by: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), by) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    return (h ^ (h >>> 13)) >>> 0;
  };
  return [lane(0x811c9dc5, 0x01000193), lane(0x1000193, 0x85ebca6b), lane(0x9e3779b9, 0xc2b2ae35), lane(0x5bd1e995, 0x27d4eb2f)].map((n) => n.toString(16).padStart(8, "0")).join("");
}

/** Its own date: null when the only date is when it was read. */
const ownDate = (o: Pick<Observation, "effectiveAt" | "observedAt">) => (o.effectiveAt && o.effectiveAt !== o.observedAt ? o.effectiveAt : null);
const factOf = (o: Omit<Observation, "hash" | "id">) => [o.field, o.value, o.unit ?? null, o.vin, o.origin, o.quotes, o.eventId ?? null, ownDate(o), o.scope, o.retrieval, o.adverse];
export const hashOf = (o: Omit<Observation, "hash" | "id">) => digest(JSON.stringify([...factOf(o), o.offer, o.replaces]));

type Draft = Pick<Observation, "id" | "field" | "value" | "origin" | "observedAt" | "scope"> & Partial<Omit<Observation, "hash">>;
/** A date alone stays one; a time is written one way, so the same moment always reads the same. */
const stamp = (t: string | null | undefined): string | null => (!t || Number.isNaN(time(t)) ? null : /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : new Date(t).toISOString());
export function observation(d: Draft): Observation {
  const o = { unit: null, vin: null, url: null, retrieval: "ok" as const, extractor: READER, adverse: false, quotes: null, seller: null, replaces: null, ...d,
    observedAt: stamp(d.observedAt) ?? "", effectiveAt: stamp(d.effectiveAt), offer: d.offer?.slice(0, 300) ?? null, eventId: d.eventId?.slice(0, 160) ?? null, origin: d.origin.slice(0, 160),
    words: d.words ? d.words.replace(/\s+/g, " ").trim().slice(0, WORDS) : null };
  return { ...o, hash: hashOf(o) };
}

// ---- reading a stored car ----

/** What a whole report adds (lib/evidence/history-detail) and what the server stamped for the policy (lib/profile/spec), as far as it's needed here. */
type Detail = {
  /** Dated rows read: a few or more is the whole report, which can show that something isn't in it. */
  rows?: number; personalLease?: true;
  previousOwners?: number; totalOwners?: number; uses?: string[]; auctions?: { date: string | null; sold: boolean }[]; lien?: { state: "reported" | "released" | "none"; date: string | null };
  titleHolder?: "seller" | "other"; damageNone?: true; damageDates?: string[]; service?: { date: string; miles: number | null; items: string[] }[]; serviceGap?: string; openRecalls?: number;
  battery?: { result: string | null; date: string | null; underLoad: boolean; faultsClear: boolean; qualified: boolean };
};
type Stamped = {
  spec: { body: { kind: string; source: string | null }; gearbox: { kinds: string[]; from: string | null }; mpg: { low: number; high: number; ids: number[] } | null; hybrid: string } | null;
  vin: { year: number | null; clean: boolean; note: string } | null;
  titleHolder?: { at: string; label: string };
};
const detailOf = (f: HistoryFacts) => (f as HistoryFacts & { detail?: Detail }).detail;
export const stampOf = (r: Reviewed) => (r as Reviewed & { buyer?: Stamped | null }).buyer ?? null;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const vinIn = (r: Pick<Reviewed, "vin" | "car">) => (r.vin ?? r.car.vin ?? "").toUpperCase() || null;
const site = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "the listing";
  }
};
const sellerOf = (r: Reviewed) => dealerOf(r) ?? (r.car.seller === "private" ? `private:${listingKey(r.url)}` : null);
const THE_AD = "The ad";
export const OURS = "VinVerdict";
const DRIVEN_FOR_HIRE = new Set(["rental", "fleet", "corporate_fleet", "rideshare", "government", "taxi", "commercial", "non-personal"]);

/** As many dated rows as lib/profile/gates asks of a whole report. */
const WHOLE = 5;
export const NO_SALE = "no sale in the full report";

type From = { where: string; at: string | null; seen: string; url: string | null; offer: string | null; seller: string | null; vin: string | null; claim: boolean; label?: string };

/** One history summary's facts, each on its own. `claim`: the seller's words, which quote a provider and never speak for it. */
function historyFacts(f: HistoryFacts, c: From): Observation[] {
  const provider = f.provider ?? null;
  const origin = c.claim ? THE_AD : provider ?? c.label ?? c.where;
  const name = slug(provider ?? c.where);
  const report = provider && f.asOf ? `${provider} report ${f.asOf}` : null;
  // Two things one report says about one field stay two.
  const part = (what: string) => `${report ?? name}, ${what}`;
  const base = { origin, quotes: c.claim ? provider : null, vin: f.vin?.toUpperCase() ?? c.vin, url: c.url, offer: c.offer, seller: c.seller, observedAt: c.seen, effectiveAt: f.asOf ?? c.at, scope: c.claim ? ("offer" as const) : ("vehicle" as const), eventId: report };
  const id = (field: string, at: string | null = f.asOf ?? c.at) => `${field}:${name}:${at ?? "undated"}`;
  const out: Observation[] = [];
  const add = (field: string, value: Observation["value"], o: Partial<Draft> = {}) => out.push(observation({ id: id(field), field, value, ...base, ...o }));
  if (f.unread) return [observation({ id: id("history"), field: "history", value: null, ...base, retrieval: "failed" })];
  const d = detailOf(f);
  // The gates date the seller's own words about accidents by when they were read.
  const hurtAt = f.asOf ?? c.at ?? (c.claim ? c.seen : null);
  if (f.accidents !== undefined) add("accidents", f.accidents ?? "at least 1", { id: id("accidents", hurtAt), unit: "accidents reported", adverse: f.accidents !== 0 });
  if (f.damageReported) add("accidents", "damage reported", { id: id("accidents", hurtAt), adverse: true, eventId: part("damage") });
  if (d?.damageNone) add("damage", "none reported");
  for (const day of d?.damageDates ?? []) add("damage", "damage reported", { id: id("damage", day), adverse: true, effectiveAt: day, eventId: `event: ${provider ?? name} damage ${day}` });
  if (f.title) add("title", f.title, { adverse: f.title === "branded" });
  if (f.totalLoss) add("title", "total loss", { adverse: true, eventId: part("total loss") });
  if (d?.previousOwners != null) add("owners", d.previousOwners, { unit: "previous owners" });
  if (d?.totalOwners != null || (f.owners != null && d?.previousOwners == null)) add("owners", d?.totalOwners ?? f.owners!, { unit: "owners in all", eventId: part("all owners") });
  const uses = [...new Set([...(f.use ?? []), ...(d?.uses ?? []), ...(d?.personalLease ? ["personal lease"] : [])])].sort();
  if (uses.length) add("use", uses.join(", "), { adverse: uses.some((u) => DRIVEN_FOR_HIRE.has(u)) });
  for (const a of d?.auctions ?? []) add("auction", a.sold ? "sold at auction" : "listed at auction", { adverse: a.sold, effectiveAt: a.date ?? base.effectiveAt, eventId: a.date ? `event: ${provider ?? name} auction ${a.date}` : base.eventId });
  // Only a whole report can show that a sale isn't in it.
  if ((d?.rows ?? 0) >= WHOLE) {
    add("report", d!.rows!, { unit: "dated rows" });
    if (!d!.auctions?.length) add("auction", NO_SALE);
  }
  if (d?.titleHolder && !c.claim) add("title-holder", d.titleHolder === "seller" ? "the seller" : "someone else", { scope: "seller", adverse: d.titleHolder === "other" });
  if (d?.lien) add("lien", d.lien.state, { adverse: d.lien.state === "reported", effectiveAt: d.lien.date ?? base.effectiveAt });
  if (f.lastReading) add("reading", f.lastReading.miles, { unit: "miles", effectiveAt: f.lastReading.date, eventId: `event: ${provider ?? name} reading ${f.lastReading.date}` });
  if (f.odometerProblem) add("odometer", "problem reported", { adverse: true });
  if (d?.service?.length) add("service", d.service.filter((s) => s.items.length).length, { unit: "records naming the work" });
  if (d?.serviceGap) add("service", "records incomplete", { id: "service:gap", adverse: true, words: d.serviceGap });
  if (d?.openRecalls != null) add("recalls", d.openRecalls, { unit: "open recalls", adverse: d.openRecalls > 0 });
  const b = d?.battery;
  if (b?.result) {
    const proven = b.result !== "excellent" || (b.underLoad && b.faultsClear && b.qualified);
    add("battery", proven ? b.result : `${b.result}, unproven`, { id: `battery:${b.date ?? "undated"}`, effectiveAt: b.date, adverse: ["fair", "poor", "failed"].includes(b.result) });
  }
  return out;
}

function listingFacts(x: Reviewed, r: Reviewed, now: Date): Observation[] {
  const own = x === r;
  const heard = own || !suspicious(x);
  const vin = vinIn(x);
  const at = { url: x.url, offer: listingKey(x.url), seller: sellerOf(x), observedAt: x.lastSeen };
  const out: Observation[] = [];
  const h = x.car.history;
  if (h) {
    const conf = confidenceOf(h, !h.vin || !vin || h.vin.toUpperCase() === vin);
    // A suspicious copy's own words stay with that seller; the site's own history section still counts for the car.
    if (heard || conf === "independent") out.push(...historyFacts(h, { where: site(x.url), at: null, seen: h.seenAt ?? x.lastSeen, ...at, vin: null, claim: conf === "claim" }));
  }
  if (heard && x.car.accident === "reported" && !out.some((o) => o.field === "accidents" && o.adverse)) out.push(observation({ id: `accidents:${slug(site(x.url))}:${x.lastSeen}`, field: "accidents", value: "at least 1", origin: THE_AD, scope: "offer", adverse: true, ...at }));
  if (heard && x.car.titleBranded) out.push(observation({ id: `title:${slug(site(x.url))}:${x.lastSeen}`, field: "title", value: "branded", origin: THE_AD, scope: "offer", adverse: true, ...at }));
  if (own && !h?.title && x.car.cleanTitle === true) out.push(observation({ id: `title:claim:${x.lastSeen}`, field: "title", value: "clean", origin: THE_AD, scope: "offer", ...at }));
  for (const a of x.track?.reports ?? []) {
    out.push(...historyFacts(a.facts, { where: a.label, label: a.label, at: null, seen: a.at, url: a.offer?.url ?? null, offer: a.offer ? listingKey(x.url) : null, seller: null, vin: a.vin?.toUpperCase() ?? null, claim: !!a.offer || !a.vin }));
  }
  const t = x.track;
  if (t?.history === "clean") for (const field of ["accidents", "title"] as const) out.push(observation({ id: `${field}:your-history-check:${t.historyAt ?? t.at}`, field, value: field === "title" ? "clean" : 0, origin: "Your own check", scope: "vehicle", vin, observedAt: t.historyAt ?? t.at, effectiveAt: t.historyAt ?? t.at }));
  if (t?.history === "problem" || t?.nicb === "record") out.push(observation({ id: `title:your-history-check:${t.historyAt ?? t.at}`, field: "title", value: "problem found", origin: t.nicb === "record" ? "NICB VINCheck, read by you" : "Your own check", scope: "vehicle", vin, adverse: true, observedAt: t.historyAt ?? t.at }));
  const w = x.research;
  if (w && w.verdict !== "none") {
    const label = w.source?.label ?? "a web record of this VIN";
    out.push(observation({ id: w.verdict === "problem" ? `title:web:${w.at}` : `accidents:${slug(label)}:${w.at}`, field: w.verdict === "problem" ? "title" : "accidents", value: w.verdict === "problem" ? "problem found" : "damage reported", origin: label, url: w.source?.url ?? null, scope: "vehicle", vin, adverse: true, observedAt: w.at, words: w.headline }));
  }
  for (const y of w?.records ?? []) if (y.auction) out.push(observation({ id: `auction:${y.site}`, field: "auction", value: "auction record", origin: y.site, scope: "vehicle", vin, observedAt: w!.at, effectiveAt: y.date, eventId: y.date ? `event: ${y.site} auction ${y.date}` : null }));
  for (const f of x.flags ?? []) {
    const about = [ODOMETER_FLAG, DEALER_TOO_FLAG, DEALER_COPY_FLAG, NEW_ACCOUNT_FLAG, TITLE_RISK_FLAG, BRANDED_COPY_FLAG].find((p) => f.text.startsWith(p));
    if (f.level === "good" || (f.level !== "stop" && !about)) continue;
    // What makes one seller suspicious is said about that seller only; miles that went down are the car's.
    if (!own && about !== ODOMETER_FLAG) continue;
    out.push(observation({ id: `flag:${slug(f.text).slice(0, 60)}`, field: about === ODOMETER_FLAG ? "odometer" : "seller-doubt", value: f.text.slice(0, 160), origin: `${OURS}'s checks`, scope: about === ODOMETER_FLAG ? "vehicle" : "seller", vin: about === ODOMETER_FLAG ? vin : null, adverse: true, eventId: slug(f.text).slice(0, 60), ...at, observedAt: x.checkedAt ?? now.toISOString() }));
  }
  return out;
}

const elsewhere = (s: Sighting): Observation[] => (s.news ? historyFacts(s.news, { where: site(s.url), at: null, seen: s.lastSeen ?? s.firstSeen ?? "", url: s.url, offer: listingKey(s.url), seller: null, vin: null, claim: confidenceOf(s.news) === "claim" }).filter((o) => o.adverse) : []);

/** The offer itself: its price, miles and fees as last read, and what its own page showed when it was opened again. */
function offerFacts(r: Reviewed, ledger: Ledger | undefined): Observation[] {
  const key = listingKey(r.url);
  const at = { url: r.url, offer: key, seller: sellerOf(r), observedAt: r.lastSeen, effectiveAt: r.lastSeen, scope: "offer" as const, origin: site(r.url) };
  const out = [observation({ id: `offer:${r.lastSeen}`, field: "offer", value: r.price, unit: "USD", ...at })];
  if (r.car.miles != null && r.car.miles >= 100) out.push(observation({ id: `miles:${key}`, field: "miles", value: r.car.miles, unit: "miles", ...at }));
  if (r.car.feesIncluded === true) out.push(observation({ id: `fees:${key}`, field: "fees", value: "included in the price", ...at }));
  else if (r.car.fee?.amount != null) out.push(observation({ id: `fees:${key}`, field: "fees", value: r.car.fee.amount, unit: "USD", ...at }));
  for (const c of r.car.feesIncluded === true ? [] : r.car.priceTerms?.charges ?? []) out.push(observation({ id: `charge:${key}:${slug(c.label)}`, field: "charge", value: c.amount, unit: "USD", ...at, words: c.label, eventId: `charge ${slug(c.label)}` }));
  // The same offer read on another site at this price keeps it current too.
  for (const x of (r.merged ?? []).filter((m) => m.price === r.price)) out.push(observation({ id: `offer:${x.lastSeen}`, field: "offer", value: x.price, unit: "USD", ...at, url: x.url, offer: listingKey(x.url), seller: sellerOf(x), origin: site(x.url), observedAt: x.lastSeen, effectiveAt: x.lastSeen }));
  const e = ledger?.get(listedKey(r.url));
  if (e) {
    const wall = /bot check|log-?in|refused/i.test(e.why ?? "");
    out.push(observation({ id: `listed:${key}`, field: "listed", value: e.state === "listed" ? "still listed" : e.state === "gone" ? "taken down" : null, origin: siteOf(r.url).name, url: r.url, offer: key, seller: sellerOf(r), scope: "offer", observedAt: e.at, effectiveAt: e.at, adverse: e.state === "gone", retrieval: e.state !== "unknown" ? "ok" : wall ? "blocked" : /empty/i.test(e.why ?? "") ? "empty" : "failed", words: e.signal ?? e.why ?? null }));
  }
  return out;
}

function identityFacts(r: Reviewed, now: Date): Observation[] {
  const vin = vinIn(r);
  const seen = r.checkedAt ?? now.toISOString();
  const b = stampOf(r);
  const nhtsa = { origin: "NHTSA", vin, scope: "vehicle" as const, observedAt: seen, url: "https://vpic.nhtsa.dot.gov/" };
  const out: Observation[] = [];
  const other = r.flags.find((f) => f.level === "stop" && /^The VIN .*(?:decodes to a different car|fails its check digit)/.test(f.text));
  if (vin && other) out.push(observation({ id: "vin:nhtsa", field: "identity", value: "another car, or not a real VIN", adverse: true, ...nhtsa }));
  else if (vin && r.flags.some((f) => f.text === VIN_MATCH_TEXT)) out.push(observation({ id: "vin:nhtsa", field: "identity", value: b?.vin && !b.vin.clean ? "matches the ad, with a decoder warning" : "matches the ad", ...nhtsa }));
  else if (vin && r.vinStatus === "no-answer") out.push(observation({ id: "vin:nhtsa", field: "identity", value: null, retrieval: "failed", ...nhtsa }));
  if (b?.vin?.year != null) out.push(observation({ id: "year:nhtsa", field: "year", value: b.vin.year, ...nhtsa }));
  if (r.car.year != null) out.push(observation({ id: "year:ad", field: "year", value: r.car.year, origin: THE_AD, scope: "offer", url: r.url, offer: listingKey(r.url), observedAt: r.lastSeen }));
  const s = b?.spec;
  // EPA's list speaks for every car of that version and names no VIN.
  const epa = { ...nhtsa, origin: "EPA", vin: null, scope: "model" as const, url: "https://www.fueleconomy.gov/feg/download.shtml" };
  if (s && s.body.kind !== "unknown") out.push(observation({ ...(s.body.source ? { ...nhtsa, url: s.body.source } : epa), id: `body:${s.body.source ?? "epa"}`, field: "body", value: s.body.kind }));
  if (s?.gearbox.kinds.length) out.push(observation({ ...(s.gearbox.from === "vin" ? nhtsa : epa), id: `transmission:${s.gearbox.from}`, field: "transmission", value: [...s.gearbox.kinds].sort().join(", ") }));
  if (s && s.hybrid !== "unknown") out.push(observation({ ...nhtsa, id: "powertrain:nhtsa", field: "powertrain", value: s.hybrid }));
  for (const n of s?.mpg?.ids ?? []) {
    const url = `https://www.fueleconomy.gov/feg/noframes/${n}.shtml`;
    // Each version's own number isn't kept, only the lowest and highest they can have: one number only when they agree.
    out.push(observation({ id: url, field: "mpg", value: s!.mpg!.low === s!.mpg!.high ? s!.mpg!.low : `${s!.mpg!.low} to ${s!.mpg!.high}`, unit: "MPG combined", origin: "EPA", scope: "model", url, observedAt: seen, eventId: `EPA ${n}` }));
  }
  if (b?.titleHolder) out.push(observation({ id: `title:holder:${b.titleHolder.at}`, field: "title-holder", value: "the seller", origin: b.titleHolder.label, scope: "seller", vin, offer: listingKey(r.url), observedAt: b.titleHolder.at, effectiveAt: b.titleHolder.at }));
  return out;
}

export type EvidenceInput = {
  now: Date;
  /** The other rows of this VIN, from any search. */
  twins?: Reviewed[];
  ledger?: Ledger;
  deep?: DeepShown;
  /** Its decision, for the records only the gates name (a fault the ad admits, the price comparison). */
  decision?: Decision | null;
  /** Older observations of this VIN and offer, from the database. Left out: none are kept. */
  kept?: Observation[] | null;
};
export type EvidenceSet = { observations: Observation[]; complete: boolean; note: string };
export const NOT_KEPT = "Made from what's saved today. Older readings weren't kept.";

/** Every observation about one found car, in one order whatever order its rows came in. */
export function evidenceOf(r: Reviewed, i: EvidenceInput): EvidenceSet {
  const vin = vinIn(r);
  const rows = [r, ...(r.merged ?? []), ...(vin ? (i.twins ?? []).filter((t) => t !== r && vinIn(t) === vin).flatMap((t) => [t, ...(t.merged ?? [])]) : [])].filter((x, k, xs) => xs.indexOf(x) === k);
  const all = [...identityFacts(r, i.now), ...offerFacts(r, i.ledger), ...rows.flatMap((x) => listingFacts(x, r, i.now)), ...(r.outside ?? []).flatMap(elsewhere)];
  if (i.deep) all.push(observation({ id: "deep", field: "deep-check", value: i.deep.report?.call ?? i.deep.decision, origin: OURS, scope: "offer", offer: listingKey(r.url), vin, observedAt: i.deep.at, effectiveAt: i.deep.at, adverse: i.deep.decision === "skip" || i.deep.report?.call === "skip" || i.deep.report?.call === "not-as-listed" }));
  const gates = (i.decision as (Decision & { gates?: Gate[] }) | null | undefined)?.gates ?? [];
  const have = new Set(all.map((o) => o.id));
  for (const g of gates) for (const id of g.evidence) {
    if (have.has(id) || !/:ad$|^service:|^odometer$|^mechanical:|^value:/.test(id)) continue;
    have.add(id);
    all.push(observation({ id, field: g.id, value: g.text.slice(0, 160), origin: id.startsWith("value:") ? "Asking prices of similar cars" : id.startsWith("service:") && id !== "service:gap" ? id.slice(8) : THE_AD, scope: "offer", offer: listingKey(r.url), observedAt: r.lastSeen, adverse: g.state === "fail" || g.state === "conflict", extractor: GATE_READER }));
  }
  return { observations: tidy([...all, ...(i.kept ?? [])]), complete: !!i.kept, note: i.kept ? "With every older reading that was kept." : NOT_KEPT };
}

/** Each observation once, in a fixed order, and each id once: where two records share one, the bad news keeps it. */
export function tidy(all: Observation[]): Observation[] {
  const by = new Map<string, Observation>();
  for (const o of all) {
    const had = by.get(o.hash);
    if (!had || o.observedAt > had.observedAt || (o.observedAt === had.observedAt && o.id < had.id)) by.set(o.hash, o);
  }
  const sorted = [...by.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : Number(b.adverse) - Number(a.adverse) || (a.hash < b.hash ? -1 : 1)));
  const used = new Map<string, number>();
  return sorted.map((o) => {
    const n = used.get(o.id) ?? 0;
    used.set(o.id, n + 1);
    return n ? { ...o, id: `${o.id}~${n + 1}` } : o;
  });
}

// ---- what they say together ----

/** Who really made the record, for counting: the provider an ad only quotes isn't a second source, nor is the ad. */
export const originKey = (o: Pick<Observation, "origin" | "quotes">) => slug(o.quotes ?? o.origin).replace(/^(carfax|autocheck)\b.*$/, "$1");
export type EventGroup = { key: string; field: string; origin: string; adverse: boolean; copies: Observation[] };
/** Copies of one record as one: by who made it, and by the event itself when it has its own date. */
export function groupEvents(all: Observation[]): EventGroup[] {
  const by = new Map<string, EventGroup>();
  for (const o of tidy(all)) {
    if (o.retrieval !== "ok") continue;
    const key = `${o.field}|${originKey(o)}|${o.eventId?.startsWith("event: ") ? o.eventId : ""}`;
    const g = by.get(key) ?? { key, field: o.field, origin: originKey(o), adverse: false, copies: [] };
    g.copies.push(o);
    g.adverse ||= o.adverse;
    by.set(key, g);
  }
  return [...by.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}
/** How many different record makers speak to a field. A provider printed on three sites is one, and the seller isn't one. */
export const independentOrigins = (all: Observation[], field: string): string[] =>
  [...new Set(all.filter((o) => o.field === field && o.retrieval === "ok" && o.scope !== "offer" && o.scope !== "seller" && !o.origin.startsWith(OURS)).map(originKey))].sort();

/** Records a government made: they may correct anyone's. */
const OFFICIAL = /^(?:NHTSA|EPA|NMVTIS|[A-Z][a-z]+(?: [A-Z][a-z]+)? DMV)$/;
/** Why an observation may not take back the one it names; null when it may. */
export function correctionProblem(o: Observation, was: Observation | undefined): string | null {
  if (!was) return "what it corrects isn't on file";
  if (o.retrieval !== "ok" || o.value == null) return "it says nothing";
  if (o.field !== was.field) return "it's about something else";
  if (!o.vin || (was.vin && o.vin !== was.vin)) return "it doesn't name this VIN";
  if (o.scope !== "vehicle" || o.origin === THE_AD || o.origin.startsWith(OURS)) return "a seller's word or our own can't correct a record";
  if (originKey(o) !== originKey(was) && !OFFICIAL.test(o.origin)) return "another record maker can't take it back";
  if (!ownDate(o) || (ownDate(was) && time(o.effectiveAt) <= time(was.effectiveAt))) return "it isn't newer";
  return o.words ? null : "the words of the correction weren't kept";
}
export type Standing = { adverse: Observation[]; clear: Observation[]; corrected: { was: Observation; by: Observation }[]; refused: { by: Observation; why: string }[] };
/** What a field says now: bad news stands until a correction takes back that very observation. A blank read or a clean one never does. */
export function standing(all: Observation[], field: string): Standing {
  const mine = tidy(all).filter((o) => o.field === field);
  const out: Standing = { adverse: [], clear: [], corrected: [], refused: [] };
  const gone = new Set<string>();
  for (const by of mine.filter((o) => o.replaces)) {
    const was = mine.find((o) => o.hash === by.replaces);
    const why = correctionProblem(by, was);
    if (why) out.refused.push({ by, why });
    else {
      gone.add(was!.hash);
      out.corrected.push({ was: was!, by });
    }
  }
  for (const o of mine) if (o.retrieval === "ok" && o.value != null && !gone.has(o.hash)) (o.adverse ? out.adverse : out.clear).push(o);
  return out;
}

/**
 * One code for everything a decision rests on: another one when any fact, how fresh it is, or the policy changes. The
 * order things were read in, how often, and on how many sites a copy was seen don't change it.
 */
export function snapshotOf(all: Observation[], policy: BuyerPolicy | null, now: Date): string {
  const facts = new Set(all.map((o) => JSON.stringify([...factOf(o), bucketOf(o, now), o.replaces])));
  return digest(JSON.stringify([policy ? policyRev(policy) : null, ...[...facts].sort()]));
}

/** Rows by VIN, once per list: every car on a page asks for its other listings. */
const byVin = new WeakMap<object, Map<string, Reviewed[]>>();
function twinsIn(all: { r: Reviewed }[], vin: string | null): Reviewed[] {
  if (!vin) return [];
  let m = byVin.get(all);
  if (!m) {
    m = new Map();
    for (const { r } of all) {
      const v = vinIn(r);
      if (v) m.set(v, [...(m.get(v) ?? []), r]);
    }
    byVin.set(all, m);
  }
  return m.get(vin) ?? [];
}
/**
 * What the board, the report and the message read (./parts `evidence`): the same observations under the same ids, so a
 * gate that rests on a named record finds it. Two counts of different things get their own names, and one row says each.
 */
export function pageEvidence(x: { r: Reviewed; decision: Decision; deep?: DeepShown }, all: { r: Reviewed }[], now: Date): Evidence[] {
  return evidenceOf(x.r, { now, twins: twinsIn(all, vinIn(x.r)), deep: x.deep, decision: x.decision }).observations.map((o) => ({
    id: o.id, field: o.field === "owners" && o.unit === "owners in all" ? "owners in all" : o.field.replace(/-/g, " "), value: o.field === "year" && o.value != null ? String(o.value) : o.value, unit: o.unit,
    vin: o.vin, origin: o.quotes ? `${o.origin}, naming ${o.quotes}` : o.origin, eventId: o.eventId, url: o.url, observedAt: o.observedAt, effectiveAt: o.effectiveAt, scope: o.scope, retrieval: o.retrieval, adverse: o.adverse,
  }));
}

const n = (x: number) => x.toLocaleString("en-US");
/** One observation as a plain sentence. */
export function sayOf(o: Observation): string {
  const who = o.quotes ? `The ad, naming ${o.quotes},` : o.origin;
  const when = ownDate(o) ? ` (${o.effectiveAt!.slice(0, 10)})` : "";
  if (o.retrieval !== "ok" || o.value == null) return `${who}${when} couldn't be read for ${o.field}: nothing is known from it.`;
  const what = typeof o.value === "number" ? (o.unit === "USD" ? `$${n(o.value)}` : `${o.unit === "MPG combined" || o.field === "year" ? o.value : n(o.value)}${o.unit ? ` ${o.unit}` : ""}`) : String(o.value);
  return `${who}${when} says ${o.field === "listed" ? "" : `${o.field.replace(/-/g, " ")}: `}${what}.`;
}
