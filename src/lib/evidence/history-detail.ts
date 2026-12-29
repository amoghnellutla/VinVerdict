/**
 * What a whole history report says beyond its summary, for the buyer policy (lib/profile/gates): previous owners kept
 * apart from total owners, the uses it names, auction events, loans, each dated service row with the operations it names,
 * and a hybrid battery test. Read next to `readHistoryFacts`, never in place of it. Pure.
 *
 * The same rule as there: a phrase means that thing only. "Vehicle serviced" names no operation. "Offered at auction"
 * isn't a sale. "4 owners" doesn't say whether today's seller is one of them. A denial ("no rental use reported") is no use.
 */
import type { ExcludedUse } from "@/lib/profile/policy";

export type ServiceItem = "oil" | "tire-rotation" | "engine-air-filter" | "cabin-air-filter" | "brake-fluid" | "coolant" | "transmission-fluid" | "spark-plugs" | "drive-belt" | "brake-inspection";
export type ServiceEntry = { date: string; miles: number | null; items: ServiceItem[] };
export type BatteryTest = {
  result: "excellent" | "good" | "fair" | "poor" | "failed" | null;
  date: string | null;
  underLoad: boolean;
  /** "No hybrid fault codes": the scan that goes with the test. */
  faultsClear: boolean;
  /** Who did it, as a role: a dealer or a certified technician. False when the text doesn't say. */
  qualified: boolean;
};
export type HistoryDetail = {
  /** Dated rows read: more than a few is a whole report, which can show that something isn't in it. */
  rows?: number;
  previousOwners?: number;
  totalOwners?: number;
  uses?: ExcludedUse[];
  /** "Personal lease": leased to a person, not to a company. */
  personalLease?: true;
  auctions?: { date: string | null; sold: boolean }[];
  /** The newest thing said about a loan. */
  lien?: { state: "reported" | "released" | "none"; date: string | null };
  /** "No accidents or damage reported": damage too, not only accidents. */
  damageNone?: true;
  /** Dated damage or accident rows, each day once. */
  damageDates?: string[];
  service?: ServiceEntry[];
  /** The record's own words that service was missed, declined, or that its records are incomplete. */
  serviceGap?: string;
  openRecalls?: number;
  battery?: BatteryTest;
  /** Whose name the owner saw on the title: the seller's or another's, never the name itself. Only their own note says it (./paste `titleNote`), no report or ad does. */
  titleHolder?: "seller" | "other";
};

const day = (mo: string, d: string, y: string): string | null => {
  const [m, dd, yy] = [Number(mo), Number(d), Number(y)];
  const at = new Date(Date.UTC(yy, m - 1, dd));
  return yy >= 1980 && yy <= 2100 && at.getUTCMonth() === m - 1 && at.getUTCDate() === dd ? at.toISOString().slice(0, 10) : null;
};
const WORD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const N = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)";
const num = (s: string) => WORD[s.toLowerCase()] ?? Number(s);

/** What an ad denies before it goes on to something else: "no accidents, former rental". */
const OTHER_TOPIC = /\b(?:accidents?|damage|issues?|problems?|leaks?|rust|lights?|codes?|dents?|scratch\w*|smok\w*|pets?|claims?|repairs?|stories|surprises|haggle|fees?)\b/i;
/** Whether the words just before a phrase deny it. A denial ends at a comma, a dash or "but" once it has denied something else; "no rental, fleet or taxi use" goes on. */
function denied(before: string): boolean {
  const tail = before.split(/\b(?:no|not|never|without|none|isn't|wasn't|zero)\b/i);
  if (tail.length < 2) return false;
  const [first, ...rest] = tail.at(-1)!.split(/,|\s[-–—]\s|\bbut\b/i);
  return !(rest.length && OTHER_TOPIC.test(first));
}
/** Whether what follows a phrase is its answer, "no": "Rental use: none", or a table's next line, "Not reported". "No accidents reported" on the next line is another fact. */
function answeredNo(after: string, what: string): boolean {
  const a = /^\s*(?:(?:use|vehicle|records?|history)\b)?\s*[:\-–]?\s*(?:no|none|not reported|n\/a|0)\b([^.;|\n]*)/i.exec(after);
  if (!a) return false;
  const rest = a[1].trim().toLowerCase();
  return !rest || /^[,)]/.test(rest) || /^(?:(?:issues?|problems?|records?|reported|found|known|to carfax|to autocheck)\b\s*)+$/.test(rest) || rest.startsWith(what.toLowerCase().split(/\W/)[0]);
}

