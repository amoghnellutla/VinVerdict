/**
 * Read the proof a person attaches in "Check it yourself": a screenshot (read
 * on their device) or pasted text from a Carfax or AutoCheck report, NICB
 * VINCheck, a recall lookup, NMVTIS or an auction page. Pure and
 * browser-safe; nothing here touches the network.
 *
 * Accuracy rule (lib/history-report.ts): only clear, unambiguous phrases
 * count. Anything the reader isn't sure about is left out rather than
 * guessed, and the person can always set the answers themselves.
 *
 * Each fact is read with its own polarity (`factIn`): a line that says it
 * happened ("Structural damage reported"), a line that says it wasn't
 * reported ("No structural damage reported to CARFAX"), or only its name (a
 * heading, a legend, a checklist row). "Not reported" is never "verified
 * clean", and a denial never hides a different line that reports a problem.
 */

import type { Damage, ReportAnswers } from "@/lib/history-report";
import { brandsRow } from "./history-facts";
import { KNOWN_MAKES, modelNamed } from "@/lib/listing/parse";
import { checkVin } from "@/lib/vin";

/** Which "Check it yourself" row a proof belongs to. */
export type ProofKind = "history" | "nhtsa" | "maker" | "nicb" | "nmvtis" | "google";
export type ProofSource = "carfax" | "autocheck" | "nicb" | "nhtsa" | "maker" | "nmvtis" | "auction" | "unknown";
export type FindingStatus = "good" | "bad" | "warn" | "info";
export type Finding = { key: string; label: string; status: FindingStatus };

/** A car a document names ("2012 Ford Focus"), as written in it. */
export type NamedCar = { year: number; make: string; model: string | null };

/** What an auction record says, each part kept apart: a bid isn't a sale, a venue isn't damage, a sale document isn't today's title. */
export type AuctionRead = {
  venue: string | null;
  lot: string | null;
  /** The sale's outcome as the record states it; "conflicting" when it says two things and no dates order them. */
  status: "sold" | "not-sold" | "pending" | "withdrawn" | "upcoming" | "conflicting" | null;
  /** "Reserve not met", "On approval"…: the record's own words for the status. */
  statusText: string | null;
  /** Each amount with what kind of amount it is. Only a "sale price" is what the car sold for. */
  amounts: { type: "high bid" | "final bid" | "buy now offer" | "sale price"; usd: number }[];
  /** Primary and secondary damage as written ("Front end", "Normal wear"). */
  damage: string[];
  /** Any damage beyond wear ("normal wear", "minor dents/scratches" and "none" aren't). */
  damaged: boolean;
  /** The sale document / title type as written, and the brand it names, if any. */
  document: string | null;
  brand: string | null;
  date: string | null;
  /** An invoice or receipt: proof that someone bought it at that sale, not who sells it today. */
  invoice: boolean;
};

export type ProofRead = {
  source: ProofSource;
  kind: ProofKind | null;
  /** Valid VINs found in the text (check digit passes). */
  vins: string[];
  findings: Finding[];
  /** History-report answers this proof settles. */
  report: Partial<ReportAnswers>;
  odometer: { miles: number; date: string | null } | null;
  openRecalls: number | null;
  /** Owner count the report states, or null. */
  owners?: number | null;
  /** Hybrid, plug-in or electric, when the report's vehicle line says so ("| Hybrid |"). */
  powertrain?: "hybrid" | "plug-in hybrid" | "electric";
  /** VINs shown only in part ("1FAHP3F2****12345", or "…310542" for "VIN ending in 310542"): `*` marks a hidden character. */
  masked?: string[];
  /** Cars the document names by year, make and model. */
  cars?: NamedCar[];
  /** A document naming several VINs, read again one car at a time (lib/evidence/combine `readFor`). */
  byVin?: Record<string, ProofRead>;
  /** An auction record's parts (source "auction"). */
  auction?: AuctionRead;
  /** Dated damage events the report lists ("11/24/2023"), each once. */
  events?: string[];
};

export const SOURCE_NAME: Record<ProofSource, string> = {
  carfax: "Carfax",
  autocheck: "AutoCheck",
  nicb: "NICB VINCheck",
  nhtsa: "NHTSA recall lookup",
  maker: "Maker recall lookup",
  nmvtis: "NMVTIS",
  auction: "Auction listing",
  unknown: "Unrecognized",
};

const KIND_OF: Record<ProofSource, ProofKind | null> = {
  carfax: "history",
  autocheck: "history",
  nicb: "nicb",
  nhtsa: "nhtsa",
  maker: "maker",
  nmvtis: "nmvtis",
  auction: "google",
  unknown: null,
};

/** Text as OCR or a copy gives it: one line, single spaces, "®" and similar dropped. */
function tidy(text: string): string {
  return text.replace(/[®©™]/g, "").replace(/\s+/g, " ").trim();
}

