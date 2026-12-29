/**
 * A vehicle-history summary as separate facts (Best so far fix, 2026-12-24). A listing page or a pasted report often
 * carries a provider's summary block ("4 Accidents · 2 Owners · Personal use · Clean title", "Vehicle history data
 * provided by AutoCheck on 10/24/2026"). Each phrase means one thing and is read as that thing only:
 *
 * - "4 accidents" / "1 accident reported": accidents reported, count 4 / 1. "At least 1 accident": count unknown.
 * - "No accidents" / "0 accidents" / "No accidents or damage reported": an explicit zero, said by whoever printed it.
 * - "Accident or damage reported" / "Damage reported": something reported, count unknown, not "an accident".
 * - "No structural damage reported": structural damage only; never a zero accident count.
 * - "4 owners" / "One owner": owners, never accidents.
 * - "Personal use" / "Non-personal use reported" / "rental" / "fleet" / "Taxi Vehicle": use labels, kept as listed (two
 *   sources can describe different periods; a taxi flag says nothing about when, for how long or how many miles).
 * - "Clean title" / "salvage title": the title as the summary reports it, not an inspected title document. Carfax's
 *   "Damage Brands: Salvage | Junk | Rebuilt | ..." only lists what it checked for: the result after it ("Guaranteed No
 *   Problem", "Problem Reported") is the fact, the list never is.
 * - "Estimated miles driven per year 15,999/yr": the owner's rate as the report estimates it, a documented figure next to
 *   the miles over the model year's age. It says nothing about how the car was used (never taxi, fleet or rideshare).
 *
 * Nothing is inferred: no severity, no fault, no structural damage, no repairs, no rental use, no branded title unless
 * the words say it. Pure.
 *
 * Who said it matters as much as what (release review of df3fd7a): a seller can type "AutoCheck, 12/01/2026: no
 * accidents" into the dealer's remarks. So every stored summary keeps its channel (where the words were captured), the
 * VIN the evidence names, when it was read, and a confidence derived from the channel (`confidenceOf`), never from the
 * words: only a marketplace's own history section, captured by the collector from that listing's page, is
 * "independent"; the owner's own paste or check is "owner-reviewed"; everything else (an ad's remarks, a card badge, a
 * paste naming no VIN, a listing feed) is a "claim". Bad news counts from any channel; a clear needs independent or
 * owner-reviewed evidence.
 */

import { cleanHistoryDetail, type HistoryDetail } from "./history-detail";

/** Where the words were captured. */
export type Channel =
  /** A marketplace's own vehicle-history section, read by the collector from this listing's page between its markers. */
  | "history-section"
  /** Anything else on a listing: a search card's badges, the dealer's remarks, the description (the seller's words). */
  | "listing-text"
  /** The owner pasted a report's text that names this car's VIN. */
  | "owner-paste"
  /** The owner pasted text that names no VIN and confirmed it's this car's. */
  | "owner-paste-novin"
  /** The owner marked the history in the tracker after reading a report. */
  | "owner-check"
  /** A listing feed or a paid lookup's record (MarketCheck, Auto.dev): only adds bad news (CLAUDE.md). */
  | "feed";
export type Confidence = "independent" | "owner-reviewed" | "claim";
export const CHANNELS: Channel[] = ["history-section", "listing-text", "owner-paste", "owner-paste-novin", "owner-check", "feed"];