/** Said, and not denied: no "no", "not", "never" or "without" about it just before it in its sentence, no "none", "no" or "not reported" as its answer. */
function said(t: string, what: RegExp): RegExpExecArray | null {
  for (const m of t.matchAll(new RegExp(what.source, "gi"))) {
    const before = t.slice(Math.max(0, m.index - 40), m.index).split(/[.;|\n]/).at(-1)!;
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 80);
    if (denied(before) || answeredNo(after, m[0])) continue;
    return m as RegExpExecArray;
  }
  return null;
}

type Row = { date: string; miles: number | null; text: string };
/** The report's dated rows: the date starts a line, its source and comments follow until the next one. */
function rowsOf(raw: string): Row[] {
  const out: Row[] = [];
  let open: Row | null = null;
  for (const line of raw.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim())) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b(?!\s*(?:,|at)\s*\d{1,2}:)\s*(?:(\d{1,3}(?:,\d{3})+|\d{1,6})(?=\s|$))?\s*(.*)$/.exec(line);
    const date = m && day(m[1], m[2], m[3]);
    if (m && date) out.push((open = { date, miles: m[4] ? Number(m[4].replace(/,/g, "")) : null, text: m[5] }));
    // What comes after the rows (the glossary, the report's explanations) isn't about this car.
    else if (/^(?:glossary|accident indicator|additional history|ownership history|title history)\b/i.test(line)) open = null;
    else if (open && line) open.text += `\n${line}`;
  }
  return out;
}

const ITEMS: [ServiceItem, RegExp][] = [
  ["oil", /\boil(?: and(?:\/or)? filter)?(?: was| were)? changed\b|\bengine oil (?:and filter )?(?:changed|replaced)\b/i],
  ["tire-rotation", /\btires?(?:\(s\))? rotated\b|\brotated tires?\b/i],
  ["cabin-air-filter", /\bcabin (?:air )?filter (?:replaced|changed)\b/i],
  ["engine-air-filter", /(?<!\bcabin )\b(?:engine )?air filter (?:replaced|changed)\b/i],
  ["brake-fluid", /\bbrake fluid (?:flushed|changed|replaced|flushed\/changed)\b/i],
  ["coolant", /\b(?:antifreeze|coolant|antifreeze\/coolant)(?: (?:was )?)?(?:flushed|changed|replaced|flushed\/changed)\b/i],
  ["transmission-fluid", /\btransmission (?:fluid|fluid\/filter)(?: and filter)? (?:changed|flushed|replaced|flushed\/changed)\b/i],
  ["spark-plugs", /\bspark plugs?(?:\(s\))? replaced\b/i],
  ["drive-belt", /\b(?:drive|serpentine) belts?(?:\(s\))? replaced\b/i],
  ["brake-inspection", /\bbrakes? (?:checked|inspected)\b/i],
];
export const itemsIn = (text: string): ServiceItem[] => ITEMS.filter(([, re]) => re.test(text)).map(([id]) => id);

const USES: [ExcludedUse, RegExp][] = [
  ["rental", /\brental (?:use|vehicle|fleet|company|car(?! insurance| rates?| available| service))\b|\btypes? of owners?:? rental\b|\bused as a rental\b|\bformer rental\b/],
  ["corporate_fleet", /\bcorporate (?:fleet|use|vehicle|lease)\b|\bfleet (?:use|vehicle)\b|\btypes? of owners?:? corporate\b|\bcompany (?:car|vehicle)\b/],
  ["government", /\bgovernment (?:use|vehicle|fleet|owned|surplus)\b|\btypes? of owners?:? government\b|\bmunicipal (?:use|vehicle)\b|\bpolice (?:use|vehicle|car)\b/],
  ["rideshare", /\bride-?\s?shar(?:e|ing)\b|\b(?:used|driven|registered) (?:for|with|on|as an?) (?:uber|lyft)\b|\b(?:uber|lyft) (?:vehicle|car|driver|use)\b/],
];
/** The uses the policy leaves out, as a text states them. A dealer selling a car says nothing about how it was used. */
export const usesIn = (text: string): ExcludedUse[] => USES.filter(([, re]) => said(text.replace(/[ \t]+/g, " "), re)).map(([id]) => id);