export function classifyProof(text: string): ProofSource {
  const t = tidy(text).toLowerCase();
  // NICB's results page mentions Carfax too, so it goes first. But a Carfax lists NICB as the source of one of its
  // lines ("01/14/2013 NICB Vehicle manufactured"): the report's own name settles that.
  const report = /\b(?:carfax|autocheck) (?:vehicle history )?report\b/.test(t) && /\b(?:service history records?|detailed records? available|owner 1|autocheck score|damage brands|odometer brands)\b/.test(t);
  if (/vincheck/.test(t) || (!report && /national insurance crime bureau|\bnicb\b/.test(t))) return "nicb";
  // An auction house's lot page links to an AutoCheck or Carfax report: its own fields (lot, damage, sale document,
  // bids) make it an auction record unless the text is itself a history report (which can list an auction event).
  const house = /copart|\biaai?\b|insurance auto auctions?|salvage auction|\bmanheim\b|\badesa\b|\bacv auctions?\b/.test(t);
  const lotFields = /\b(?:lot\s*(?:#|no\.?|number)|stock\s*#|primary damage|sale doc(?:ument)?|title\/sale doc|high bid|final bid|buy (?:it )?now)\b/.test(t);
  if (house && lotFields && !/vehicle history report|carfax report|autocheck (?:report|score)|history report run/.test(t)) return "auction";
  if (/autocheck|experian/.test(t)) return "autocheck";
  if (/carfax/.test(t)) return "carfax";
  if (/nmvtis|national motor vehicle title/.test(t)) return "nmvtis";
  if (/copart|\biaai\b|insurance auto auctions?|salvage auction|auction (lot|sale date)/.test(t)) return "auction";
  if (/nhtsa|safercar|unrepaired recalls?/.test(t)) return "nhtsa";
  if (/recall/.test(t) && /toyota|lexus|honda|acura|mazda|subaru|nissan|hyundai|kia|ford|chevrolet|gm\b/.test(t)) return "maker";
  return "unknown";
}

export function findVins(text: string): string[] {
  const found = text.toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/g) ?? [];
  return [...new Set(found)].filter((v) => checkVin(v).ok);
}

/** VINs shown in part: 17 characters with some hidden ("1FAHP3F2****12345"), or "VIN ending in 310542". */
export function findMaskedVins(text: string): string[] {
  const up = text.toUpperCase();
  const out = new Set<string>();
  for (const m of up.matchAll(/(?<![A-Z0-9*•#_])([A-HJ-NPR-Z0-9*•#_]{17})(?![A-Z0-9*•#_])/g)) {
    const v = m[1].replace(/[•#_]/g, "*");
    const known = v.replace(/\*/g, "").length;
    if (v.includes("*") && known >= 6) out.add(v);
  }
  for (const m of up.matchAll(/\bVIN\b[^A-Z0-9\n]{0,20}(?:ENDING(?: IN| WITH)?|LAST \d{1,2}(?: DIGITS| CHARACTERS)?)\s*[:#]?\s*([A-HJ-NPR-Z0-9]{4,8})\b/g)) {
    out.add(`${"*".repeat(17 - m[1].length)}${m[1]}`);
  }
  return [...out];
}

const MAKE_ALIAS: Record<string, string> = { chevy: "Chevrolet", vw: "Volkswagen", mercedes: "Mercedes-Benz" };
const MAKES_RE = new RegExp(
  `\\b((?:19[89]|20[0-4])\\d)\\s+(${[...KNOWN_MAKES, ...Object.keys(MAKE_ALIAS)].sort((a, b) => b.length - a.length).map((m) => m.replace(/[-]/g, "[- ]?").replace(/ /g, "\\s+")).join("|")})\\b\\s*([^\\n]{0,40})`,
  "gi",
);

/** Cars named by year, make and a model VinVerdict knows ("2012 Ford Focus"), in order, each once. A make alone ("2024 Toyota of Ashland") isn't one. */
export function namedCars(text: string): NamedCar[] {
  const out: NamedCar[] = [];
  for (const m of text.matchAll(MAKES_RE)) {
    const typed = m[2].replace(/\s+/g, " ");
    const make = MAKE_ALIAS[typed.toLowerCase()] ?? KNOWN_MAKES.find((k) => k.toLowerCase().replace(/[- ]/g, "") === typed.toLowerCase().replace(/[- ]/g, "")) ?? null;
    if (!make) continue;
    const model = modelNamed(make, m[3]);
    if (!model) continue;
    const car = { year: Number(m[1]), make, model };
    if (!out.some((c) => c.year === car.year && c.make === car.make && c.model === car.model)) out.push(car);
  }
  return out;
}

/** The document's own identity: full VINs, VINs shown in part and the cars it names (for lib/evidence/combine `proofMatch`). */
export function docIdentity(text: string): { masked: string[]; cars: NamedCar[] } {
  return { masked: findMaskedVins(text), cars: namedCars(text) };
}

// ----- Reading one fact with its polarity -----------------------------------------------------------------------

/**
 * The text's lines as written, with a line that ends mid-phrase ("No", "reported to", "…or") or a line that carries
 * on the one before ("reported to CARFAX") joined back: OCR and narrow columns wrap one sentence over several lines,
 * while a report's separate rows stay apart (so "No accidents" can't reach into the next row).
 */
export function logicalLines(raw: string): string[] {
  const out: string[] = [];
  for (const line0 of raw.replace(/[®©™]/g, "").split(/\r?\n/)) {
    const line = line0.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const prev = out.length ? out[out.length - 1] : null;
    const dangling = prev !== null && /\b(?:no|not|never|without|none|nor|or|and|of|to|a|an|the|any|was|were|has|had|have|been|is|are|with)$/i.test(prev);
    const carriesOn = /^[a-z]/.test(line) || /^(?:reported|found|indicated|deployed|recorded)\b/i.test(line);
    if (prev !== null && (dangling || carriesOn)) {
      out[out.length - 1] = `${prev} ${line}`;
    } else out.push(line);
  }
  return out;
}

/** Clauses: lines split at sentence ends, ";" and table bars. */
function clausesOf(lines: string[]): string[] {
  return lines
    // OCR glues a short "No" to the next word ("Nostructural damage"): only before the words a denial is about.
    .map((l) => l.replace(/\b(no|n0)(?=(?:structural|frame|accidents?|damage|air ?bags?|total loss|flood|theft|odometer)\b)/gi, "$1 "))
    .flatMap((l) => l.split(/(?<=[a-z0-9)][.!?;])\s+|\s*\|\s*/i)).map((c) => c.trim()).filter(Boolean);
}

const NEGATOR = /\b(?:no|n0|not|never|without|none|nor|zero|0)\b/gi;
/** Words that can sit between "no" and the fact without ending its reach ("No reported structural damage", "no indication of"). */
const FILLER = /\b(?:reported|known|recorded|prior|previous|major|significant|serious|any|a|an|the|been|in|involved|indications?|history|records?|evidence|signs?|reports?|of|other|as|to)\b/gi;
/** Words that only say which kind ("No structural damage", "no flood or fire damage"): still inside the denial. */
const KIND_WORDS = /\b(?:structural|frame|flood|water|fire|hail|minor|moderate|severe|collision|body|unrepaired|airbag|odometer|accident)\b/gi;
/** After the fact, its denial: "Structural damage: none reported", "| No Issues Reported", "Airbags did not deploy". */
const DENIED_AFTER = /^\s*(?:check|history|records?|reported|brands?|problems?|issues?)?\s*[:\-–]?\s*(?:[✓✔]\s*)?(?:(?:guaranteed\s+)?no(?:ne)?(?:\s+(?:issues?|problems?|records?|events?|brands?))?(?:\s+(?:reported|indicated|found|on record))?\b|not (?:reported|indicated|found|deployed)\b|(?:did|do|does|has|have) not (?:deploy|been)\b|n\/a\b)/i;
/** After the fact, that it happened: "Structural damage reported", "Airbags deployed", "Total loss: Yes". */
const AFFIRMED_AFTER = /^\s*(?:check\s*)?[:\-–]?\s*(?:(?:was|were|has been|have been|is|are)\s+)?(?:reported|indicated|found|detected|recorded|confirmed|identified|deployed|issued|yes\b|problem reported|damage reported|record found)/i;
/** A garbled "No" OCR can leave ("Ne", "lo", "N°"): whether the line denies the fact can't be told. */
const GARBLED_NO = /(?:^|\s)(?:[nN][^a-zA-Z0-9\s]|[lI1|][oO0]|[nN][ceaqu])\s*$/;

export type Polarity = "affirmed" | "denied" | "mentioned" | "unclear" | "absent";

/** Does a negator before the fact reach it? Only across fillers and a list ("No accidents, structural damage or…"), never across a verb or a new row. */
function negatedBefore(before: string): boolean {
  const negs = [...before.matchAll(NEGATOR)];
  const last = negs[negs.length - 1];
  if (!last) return false;
  // "No." as an abbreviation ("Lot No. 123") isn't a negator.
  if (/^\.\s/.test(before.slice(last.index + last[0].length))) return false;
  const span = before.slice(last.index + last[0].length).trim();
  if (/\b(?:but|however|although|though|except|yet|while)\b/i.test(span)) return false;
  // Nothing between them but fillers ("No reported", "no indication of"), or a list that ends in "or", "and", "," or "/"
  // ("No accidents or structural damage"). A noun then a new phrase ("No accidents Structural damage found") is a new row.
  if (!span.replace(FILLER, " ").replace(KIND_WORDS, " ").trim()) return true;
  return /(?:\b(?:or|and|nor)|[,/&])$/i.test(span);
}

/** The polarity of one fact across the text's clauses: an affirmed line wins over a denial elsewhere (bad news wins). */
export function factIn(clauses: string[], fact: RegExp, affirmWithoutVerb = false): { polarity: Polarity; affirmed: string[]; denied: string[] } {
  const affirmed: string[] = [];
  const denied: string[] = [];
  let mentioned = false;
  let unclear = false;
  const re = new RegExp(fact.source, fact.flags.includes("g") ? fact.flags : `${fact.flags}g`);
  for (const c of clauses) {
    for (const m of c.matchAll(re)) {
      const before = c.slice(0, m.index);
      const after = c.slice(m.index + m[0].length);
      if (negatedBefore(before) || DENIED_AFTER.test(after)) denied.push(c);
      else if (GARBLED_NO.test(before.replace(FILLER, " ").replace(KIND_WORDS, " ").replace(/\s+$/, ""))) unclear = true;
      // "Airbags deployed: No" answers the question it asks.
      else if (AFFIRMED_AFTER.test(after) && /^\s*[:\-–]?\s*(?:no|none|n\/a|false)\b/i.test(after.replace(AFFIRMED_AFTER, ""))) denied.push(c);
      else if (AFFIRMED_AFTER.test(after) || /\b(?:reported|declared|recorded|listed|identified|deemed)\s+(?:as\s+)?(?:an?\s+)?$/i.test(before) || affirmWithoutVerb) affirmed.push(c);
      else mentioned = true;
    }
  }
  const polarity: Polarity = affirmed.length ? "affirmed" : unclear ? "unclear" : denied.length ? "denied" : mentioned ? "mentioned" : "absent";
  return { polarity, affirmed, denied };
}

const SEVERITY: Damage[] = ["none", "minor", "moderate", "severe"];
const worse = (a: Damage | undefined, b: Damage): Damage => (!a || a === "unknown" || SEVERITY.indexOf(b) > SEVERITY.indexOf(a) ? b : a);
const num = (s: string) => Number(s.replace(/,/g, ""));

/** Recall counts as recall lookups word them. */
function openRecalls(t: string): number | null {
  if (/\b(no|0|zero) (open|unrepaired|incomplete|outstanding) (safety )?recalls?\b/i.test(t)) return 0;
  const m = t.match(/\b(\d{1,2}) (open|unrepaired|incomplete|outstanding) (safety )?recalls?\b/i);
  if (m) return Number(m[1]);
  if (/recall status:? (incomplete|remedy not yet available)/i.test(t)) return 1;
  return null;
}

/** Carfax and AutoCheck: accidents, title, owners, use, odometer. */
function readHistoryReport(t: string, raw: string, src: "carfax" | "autocheck", out: ProofRead) {
  const name = SOURCE_NAME[src];
  const add = (f: Finding) => out.findings.push(f);
  const clauses = clausesOf(logicalLines(raw));
  // Only this car's own events count. Carfax's legend ("Damage Severity Scale Minor Moderate Severe") and its
  // glossary ("Severe damage usually affects multiple components…") name every level on every report (real case: a
  // minor guardrail scrape read as "severe, structural or airbag").
  const legend = (c: string) => c
    .replace(/damage severity scale:?\s*minor\s+moderate\s+severe/gi, " ")
    .replace(/damage events result in one of the following severity levels:?/gi, " ")
    .replace(/\b(?:minor|moderate|severe):\s*(?:generally,?\s*)?(?:minor |moderate |severe )?damage[^.]*\.?/gi, " ")
    .replace(/\b(?:minor|moderate|severe) damage (?:is usually|is generally|is cosmetic|may affect|may impair|usually affects|typically)[^.]*\.?/gi, " ")
    .replace(/^\s*minor\s+moderate\s+severe\s*$/i, " ");
  const own = clauses.map(legend);

  // Accidents and damage: each fact with its own polarity.
  const anyDamage = factIn(own, /\b(?:accidents?(?: or damage)?|damage)(?= reported\b)/i);
  // "Owner 1" and then the heading "Accident / Damage" isn't one accident.
  const counted = [...t.matchAll(/(?<!\bowner )\b(\d{1,2}|zero|no) (?:accidents?|damage (?:events?|reports?))(?: (?:reported|on record))?\b/gi)].map((m) => (/^(?:zero|no|0)$/i.test(m[1]) ? 0 : Number(m[1])));
  const structural = factIn(own, /\b(?:structural|frame) damage\b/i);
  const airbag = factIn(own, /\bair ?bags?(?: deployment)?\b/i);
  const levels: Damage[] = [];
  for (const c of own) {
    for (const m of c.matchAll(/\b(minor|moderate|severe|functional|disabling) damage\b/gi)) {
      if (negatedBefore(c.slice(0, m.index)) || DENIED_AFTER.test(c.slice(m.index + m[0].length))) continue;
      const lvl = m[1].toLowerCase();
      levels.push(lvl === "minor" ? "minor" : lvl === "moderate" || lvl === "functional" ? "moderate" : "severe");
    }
  }
  let damage: Damage | undefined;
  for (const l of levels) damage = worse(damage, l);
  const severeWhy = [structural.polarity === "affirmed" ? "structural damage" : null, airbag.polarity === "affirmed" ? "airbags deployed" : null].filter(Boolean);
  if (severeWhy.length) damage = worse(damage, "severe");
  if (!damage && (anyDamage.polarity === "affirmed" || counted.some((n) => n > 0))) damage = worse(damage, "moderate");
  const saysNone = anyDamage.polarity === "denied" || (counted.length > 0 && counted.every((n) => n === 0));

  // Dated events, each once ("11/24/2023 Accident reported: minor damage"; the summary and the detailed list repeat it).
  const evs = [...t.matchAll(/(\d{1,2}\/\d{1,2}\/\d{4})\.?\s+(?:damage report\s+)?(?:accident|damage) reported:?\s*(?:minor|moderate|severe|functional|disabling) damage\b/gi)];
  const reported = [...t.matchAll(/(?:accident|damage) reported:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/gi)].map((m) => m[1]);
  const dates = [...new Set([...evs.map((e) => e[1]), ...reported])];
  if (dates.length) out.events = dates;
  if (damage) {
    out.report.damage = damage;
    // What Carfax says happened, in its own words: "11/24/2023: vehicle ran off road, it hit a guardrail, damage to left rear".
    const ev = evs[0] ?? null;
    const bits = [...new Set(evs.filter((e) => e[1] === ev?.[1]).flatMap((e) =>
      [...t.slice(e.index + e[0].length, e.index + e[0].length + 260).matchAll(/\b(vehicle ran off (?:the )?road|it hit (?:a |an |another )?[a-z]+|damage to (?:the )?(?:left|right|front|rear)(?: (?:front|rear|side))?|collision with (?:a |an |another )?[a-z]+(?: [a-z]+)?|airbags did not deploy|air ?bags? deployed|vehicle towed|disabled vehicle)\b/gi)].map((m) => m[1].toLowerCase()),
    ))];
    const what = ev && bits.length ? `${ev[1]}: ${bits.join(", ")}` : null;
    const more = dates.length > 1 ? `; ${dates.length} dated events: ${dates.join(", ")}` : "";
    const level = damage === "severe" ? `severe damage (${severeWhy.length ? severeWhy.join(" and ") : "structural or airbag"})` : `${damage} damage`;
    add({ key: "damage", label: `${name}: ${level} reported${what ? ` (${what}${more})` : more ? ` (${more.slice(2)})` : ""}`, status: "bad" });
    // The report says both: its summary line denies what another line reports. The worse line counts; say so.
    if (saysNone || (structural.polarity === "affirmed" && structural.denied.length) || (airbag.polarity === "affirmed" && airbag.denied.length)) {
      const deniedLine = (anyDamage.denied[0] ?? structural.denied[0] ?? airbag.denied[0] ?? "").slice(0, 80);
      add({ key: "damage-conflict", label: `${name} says both: "${deniedLine}" and that there was ${severeWhy.length ? severeWhy.join(" and ") : `${damage} damage`}. The line with the problem counts: ask about it and read the full report`, status: "warn" });
    }
  } else if (saysNone) {
    out.report.damage = "none";
    add({ key: "damage", label: `${name}: no accidents or damage reported`, status: "good" });
  }
  if (!damage && (structural.polarity === "unclear" || airbag.polarity === "unclear")) {
    add({ key: "damage-unclear", label: `${name}: couldn't read for sure whether it reports ${structural.polarity === "unclear" ? "structural damage" : "an airbag deployment"} (the words before it are blurred). Check that line on the report itself`, status: "warn" });
  }

  // Title. A brand named on a line that doesn't deny it ("Rebuilt title", "Title brand: Salvage"); "no salvage title" denies only itself.
  const brand = factIn(own, /\b(?:salvage|rebuilt|reconstructed|flood|junk|lemon|fire|hail)(?: title| brand(?:ed)?(?: title)?)\b/i, true);
  const brandField = factIn(own, /\b(?:title brand|branded title|brand)s?\s*:\s*(?=salvage|rebuilt|reconstructed|flood|junk|lemon|fire)/i, true);
  // Carfax's own row, with its result a line or two below the list: "Guaranteed No Problem" under Odometer Brands never
  // clears a "Problem Reported" under Damage Brands (2026-12-26: that read as a clean title).
  const row = brandsRow(t.replace(/\s+/g, " "), "damage");
  if (brand.polarity === "affirmed" || brandField.polarity === "affirmed" || row === "problem") {
    out.report.title = "branded";
    add({ key: "title", label: `${name}: branded title (salvage, rebuilt, flood or similar)`, status: "bad" });
  } else if (row === "none" || (!/\bdamage brands\b/i.test(t) && /guaranteed no problem/i.test(t)) || /no (reported )?(major )?(state )?title brands?|no title (problems?|brands?|issues?)|clean title/i.test(t)) {
    out.report.title = "clean";
    add({ key: "title", label: `${name}: no title brands`, status: "good" });
  }

  // Insurance total loss, theft and flood damage: each its own fact, read with its polarity.
  const totalLoss = factIn(own, /\b(?:total loss|totaled|total-loss)(?: (?:record|event|vehicle))?\b/i);
  if (totalLoss.polarity === "affirmed") add({ key: "total-loss", label: `${name}: insurance total loss reported`, status: "bad" });
  const theft = factIn(own, /\b(?:theft|stolen)(?: (?:record|vehicle|report))?\b/i);
  if (theft.polarity === "affirmed") add({ key: "theft", label: `${name}: theft reported`, status: "bad" });
  const flood = factIn(own, /\b(?:flood|water|fire|hail) damage\b/i);
  if (flood.polarity === "affirmed") add({ key: "flood", label: `${name}: ${flood.affirmed[0].match(/\b(flood|water|fire|hail) damage\b/i)?.[0].toLowerCase() ?? "flood damage"} reported`, status: "bad" });

  // Owners.
  const owners = t.match(/\bowners?\s*[-:]\s*(\d{1,2})\b/i) ?? t.match(/\b(\d{1,2})\s+(previous\s+)?owners?\b/i) ?? t.match(/\b(\d)-owner\b/i);
  if (owners) {
    const n = Number(owners[1]);
    if (n >= 1 && n <= 20) {
      out.owners = n;
      add({ key: "owners", label: `${name}: ${n} owner${n > 1 ? "s" : ""}`, status: n >= 4 ? "warn" : "info" });
    }
  }

  // Use.
  const use = t.match(/(vehicle usage|types? of owners?|usage)\s*:?\s*((personal|lease|rental|fleet|commercial|taxi|government|police|corporate)([\s,/&]+(and\s+)?(personal|lease|rental|fleet|commercial|taxi|government|police|corporate))*)/i);
  if (use) {
    const words = use[2].toLowerCase();
    const risky = /rental|fleet|commercial|taxi|government|police|corporate/.test(words);
    out.report.commercial = risky;
    add({ key: "use", label: `${name}: used as ${words.replace(/\s*[,/&]\s*/g, ", ")}`, status: risky ? "warn" : "info" });
  }

  // Odometer.
  const odo = t.match(/last reported odometer:?\s*([\d,]{3,9})\s*(?:mi(?:les)?)?\s*\(?(\d{1,2}\/\d{1,2}\/\d{4})?/i);
  if (odo && num(odo[1]) > 0) out.odometer = { miles: num(odo[1]), date: odo[2] ?? null };
  // Carfax's header: "126,357 mi | VIN: 4T1B11HK8JU145889" (real case 34).
  const head = !out.odometer ? t.match(/\b(\d{1,3}(?:,\d{3})+|\d{4,6})\s*mi\b\s*\|?\s*VIN\b/i) : null;
  if (head && num(head[1]) > 0) out.odometer = { miles: num(head[1]), date: null };
  // An odometer problem only when a line says so ("Odometer rollback reported", "Not Actual Mileage Problem Reported").
  // Carfax lists the brands it checked for ("Not Actual Mileage | Exceeds Mechanical Limits … No Problem") and says
  // "No indication of an odometer rollback" on clean reports: names and denials aren't problems.
  const odometer = factIn(own, /\b(?:odometer (?:rollback|problem|discrepancy|tampering|fraud)|not actual mileage|exceeds mechanical limits?)\b/i);
  const brandedMiles = own.some((c) => /\b(?:title brand|brand(?:ed)?)\s*:?\s*(?:not actual mileage|exceeds mechanical limits?)\b/i.test(c) && !negatedBefore(c));
  if (odometer.polarity === "affirmed" || brandedMiles || brandsRow(t.replace(/\s+/g, " "), "odometer") === "problem") {
    add({ key: "odometer", label: `${name}: odometer problem reported`, status: "bad" });
  }

  if (/duplicate title/i.test(t)) add({ key: "duplicate", label: `${name}: duplicate title issued (ask why: often a lost title, sometimes hiding a lien)`, status: "info" });
  // The score sits just above "Similar vehicles usually range between X and Y"; anything looser is skipped.
  const near = t.match(/\b(\d{1,3})\b[^\d]{0,40}similar vehicles usually range between (\d{1,3}) and (\d{1,3})/i);
  const labelled = t.match(/autocheck score:?\s*(\d{1,3})\b/i);
  const range = t.match(/range between (\d{1,3}) and (\d{1,3})/i);
  const score = labelled?.[1] ?? near?.[1];
  if (src === "autocheck" && score && range) {
    const s = Number(score);
    const [lo, hi] = [Number(range[1]), Number(range[2])];
    if (s <= 100) add({ key: "score", label: `AutoCheck score ${s} (similar cars score ${lo}–${hi})`, status: s > hi ? "good" : s < lo ? "warn" : "info" });
  }
  const services = t.match(/(\d{1,3}) service history records?/i);
  if (services) add({ key: "service", label: `${name}: ${services[1]} service records`, status: "info" });

  // Miles a year, as the report estimates it ("Estimated miles driven per year 28,462/yr"; "28,462 mi/yr").
  const perYear = t.match(/estimated miles driven per year:?\s*([\d,]{4,7})\s*(?:\/\s*yr|mi)?/i) ?? t.match(/\b(\d{1,3},\d{3})\s*mi\s*\/\s*yr\b/i);
  if (perYear) {
    const n = num(perYear[1]);
    // US average about 13,500 a year (FHWA); 20,000+ is rideshare, delivery or long-commute use.
    if (n >= 1_000 && n <= 200_000) add({ key: "miles-per-year", label: `${name}: about ${n.toLocaleString("en-US")} miles a year${n >= 20_000 ? " (well above the US average of about 13,500: expect more wear)" : ""}`, status: n >= 20_000 ? "warn" : "info" });
  }
  // A loan on the car: the seller must pay it off and hand over the lien release with the title. "No loan or lien reported" isn't one.
  const lien = factIn(own, /\b(?:loan or lien|lien(?:holder)?|loan)(?= reported\b)/i);
  if (lien.polarity === "affirmed") {
    add({ key: "lien", label: `${name}: a loan or lien was reported. Before you pay, make sure it's paid off: a dealer pays it off itself; a private seller must show the lender's payoff letter or a lien release`, status: "info" });
  }
  // Open recalls Carfax names ("Recall #26TF01 EMISSION NONCOMPLIANCE … Status: Remedy Available").
  const rc = t.match(/[Rr][Ee][Cc][Aa][Ll][Ll] #\s*([A-Z0-9]{4,12})\s+([A-Z][A-Z ,&/-]{4,60}?)(?=\s+(?:RECALL|[Rr]ecall|STATUS|[Ss]tatus)\b|\s+-|$)/);
  if (rc && /remedy available|requires service|open recall/i.test(t)) {
    add({ key: "recall-named", label: `${name}: open recall ${rc[1]} (${rc[2].trim().toLowerCase()}). Recall repairs are free at the brand's dealer: ask for it to be done before you buy`, status: "warn" });
  }
  const pt = t.match(/\|\s*(plug-in hybrid|hybrid|electric)\s*\|/i)?.[1]?.toLowerCase();
  if (pt) out.powertrain = pt === "electric" ? "electric" : pt === "plug-in hybrid" ? "plug-in hybrid" : "hybrid";
}

/** NICB VINCheck: theft and insurance total-loss (salvage) records. */
function readNicb(t: string, out: ProofRead) {
  for (const m of t.matchAll(/has\s+(not\s+)?been\s+identified\s+as\s+a\s+vehicle\s+listed\s+in\s+the\s+vincheck\W{0,3}\s*(theft|salvage|total loss)/gi)) {
    const clear = !!m[1];
    const theft = m[2].toLowerCase() === "theft";
    out.findings.push(
      theft
        ? { key: "theft", label: clear ? "NICB: no theft record" : "NICB: reported stolen", status: clear ? "good" : "bad" }
        : { key: "total-loss", label: clear ? "NICB: no insurance total-loss record" : "NICB: insurance total loss (salvage) record", status: clear ? "good" : "bad" },
    );
  }
}

// ----- Auction records -------------------------------------------------------------------------------------------

const VENUES: [RegExp, string][] = [
  [/\bcopart\b/i, "Copart"],
  [/\biaai?\b|insurance auto auctions?/i, "IAA"],
  [/\bmanheim\b/i, "Manheim"],
  [/\bacv auctions?\b/i, "ACV Auctions"],
  [/\badesa\b/i, "ADESA"],
];
/** A sale document that names a brand. */
const DOC_BRAND: [RegExp, string][] = [
  [/reconst|reconstr/i, "reconstructed"], [/rebuil|rebuilt/i, "rebuilt"], [/salvage|\bsv\b/i, "salvage"], [/junk|scrap|dismantl|parts only|destruct|\bcod\b|non.?repairable/i, "junk or parts-only"],
  [/flood|water/i, "flood"], [/fire|burn/i, "fire"], [/lemon|buy ?back/i, "manufacturer buyback"], [/hail/i, "hail"], [/theft recover/i, "theft recovery"],
];
/** Conditions that aren't damage. */
const WEAR = /^(?:normal wear(?: (?:and|&) tear)?|wear and tear|none|no damage|minor dents?(?:\s*\/\s*scratch(?:es)?)?|minor scratch(?:es)?|scratches|dents?\s*\/\s*scratches)$/i;
const money = (s: string) => Number(s.replace(/[$,\s]/g, ""));

function field(lines: string[], t: string, label: RegExp): string | null {
  for (const l of lines) {
    const m = l.match(new RegExp(`^(?:${label.source})\\s*[:#-]?\\s*(.{1,60})$`, "i"));
    if (m) return m[1].trim();
  }
  // One flattened line (a copied page): up to the next known label.
  const m = t.match(new RegExp(`\\b(?:${label.source})\\s*[:#-]?\\s*(.{1,60}?)(?=\\s+(?:[A-Za-z][A-Za-z /#]{0,24}:|(?:secondary|primary|odometer|vin|lot|status|high bid|final bid|keys|run)\\b)|$)`, "i"));
  return m ? m[1].trim() : null;
}

/** An auction record: venue, lot, the sale's outcome (not sold is read before sold), amounts by type, condition and the sale document. */
export function readAuction(raw: string): AuctionRead {
  const t = tidy(raw);
  const lines = logicalLines(raw);
  const venue = VENUES.find(([re]) => re.test(t))?.[1] ?? null;
  const lot = t.match(/\blot\s*(?:#|no\.?|number)?\s*:?\s*#?\s*(\d{5,9})\b/i)?.[1] ?? null;
  const date = t.match(/\b(?:sale|auction|sold) date\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i)?.[1] ?? null;
  const invoice = /\b(?:invoice|bill of sale|receipt|buyer(?:'s)? (?:fee|number|#))\b/i.test(t);

  // Outcome. Not sold first: "NOT SOLD", "Reserve not met" and "No sale" all contain words a "sold" check would take.
  const NOT_SOLD = /\bnot sold\b|\bno sale\b|\bunsold\b|\bdid not sell\b|\breserve (?:not met|wasn'?t met)\b/gi;
  const PENDING = /\b(?:pending|on) (?:seller )?approval\b|\bapproval pending\b|\bsale pending\b|\bpending sale\b|\bon minimum bid\b/gi;
  const WITHDRAWN = /\bwithdrawn\b|\bcancell?ed\b|\bremoved from (?:the )?(?:sale|auction)\b/gi;
  const UPCOMING = /\bupcoming\b|\brelisted\b|\bfuture sale\b|\bauction (?:starts|begins) in\b|\bnot yet sold\b/gi;
  const rest = t.replace(NOT_SOLD, " ").replace(UPCOMING, " ");
  const SOLD = /\b(?:status|sale status|result)\s*:?\s*sold\b|\bsold\b(?! by\b)(?!\s*(?:as is|as-is)\b)/gi;
  type St = NonNullable<AuctionRead["status"]>;
  const found: { st: St; text: string; date: string | null }[] = [];
  const dateIn = (l: string) => l.match(/\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/)?.[1] ?? null;
  for (const l of lines) {
    const ns = l.match(NOT_SOLD);
    if (ns) found.push({ st: "not-sold", text: ns.filter((x) => !/^(?:not sold|unsold|no sale|did not sell)$/i.test(x)).join(", ") || "not sold", date: dateIn(l) });
    const p = l.match(PENDING);
    if (p) found.push({ st: "pending", text: p[0], date: dateIn(l) });
    const w = l.match(WITHDRAWN);
    if (w) found.push({ st: "withdrawn", text: w[0], date: dateIn(l) });
    const u = l.match(UPCOMING);
    if (u) found.push({ st: "upcoming", text: u[0], date: dateIn(l) });
    const s = l.replace(NOT_SOLD, " ").replace(UPCOMING, " ").match(SOLD);
    if (s) found.push({ st: "sold", text: "sold", date: dateIn(l) });
  }
  if (!found.length && SOLD.test(rest)) found.push({ st: "sold", text: "sold", date: null });
  // Several outcomes: dated ones are a sequence (the latest is the outcome); otherwise they conflict.
  const kinds = [...new Set(found.map((f) => f.st))];
  let status: AuctionRead["status"] = null;
  let statusText: string | null = null;
  if (kinds.length === 1) {
    status = kinds[0];
    statusText = found.find((f) => f.st === status)!.text;
  } else if (kinds.length > 1) {
    const dated = found.filter((f) => f.date);
    const key = (d: string) => { const [m, dd, y] = d.split("/").map(Number); return (y < 100 ? 2000 + y : y) * 10_000 + m * 100 + dd; };
    if (dated.length === found.length && new Set(dated.map((f) => f.date)).size > 1) {
      const latest = [...dated].sort((a, b) => key(a.date!) - key(b.date!)).pop()!;
      status = latest.st;
      statusText = `${latest.text} (${latest.date}; earlier: ${dated.filter((f) => f !== latest).map((f) => `${f.text} ${f.date}`).join(", ")})`;
    } else {
      status = "conflicting";
      statusText = kinds.map((k) => found.find((f) => f.st === k)!.text).join(" / ");
    }
  }

  // Amounts, each with its kind: a bid is what someone offered, not what the car sold for.
  const amounts: AuctionRead["amounts"] = [];
  for (const m of t.matchAll(/\b(high bid|current bid|winning bid|final bid|top bid|bid|buy (?:it )?now(?: price)?|sale price|sold for|sold price|purchase price|selling price|sale amount|vehicle price)\s*:?\s*(\$\s?[\d,]{3,9})/gi)) {
    const label = m[1].toLowerCase();
    const type: AuctionRead["amounts"][number]["type"] = /buy/.test(label) ? "buy now offer"
      : /final|winning/.test(label) ? "final bid"
        : /bid/.test(label) ? "high bid" : "sale price";
    const usd = money(m[2]);
    if (usd > 0 && !amounts.some((a) => a.type === type && a.usd === usd)) amounts.push({ type, usd });
  }

  const damage = [field(lines, t, /primary damage/), field(lines, t, /secondary damage/)]
    .map((d) => d?.replace(/[.;,]+$/, "").trim() ?? null)
    .filter((d): d is string => !!d && d.length >= 3 && !/^(?:n\/a|-+)$/i.test(d));
  const damaged = damage.some((d) => !WEAR.test(d));
  const document = (field(lines, t, /sale document|sale doc|title\/sale doc|doc(?:ument)? type/) ?? field(lines, t, /title(?: type| status)?(?=\s*:)/))?.replace(/[.;]+$/, "") ?? null;
  const brands = document ? DOC_BRAND.filter(([re]) => re.test(document)).map(([, b]) => b) : [];
  const coll = document && /\bcoll(?:ision)?\b/i.test(document) ? "collision" : null;
  const brand = brands.length ? [...brands, ...(coll ? [coll] : [])].join("-") : null;
  return { venue, lot, status, statusText, amounts, damage, damaged, document, brand, date, invoice };
}

const STATUS_WORDS: Record<NonNullable<AuctionRead["status"]>, string> = {
  sold: "sold", "not-sold": "not sold", pending: "pending the seller's approval", withdrawn: "withdrawn from the sale",
  upcoming: "not auctioned yet", conflicting: "the record gives more than one outcome",
};
const $ = (n: number) => `$${n.toLocaleString("en-US")}`;

/** One line per amount, saying what kind of number it is. */
export function amountWords(a: AuctionRead["amounts"][number], status: AuctionRead["status"]): string {
  if (a.type === "sale price") return status === "sold" || status === null ? `sale price ${$(a.usd)} (what it sold for at that auction)` : `${$(a.usd)} labeled a sale price, but the record doesn't say it sold`;
  if (a.type === "buy now offer") return `buy-now price ${$(a.usd)} (an asking price, not a sale)`;
  if (a.type === "final bid") return status === "sold" ? `final bid ${$(a.usd)} (the winning bid at that auction, before fees)` : `final bid ${$(a.usd)} (a bid; the record doesn't show it sold)`;
  return `high bid ${$(a.usd)} (a bid, not a sale price)`;
}

function auctionFindings(a: AuctionRead, out: ProofRead) {
  const add = (f: Finding) => out.findings.push(f);
  const where = `${a.venue ?? "Auction"} record${a.lot ? ` (lot ${a.lot})` : ""}`;
  const extra = a.statusText && a.statusText.toLowerCase() !== STATUS_WORDS[a.status ?? "sold"] && a.statusText.toLowerCase() !== "sold" ? ` (${a.status === "conflicting" ? a.statusText : a.statusText.toLowerCase()})` : "";
  const st = a.status ? `${STATUS_WORDS[a.status]}${extra}` : "outcome not stated";
  add({ key: "auction", label: `${where}: ${st}${a.date ? `, sale date ${a.date}` : ""}`, status: a.brand || a.damaged ? "bad" : "warn" });
  if (a.damage.length) add({ key: "auction-damage", label: `Reported condition: ${a.damage.map((d) => d.toLowerCase()).join(", ")}${a.damaged ? " damage" : ""}`.replace(/damage damage$/, "damage"), status: a.damaged ? "bad" : "info" });
  if (a.document) {
    add(a.brand
      ? { key: "auction-doc", label: `Sale document: "${a.document}" (a ${a.brand} title brand at that sale)`, status: "bad" }
      : { key: "auction-doc", label: `Sale document: "${a.document}" (the title at that sale; today's title still needs checking)`, status: "info" });
  }
  for (const m of a.amounts) add({ key: "auction-amount", label: amountWords(m, a.status).replace(/^./, (c) => c.toUpperCase()), status: "info" });
  if (a.invoice) add({ key: "auction-invoice", label: "An auction invoice or receipt: it shows a buyer paid at that sale, not who sells the car today", status: "info" });
}

/** A document naming several VINs, cut into one piece per VIN (from the car named just before it, if any, to the next piece). */
function piecesByVin(raw: string, vins: string[]): Record<string, string> | null {
  if (vins.length < 2) return null;
  const up = raw.toUpperCase();
  const starts = vins.map((v) => {
    const at = up.indexOf(v);
    const before = raw.slice(Math.max(0, at - 200), at);
    const cars = [...before.matchAll(MAKES_RE)];
    const car = cars[cars.length - 1];
    const from = car ? at - before.length + car.index : at;
    return { v, from: raw.lastIndexOf("\n", from) + 1 };
  }).sort((a, b) => a.from - b.from);
  const head = raw.slice(0, starts[0].from);
  return Object.fromEntries(starts.map((s, i) => [s.v, head + raw.slice(s.from, starts[i + 1]?.from ?? raw.length)]));
}

export function readProof(text: string, hint: ProofKind | null = null, piece = false): ProofRead {
  const t = tidy(text);
  const source = classifyProof(t);
  const out: ProofRead = { source, kind: KIND_OF[source] ?? hint, vins: findVins(t), findings: [], report: {}, odometer: null, openRecalls: null };
  const id = docIdentity(text);
  if (id.masked.length) out.masked = id.masked;
  if (id.cars.length) out.cars = id.cars;

  if (source === "carfax" || source === "autocheck") readHistoryReport(t, text, source, out);
  if (source === "nicb") readNicb(t, out);
  if (source === "nmvtis") {
    const clauses = clausesOf(logicalLines(text));
    const brand = factIn(clauses, /\b(?:junk|salvage|flood|rebuilt)(?: (?:title )?(?:brand|record)s?)?\b/i);
    if (/no (title )?brands? (reported|found)|no brand records/i.test(t) && brand.polarity !== "affirmed") {
      out.report.title = "clean";
      out.findings.push({ key: "title", label: "NMVTIS: no title brands", status: "good" });
    } else if (brand.polarity === "affirmed" || (/\b(junk|salvage|flood|rebuilt)\b.{0,30}\b(brand|record|reported)/i.test(t) && brand.polarity !== "denied")) {
      out.report.title = "branded";
      out.findings.push({ key: "title", label: "NMVTIS: title brand or junk/salvage record", status: "bad" });
    }
  }
  if (source === "auction") {
    const a = readAuction(text);
    out.auction = a;
    auctionFindings(a, out);
    const odo = t.match(/\bodometer\s*:?\s*([\d,]{3,9})\s*(mi(?:les)?|km)?\b(?!\s*\(?(?:exempt|not actual|tmu))/i);
    if (odo && odo[2]?.toLowerCase() !== "km" && num(odo[1]) > 0) out.odometer = { miles: num(odo[1]), date: a.date };
  }

  // Recalls: on recall pages, and the "Open Recall Check" box on history reports.
  const recalls = openRecalls(t);
  if (recalls !== null && (source === "nhtsa" || source === "maker" || source === "carfax" || source === "autocheck" || hint === "nhtsa" || hint === "maker")) {
    out.openRecalls = recalls;
    const who = source === "unknown" ? (hint === "maker" ? "Maker" : "NHTSA") : SOURCE_NAME[source];
    out.findings.push({ key: "recalls", label: recalls === 0 ? `${who}: no open recalls` : `${who}: ${recalls} open recall${recalls > 1 ? "s" : ""}`, status: recalls === 0 ? "good" : "bad" });
  }

  // Several cars in one document: each VIN's piece read on its own, so one car's facts can't land on another.
  const pieces = piece ? null : piecesByVin(text, out.vins);
  if (pieces) out.byVin = Object.fromEntries(Object.entries(pieces).map(([v, part]) => [v, { ...readProof(part, hint, true), vins: [v] }]));
  return out;
}