export type UseLabel = "personal" | "non-personal" | "rental" | "fleet" | "commercial" | "lease" | "taxi";
export type HistoryFacts = {
  /** Accidents reported: a count, or null when a report says "some" without a number. Undefined: nothing said. */
  accidents?: number | null;
  /** "Accident or damage reported": something was reported, kind and count unknown. */
  damageReported?: true;
  /** "No structural damage reported": about structural damage only. */
  structuralNone?: true;
  owners?: number;
  title?: "clean" | "branded";
  use?: UseLabel[];
  /** The history provider the summary names ("AutoCheck", "Carfax"), when it names one. */
  provider?: "AutoCheck" | "Carfax" | null;
  /** Miles a year as the report estimates them for its owner; the highest when it gives several owners different ones. */
  milesPerYear?: number;
  /** When a title was first issued to an owner, and the miles then ("02/12/2014 6,472 ... First owner reported"). */
  firstTitled?: { date: string; miles: number | null };
  /** The newest dated odometer reading the report lists. */
  lastReading?: { miles: number; date: string };
  /** "Odometer rollback reported", "Not Actual Mileage ... Problem Reported". */
  odometerProblem?: true;
  /** "Total loss reported" (an insurer paid it out). */
  totalLoss?: true;
  /** The date the summary says its data is from (ISO date), when it gives one. Not when it was read. */
  asOf?: string | null;
  /** The page shows a provider's history section but its contents couldn't be read (not loaded, behind a check). */
  unread?: true;
  /** Where these words were captured (see `Channel`). Missing on rows stored before the channel existed: a claim. */
  channel?: Channel;
  /** The VIN the evidence itself names, when it names one (upper case). */
  vin?: string | null;
  /** When VinVerdict read it (ISO time). Never the history's own date: that's `asOf`. */
  seenAt?: string | null;
  /** A whole report's own rows (./history-detail): only read and kept for an owner with the buyer policy on. */
  detail?: HistoryDetail;
};

/**
 * How far a summary can be trusted to clear a car, from its channel alone. A history section counts as independent
 * only with its provider and its own date; a paste only when it names this VIN (`vinOk`).
 */
export function confidenceOf(f: HistoryFacts, vinOk = true): Confidence {
  if (f.channel === "history-section" && f.provider && f.asOf && vinOk) return "independent";
  if ((f.channel === "owner-paste" && vinOk) || f.channel === "owner-check") return "owner-reviewed";
  return "claim";
}

const WORD_NUM: Record<string, number> = { no: 0, zero: 0, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : WORD_NUM[s.toLowerCase()] ?? null);

function provider(t: string): HistoryFacts["provider"] {
  const a = /\bautocheck\b|\bexperian\b/i.test(t);
  const c = /\bcarfax\b/i.test(t);
  return a && !c ? "AutoCheck" : c && !a ? "Carfax" : null;
}