/** Words that say service was skipped or its records aren't whole. Null when nothing says so: that's "not known", never "complete". */
export function serviceGapIn(text: string): string | null {
  const m = /\b(?:service|maintenance|repair)s? (?:was |were )?(?:recommended (?:and|but) )?declined\b|\bdeclined (?:the )?(?:recommended )?(?:service|maintenance)\b|\b(?:maintenance|service) (?:is |was )?(?:overdue|skipped|missed|neglected)\b|\bincomplete (?:service|maintenance) (?:history|records?)\b|\b(?:service|maintenance) (?:history|records?) (?:is |are )?incomplete\b|\b(?:no|don't have(?: any)?|do not have(?: any)?|without) (?:service|maintenance) (?:history|records?|receipts)\b/i.exec(text);
  return m ? m[0].toLowerCase() : null;
}

function batteryIn(t: string): BatteryTest | null {
  const m = said(t, /\b(?:hybrid|hv|high[- ]voltage|traction) battery(?: pack| health| system)?(?: load)? (?:test|check|diagnostic|health|report)\b/);
  if (!m) return null;
  const near = t.slice(Math.max(0, m.index - 200), m.index + 500);
  const r = /\b(?:result|status|condition|rating|overall|health)s?\s*[:\-–]?\s*(excellent|good|fair|poor|fail(?:ed|ing)?|pass(?:ed)?)\b/i.exec(near)?.[1].toLowerCase() ?? null;
  const d = /\b(?:tested|test date|date|performed|completed)(?: on)?\s*[:\-–]?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\b/i.exec(near);
  return {
    // "Pass" is a shop's yes or no, not a condition: it isn't read as excellent.
    result: r === "excellent" || r === "good" || r === "fair" || r === "poor" ? r : r?.startsWith("fail") ? "failed" : null,
    date: d ? day(d[1], d[2], d[3]) : null,
    underLoad: !!said(near, /\bunder load\b|\bload[- ]test(?:ed)?\b/),
    faultsClear: /\bno (?:stored |active |pending |hybrid |related )*(?:fault|trouble|diagnostic trouble|error) codes?\b|\bno dtcs?\b/i.test(near),
    qualified: /\b(?:certified|master|hybrid|ase) technician\b|\btechnician\s*:\s*\w|\b(?:toyota|honda|lexus|hyundai|kia|ford) (?:dealer|service (?:center|department))\b/i.test(near),
  };
}

/** The most rows a part of a report counts for: under what makes a whole one (lib/profile/gates WHOLE_REPORT). */
export const PART_ROWS = 4;

/** A whole report's details. Null when it states none of them. */
export function readHistoryDetail(raw: string): HistoryDetail | null {
  const t = raw.replace(/[®©™]/g, "").replace(/[ \t]+/g, " ");
  const flat = t.replace(/\s+/g, " ");
  const rows = rowsOf(t);
  const out: HistoryDetail = {};
  // Rows that never mention a title or a registration are a part of a report (its service page, say), however many there
  // are: something missing from them says nothing about the car.
  if (rows.length) out.rows = rows.some((r) => /\b(?:title|registration|registered|re-?titled)\b/i.test(r.text)) ? rows.length : Math.min(rows.length, PART_ROWS);
  const prev = new RegExp(`\\b${N}[- ](?:previous|prior) owners?\\b|\\b(?:previous|prior) owners?:\\s*${N}\\b`, "i").exec(flat);
  if (prev) out.previousOwners = num(prev[1] ?? prev[2]);
  const total = new RegExp(`\\b${N} total owners?\\b|\\btotal (?:number of )?owners?:\\s*${N}\\b`, "i").exec(flat);
  if (total) out.totalOwners = num(total[1] ?? total[2]);
  const uses = usesIn(t);
  if (uses.length) out.uses = uses;
  if (said(t, /\bpersonal lease\b/)) out.personalLease = true;

  const SOLD = /\bsold (?:at|through|via) (?:an? |the )?(?:auto(?:mobile)? |dealer |wholesale |public )?auction\b|\bauction sale (?:reported|completed)\b/;
  const SHOWN = /\b(?:reported|listed|offered|consigned|announced|seen) (?:at|to|for|through) (?:an? |the )?(?:sale at (?:an? )?)?(?:auto(?:mobile)? |dealer |wholesale )?auction\b|\bauto auction\b/;
  const auctions = [...rows.map((r) => ({ date: r.date as string | null, text: r.text })), ...(rows.length ? [] : [{ date: null, text: t }])].flatMap((r) => (said(r.text, SOLD) ? [{ date: r.date, sold: true }] : said(r.text, SHOWN) ? [{ date: r.date, sold: false }] : []));
  if (auctions.length) out.auctions = auctions.slice(0, 10);

  const LIEN = /\b(?:loan|lien)(?:(?: or |\/)(?:loan|lien))?s?\b/;
  const liens = rows.flatMap((r): NonNullable<HistoryDetail["lien"]>[] => (said(r.text, new RegExp(`${LIEN.source} (?:released|satisfied|paid off)`)) ? [{ state: "released" as const, date: r.date }] : said(r.text, new RegExp(`${LIEN.source} reported`)) ? [{ state: "reported" as const, date: r.date }] : []));
  // The newest row speaks; a release and a new loan the same day leave the loan.
  const lien = liens.sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : a.state === "reported" ? -1 : 1))[0];
  if (lien) out.lien = lien;
  else if (/\bno (?:open |active )?(?:loan|lien)s?(?:(?: or |\/)(?:loan|lien)s?)?(?: records?)?(?: (?:were |was )?(?:reported|found|on record))?\b/i.test(flat)) out.lien = { state: "none", date: null };

  if (/\bno (?:reported )?(?:accidents?(?: or |\/)damage|damage)(?: reported)?\b/i.test(flat)) out.damageNone = true;
  const hurt = [...new Set(rows.filter((r) => said(r.text, /\b(?:accident|damage) reported\b|\b(?:cosmetic|minor|moderate|severe|hail|flood|fire|collision|vandalism) damage\b/)).map((r) => r.date))];
  if (hurt.length) out.damageDates = hurt.slice(0, 20);

  const service = rows.flatMap((r): ServiceEntry[] => {
    const items = itemsIn(r.text);
    return items.length || /\bvehicle serviced\b|\bservice performed\b|\bmaintenance (?:inspection )?(?:completed|performed)\b/i.test(r.text) ? [{ date: r.date, miles: r.miles, items }] : [];
  });
  if (service.length) out.service = service.slice(-80);
  const gap = serviceGapIn(flat);
  if (gap) out.serviceGap = gap;

  const open = /\bat least (\d{1,2}) (?:open |manufacturer |safety |unrepaired )*recalls?\b|\b(\d{1,2}) (?:open|unrepaired|incomplete) (?:manufacturer |safety )?recalls?\b/i.exec(flat);
  if (open) out.openRecalls = Number(open[1] ?? open[2]);
  else if (/\bno (?:open|unrepaired|incomplete) (?:manufacturer |safety )?recalls?\b/i.test(flat)) out.openRecalls = 0;
  const battery = batteryIn(flat);
  if (battery) out.battery = battery;
  return Object.keys(out).length ? out : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const whole = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const isDay = (v: unknown): v is string => typeof v === "string" && DATE.test(v);