/** "12/26/26", "02/12/2014" in parts as an ISO date, or null when it's no real day. */
function usDate(mo: string, d: string, y: string): string | null {
  const [m, day, year] = [Number(mo), Number(d), Number(y) + (y.length === 2 ? 2_000 : 0)];
  if (m < 1 || m > 12 || day < 1 || day > 31 || year < 1980 || year > 2100) return null;
  return `${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * What a Carfax brands row says. "Damage Brands / Salvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon / Guaranteed /
 * No Problem": the list names what was checked, the words after it are the answer, one per owner. A problem for any owner
 * is a problem; null when the row gives no answer.
 */
export function brandsRow(t: string, label: "damage" | "odometer"): "problem" | "none" | null {
  let said: "problem" | "none" | null = null;
  for (const m of t.matchAll(new RegExp(`\\b${label} brands\\b(.{0,300})`, "gi"))) {
    const row = m[1].split(/\b(?:damage brands|odometer brands|detailed history|ownership history|additional history|title history|glossary)\b/i)[0];
    if (/(?<!\bno )\bproblems? (?:reported|indicated|found)\b/i.test(row)) return "problem";
    if (/\bno problems?\b/i.test(row)) said = "none";
  }
  return said;
}

/** The report's own dated rows: miles a year, the first title, the newest reading, and what it says went wrong. */
function readDetails(t: string): Pick<HistoryFacts, "milesPerYear" | "firstTitled" | "lastReading" | "odometerProblem" | "totalLoss"> {
  const out: ReturnType<typeof readDetails> = {};
  const n = (s: string) => Number(s.replace(/,/g, ""));
  const rates = [
    ...[...t.matchAll(/\bestimated miles driven per year:?((?:\s*[\d,]{3,7}\s*\/\s*(?:yr|year))+)/gi)].flatMap((m) => [...m[1].matchAll(/[\d,]{3,7}/g)].map((x) => n(x[0]))),
    ...[...t.matchAll(/\b([\d,]{3,7})\s*mi\s*\/\s*(?:yr|year)\b/gi)].map((m) => n(m[1])),
  ].filter((x) => x >= 100 && x <= 200_000);
  if (rates.length) out.milesPerYear = Math.max(...rates);
  const first = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(?:(\d{1,3}(?:,\d{3})+|\d{1,6})\s+)?(?:(?!\d{1,2}\/\d{1,2}\/\d{4}).){0,160}?\bfirst owner reported\b/i.exec(t);
  const titled = first ? usDate(first[1], first[2], first[3]) : null;
  if (titled) out.firstTitled = { date: titled, miles: first![4] ? n(first![4]) : null };
  const readings = [...t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,3}(?:,\d{3})+)(?!\d|,|\/)/g)].flatMap((m) => {
    const date = usDate(m[1], m[2], m[3]);
    return date && n(m[4]) <= 1_000_000 ? [{ date, miles: n(m[4]) }] : [];
  });
  if (readings.length) out.lastReading = readings.sort((a, b) => b.date.localeCompare(a.date) || b.miles - a.miles)[0];
  if (brandsRow(t, "odometer") === "problem" || /(?<!\bno (?:indication of an? )?)\bodometer (?:rollback|problem|discrepancy)s? (?:reported|indicated|found)\b/i.test(t)) out.odometerProblem = true;
  if (/(?<!\bno )\btotal loss (?:reported|event reported|indicated)\b/i.test(t)) out.totalLoss = true;
  return out;
}

/** "provided by Autocheck on 10/24/2026", "AutoCheck report as of Oct 24, 2026", "Carfax report dated 2026-10-24". */
function asOf(t: string): string | null {
  // Carfax writes "available as of 12/26/26 at 9:05:00 AM": a two-digit year is this century's.
  const m = /\b(?:provided by|from|as of|dated|run on|report date:?|data (?:as )?of)\s+(?:autocheck|carfax|experian)?\s*(?:on\s+)?(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b(?!\/)/i.exec(t)
    ?? /\b(?:autocheck|carfax|experian)\b[^.\n]{0,40}?\b(?:on|as of|dated)\s+(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b(?!\/)/i.exec(t);
  const day = m ? usDate(m[1], m[2], m[3]) : null;
  if (day) return day;
  const iso = /\b(?:as of|dated|report date:?)\s+(\d{4})-(\d{2})-(\d{2})\b/i.exec(t);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/**
 * The facts a history summary states, from text that is about this car only (the caller cuts other cars' cards off:
 * lib/listing/parse `thisCarPart`). Empty object when it says nothing about history.
 */
export function readHistoryFacts(text: string): HistoryFacts {
  const t = text.replace(/\s+/g, " ");
  const out: HistoryFacts = {};
  // Structural first, so "no structural damage reported" never reads as "no damage" or as a report.
  let rest = t;
  if (/\bno (?:structural|frame) damage(?: reported)?\b/i.test(rest)) {
    out.structuralNone = true;
    rest = rest.replace(/\bno (?:structural|frame) damage(?: reported)?\b/gi, " ");
  }
  // Explicit zeros ("No accidents or damage reported", "0 accidents", "No accidents").
  const zero = /\b(?:no|zero|0) (?:reported )?accidents?(?: (?:or|and|\/) damage)?(?: reported)?\b|\bno accidents? or damage\b|\baccidents?(?: or damage)?:?\s*(?:none|0)(?: reported)?\b/i;
  // A count: "4 accidents", "4 Accidents reported", "one accident", "Accidents: 4".
  // "At least 1 accident" is a lower bound, never a count of one.
  const atLeast = /\bat least (?:1|one) accident\b/i.test(rest);
  // "Owner 1" and then the heading "Accident / Damage" isn't one accident.
  const count = /(?<!\bowner )\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten) (?:reported )?accidents?\b|\baccidents?(?: reported)?:\s*(\d{1,2})\b(?![/.-]\d)/i.exec(rest.replace(new RegExp(zero.source, "gi"), " ").replace(/\bat least (?:1|one) accidents?\b/gi, " "));
  // Carfax's own line, "Accident reported: 11/24/2023" or "Accident reported: minor damage": one happened, the total
  // isn't said. (Until Dec 26, 2026 the date's month was read as the count: "11 accidents".)
  const oneSaid = /\baccident reported:\s*(?!no\b|none\b|0\b|n\/a)\S/i.test(rest);
  const damage = /\baccident(?:s)? (?:or|\/) damage reported\b|\bdamage reported\b/i.test(rest.replace(new RegExp(zero.source, "gi"), " "));
  if (count) {
    const n = num(count[1] ?? count[2]);
    if (n != null && n > 0) out.accidents = n;
  } else if (atLeast || oneSaid) out.accidents = null;
  if (out.accidents === undefined && zero.test(rest)) out.accidents = 0;
  if (damage && !(out.accidents && out.accidents > 0)) out.damageReported = true;
  // Owners: "2 owners", "One owner", "1-owner", "Owners: 2". Never read as accidents.
  const ow = /\b(\d{1,2}|one|two|three|four|five|single)[- ](?:previous |prior )?owners?\b|\bowners?:\s*(\d{1,2})\b/i.exec(t);
  if (ow) {
    const n = num(ow[1] ?? ow[2]);
    if (n != null && n > 0) out.owners = n;
  }
  const brands = brandsRow(t, "damage");
  if (brands === "problem" || (/\b(?:salvage|rebuilt|reconstructed|flood|junk|lemon|branded) title\b|\btitle (?:brand|problem)s? reported\b/i.test(t) && !/\bno (?:salvage|branded|title (?:brand|problem))/i.test(t))) out.title = "branded";
  else if (brands === "none" || /\bclean title\b|\bno title (?:brands?|problems?)(?: reported)?\b/i.test(t)) out.title = "clean";
  const use: UseLabel[] = [];
  if (/\bnon-?personal use\b/i.test(t)) use.push("non-personal");
  // "Personal use", and Carfax's own lines: "Type of owner Personal", "Titled or registered as personal vehicle",
  // "Purchased: 2014 Personal Vehicle" ("Personal lease" is a lease). A dealer's "for your personal vehicle" is no label.
  if (/\bpersonal use\b|\btypes? of owners?:? personal\b(?! lease)|\b(?:registered as (?:an? )?|purchased:? \d{4} |owner vehicle )personal vehicle\b/i.test(t.replace(/\bnon-?personal use\b/gi, " "))) use.push("personal");
  if (/\brental\b(?! car insurance)/i.test(t) && /\b(?:used as a |former |prior |was a )?rental(?: (?:use|vehicle|car))?\b/i.test(t)) use.push("rental");
  if (/\bfleet (?:use|vehicle)\b/i.test(t)) use.push("fleet");
  if (/\bcommercial use\b|\btypes? of owners?:? commercial\b|\bregistered as (?:an? )?commercial vehicle\b/i.test(t)) use.push("commercial");
  if (/\blease(?:d)? (?:use|vehicle)\b|\bpersonal lease\b/i.test(t)) use.push("lease");
  // "Taxi Vehicle", "Taxi use", "used as a taxi" (not "no taxi use").
  if (/\btaxi(?:\s+(?:vehicle|use|cab))?\b/i.test(t) && !/\bno (?:taxi|livery)\b/i.test(t)) use.push("taxi");
  if (use.length) out.use = use;
  Object.assign(out, readDetails(t));
  const said = out.accidents !== undefined || out.damageReported || out.structuralNone || out.owners || out.title || out.use || out.milesPerYear || out.odometerProblem || out.totalLoss;
  if (said || /\bvehicle history data provided by\b/i.test(t)) {
    out.provider = provider(t);
    out.asOf = asOf(t);
  }
  return out;
}

/**
 * A listing page's history, read from the page's own text: `subject` is this car's part (other cars' cards removed),
 * `whole` the whole page. When the page carries a provider's history footnote about this vehicle ("Vehicle history
 * data provided by Autocheck on 10/24/2026") but this car's part states no history fact, the section is marked unread:
 * a history exists and wasn't seen, which is never a zero.
 */
export function pageHistory(subject: string, whole: string): HistoryFacts | null {
  const own = readHistoryFacts(subject);
  const stated = own.accidents !== undefined || own.damageReported || own.owners || own.use || own.structuralNone;
  if (stated) return own;
  const foot = /\bvehicle history data provided by\s+(autocheck|carfax|experian)\b[^\n]{0,40}/i.exec(whole);
  if (foot) return { unread: true, provider: provider(foot[0]), asOf: asOf(foot[0]), ...(own.title ? { title: own.title } : {}) };
  return own.title ? own : null;
}

/** The summary in plain words for a card: "4 accidents reported (AutoCheck, Oct 24, 2026)". */
export function accidentsText(f: Pick<HistoryFacts, "accidents" | "damageReported" | "provider" | "asOf">): string | null {
  const by = [f.provider, f.asOf ? dateWords(f.asOf) : null].filter(Boolean).join(", ");
  const tail = by ? ` (${by})` : "";
  if (f.accidents && f.accidents > 0) return `${f.accidents} accident${f.accidents === 1 ? "" : "s"} reported${tail}`;
  if (f.accidents === null) return `At least one accident reported${tail}`;
  if (f.damageReported) return `Accident or damage reported${tail}`;
  if (f.accidents === 0) return `No accidents reported${tail}`;
  return null;
}

/** "Dec 24, 2026": a bare date as it is, a moment as its day in Eastern time, like every other time on the site (8 PM on
 * Dec 24 is already Dec 25 in UTC, which the report of the end-to-end run printed). */
const words = (timeZone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
// Made once: a new one for every date was most of the time a decision takes.
const [DAY_WORDS, TIME_WORDS] = [words("UTC"), words("America/New_York")];
export function dateWords(iso: string): string {
  const bare = iso.length <= 10;
  const d = new Date(bare ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : (bare ? DAY_WORDS : TIME_WORDS).format(d);
}

/** Keeps only well-formed facts (stored JSON is read back through this). */
export function cleanHistoryFacts(raw: unknown): HistoryFacts | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: HistoryFacts = {};
  if (r.accidents === null) out.accidents = null;
  else if (typeof r.accidents === "number" && Number.isInteger(r.accidents) && r.accidents >= 0 && r.accidents <= 50) out.accidents = r.accidents;
  if (r.damageReported === true) out.damageReported = true;
  if (r.structuralNone === true) out.structuralNone = true;
  if (typeof r.owners === "number" && Number.isInteger(r.owners) && r.owners > 0 && r.owners <= 30) out.owners = r.owners;
  if (r.title === "clean" || r.title === "branded") out.title = r.title;
  const USES: UseLabel[] = ["personal", "non-personal", "rental", "fleet", "commercial", "lease", "taxi"];
  if (Array.isArray(r.use)) {
    const u = r.use.filter((x): x is UseLabel => USES.includes(x as UseLabel));
    if (u.length) out.use = [...new Set(u)];
  }
  if (r.provider === "AutoCheck" || r.provider === "Carfax") out.provider = r.provider;
  else if (r.provider === null) out.provider = null;
  if (typeof r.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.asOf)) out.asOf = r.asOf;
  else if (r.asOf === null) out.asOf = null;
  const day = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const miles = (v: unknown, least = 0): v is number => typeof v === "number" && Number.isInteger(v) && v >= least && v <= 1_000_000;
  if (miles(r.milesPerYear, 100) && r.milesPerYear <= 200_000) out.milesPerYear = r.milesPerYear;
  const ft = r.firstTitled as Record<string, unknown> | null | undefined;
  if (ft && typeof ft === "object" && day(ft.date)) out.firstTitled = { date: ft.date, miles: miles(ft.miles) ? ft.miles : null };
  const lr = r.lastReading as Record<string, unknown> | null | undefined;
  if (lr && typeof lr === "object" && day(lr.date) && miles(lr.miles)) out.lastReading = { miles: lr.miles, date: lr.date };
  if (r.odometerProblem === true) out.odometerProblem = true;
  if (r.totalLoss === true) out.totalLoss = true;
  if (r.unread === true) out.unread = true;
  if (CHANNELS.includes(r.channel as Channel)) out.channel = r.channel as Channel;
  if (typeof r.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(r.vin)) out.vin = r.vin;
  if (typeof r.seenAt === "string" && r.seenAt.length <= 40 && !Number.isNaN(Date.parse(r.seenAt))) out.seenAt = new Date(r.seenAt).toISOString();
  const detail = cleanHistoryDetail(r.detail);
  if (detail) out.detail = detail;
  return Object.keys(out).length ? out : null;
}