const USE_IDS: ExcludedUse[] = ["rental", "corporate_fleet", "rideshare", "government"];
const ITEM_IDS = ITEMS.map(([id]) => id);

/** Keeps only well-formed details (stored JSON is read back through this). */
export function cleanHistoryDetail(raw: unknown): HistoryDetail | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown, n: number) => (Array.isArray(v) ? (v.slice(0, n) as Record<string, unknown>[]).filter((x) => x && typeof x === "object") : []);
  const out: HistoryDetail = {};
  if (whole(r.rows, 1, 2_000)) out.rows = r.rows;
  if (whole(r.previousOwners, 0, 30)) out.previousOwners = r.previousOwners;
  if (whole(r.totalOwners, 0, 30)) out.totalOwners = r.totalOwners;
  const uses = Array.isArray(r.uses) ? USE_IDS.filter((u) => (r.uses as unknown[]).includes(u)) : [];
  if (uses.length) out.uses = uses;
  if (r.personalLease === true) out.personalLease = true;
  const auctions = list(r.auctions, 10).map((a) => ({ date: isDay(a.date) ? a.date : null, sold: a.sold === true }));
  if (auctions.length) out.auctions = auctions;
  const l = r.lien as Record<string, unknown> | null | undefined;
  if (l && (l.state === "reported" || l.state === "released" || l.state === "none")) out.lien = { state: l.state, date: isDay(l.date) ? l.date : null };
  if (r.damageNone === true) out.damageNone = true;
  const hurt = Array.isArray(r.damageDates) ? r.damageDates.filter(isDay).slice(0, 20) : [];
  if (hurt.length) out.damageDates = hurt;
  const service = list(r.service, 80).flatMap((e): ServiceEntry[] => (isDay(e.date) ? [{ date: e.date, miles: whole(e.miles, 0, 1_000_000) ? e.miles : null, items: Array.isArray(e.items) ? ITEM_IDS.filter((i) => (e.items as unknown[]).includes(i)) : [] }] : []));
  if (service.length) out.service = service;
  if (typeof r.serviceGap === "string" && r.serviceGap) out.serviceGap = r.serviceGap.replace(/[^\w' -]/g, "").slice(0, 80);
  if (whole(r.openRecalls, 0, 50)) out.openRecalls = r.openRecalls;
  const b = r.battery as Record<string, unknown> | null | undefined;
  if (b && typeof b === "object") {
    const RESULTS = ["excellent", "good", "fair", "poor", "failed"] as const;
    out.battery = { result: RESULTS.find((x) => x === b.result) ?? null, date: isDay(b.date) ? b.date : null, underLoad: b.underLoad === true, faultsClear: b.faultsClear === true, qualified: b.qualified === true };
  }
  if (r.titleHolder === "seller" || r.titleHolder === "other") out.titleHolder = r.titleHolder;
  return Object.keys(out).length ? out : null;
}
