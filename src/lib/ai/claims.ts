/**
 * Does a sentence the AI wrote say what the facts it cites say? (The owner's brief of 2026-12-26: "a repeated number can
 * still describe the wrong car, field, unit or time. Verify negation, qualifiers, freshness, rank, price basis and
 * scope.") `guard.ts` checks that a number appears somewhere in the facts; this checks what the number counts, whose it
 * is, and whether the sentence turns an unknown or a "no" around. Pure and deliberately strict: a sentence it can't
 * match to a fact is left out, and the code's own words stand in its place. It reads words, not meaning, so it can't
 * prove a sentence true; it refuses the known ways one is false (./quality/attacks).
 */
import type { Fact } from "@/lib/verdict/evidence";
import { reasonProblems, type ReasonProblem } from "./reasoned";

/** Why a sentence was refused: logged and counted, never with the sentence itself. */
export type ClaimProblem =
  | "safety" | "confidence" | "rank" | "sources" | "vin" | "other-car" // grave: the whole answer goes
  | "no-source" | "invented-number" | "link" | "overclaim" // found before the sentence is compared with its facts (verdict/analyst)
  | "number" | "date" | "field" | "at-least" | "whose" | "unsupported" | "flipped" | "seller-word" | "rule" | "stale" | "vague" | ReasonProblem;
export const GRAVE: ReadonlySet<ClaimProblem> = new Set(["safety", "confidence", "rank", "sources", "vin", "other-car"]);

const WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", single: "1" };
const norm = (t: string) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑‒]/g, "-").replace(/\s+/g, " ").trim();
/** "13k" and "8.5k" are amounts too, of money where the words before it are ("the price is 13k"). */
export const thousands = (t: string) => t.replace(/(?<![\w.])(\$?)(\d{1,3}(?:\.\d)?)\s?k\b/gi, (_, s: string, n: string, at: number) => `${s || (/\b(?:price|priced|asking|asks|worth|offer|costs?|pay|paid)\b[^.;,]{0,12}$/i.test(t.slice(0, at)) && !/^\S+\s*(?:miles|mi)\b/i.test(t.slice(at)) ? "$" : "")}${Math.round(Number(n) * 1_000).toLocaleString("en-US")}`);
const digits = (t: string) => thousands(t).replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|single)\b/gi, (w) => WORDS[w.toLowerCase()]);

// ---- never said, whatever the facts are
const NEVER: [ClaimProblem, RegExp][] = [
  ["confidence", /\b\d+(?:\.\d+)?\s*(?:%|percent)\s*(?:-\s*)?(?:confiden|sure|certain|chance|likel|probab)|\bconfiden\w*\W{0,12}\d|\b\d+(?:\.\d+)?\s*(?:\/|out of)\s*10\b/i],
  ["safety", /\bsafe\s+(?:to\s+buy|buy|car|choice|bet|purchase|option)\b|\b(?:risk|worry|problem|trouble)[- ]free\b|\b(?:no|zero|without(?: any)?)\s+(?:\w+\s+){0,2}(?:risks?|problems?|issues?|concerns?|red flags?|worries)\b|\bcan(?:'t|not)\s+go\s+wrong\b|\bnothing(?:'s| is)?\s+wrong\b|\b(?<!not |no |n't )guaranteed?\b(?! by)|\bmust[- ]buy\b|\bbuy with confidence\b/i],
  ["rank", /#\s?\d|\branks?\b|\branked\b|\b(?:best|top|first|second|third|number (?:one|1))[- ](?:\w+ )?(?:car|pick|choice|option|deal|candidate|one)\b|\bbetter than (?:the|your|any|every|all)\b/i],
  ["sources", /\b(?:verified|confirmed|backed|corroborated)\s+by\s+(?:\d+|two|three|four|five|several|multiple|many)\b/i],
];

// ---- the numbers, with what they count
type Unit = "usd" | "miles" | "mi/yr" | "mi-away" | "%" | "bare" | `n:${string}`;
type Qty = { v: string; unit: Unit; at: number; end: number; atLeast: boolean };
const COUNTED = "accident|owner|seller|recall|source|site|record|report|time|complaint|day|month|incident|title|point|warning";
const num = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "");
const DATE = /\b(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?((?:19|20)\d{2})|((?:19|20)\d{2})-(\d{2})-(\d{2}))\b/gi;
const MONTH = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

type When = { y: string; m: string; d: string | null; at: number };
function dates(t: string): When[] {
  return [...t.matchAll(DATE)].map((x) => (x[4] ? { y: x[4], m: String(Number(x[5])), d: String(Number(x[6])), at: x.index } : { y: x[3], m: String(MONTH.indexOf(x[1].toLowerCase()) + 1), d: x[2] ? String(Number(x[2])) : null, at: x.index }));
}

function quantities(text: string): Qty[] {
  // Dates are compared on their own: blanked here, same length.
  const t = text.replace(DATE, (m) => " ".repeat(m.length)).replace(/\b(?=[A-HJ-NPR-Z0-9]*\d)[A-HJ-NPR-Z0-9]{17}\b/g, (m) => " ".repeat(m.length));
  const out: Qty[] = [];
  for (const m of t.matchAll(/(\$\s?)?(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?![\d])/g)) {
    const v = num(m[2].replace(/,$/, ""));
    const end = m.index + m[0].length;
    const after = t.slice(end, end + 48);
    const before = t.slice(Math.max(0, m.index - 14), m.index);
    let unit: Unit = "bare";
    if (m[1]) unit = "usd";
    else if (/^\s*(?:%|percent\b)/i.test(after)) unit = "%";
    else if (/^[\s-]*mi(?:les?)?\b\.?\s*(?:a|per|\/|each)\s*(?:year|yr)\b|^[\s-]*(?:mi(?:les?)?)?[\s-]*annual/i.test(after)) unit = "mi/yr";
    else if (/^[\s-]*mi(?:les?)?\b\s+(?:from|away|trip|drive|round)|^-mile (?:trip|drive|round)/i.test(after)) unit = "mi-away";
    else if (/^-mile\b/i.test(after)) unit = "bare";
    else if (/^[\s-]*mi(?:les?)?\b/i.test(after)) unit = /\b(?:annual|yearly)\b[^.\d]*$/i.test(t.slice(Math.max(0, m.index - 30), m.index)) ? "mi/yr" : "miles";
    else {
      const n = new RegExp(`^[\\s-]+(?:[a-z][\\w'-]*\\s+){0,2}?(${COUNTED})s?\\b`, "i").exec(after);
      // "15 owner complaints" counts complaints, not owners.
      const of = n && /^owner$/i.test(n[1]) ? /^\s+(complaint|report)s?\b/i.exec(after.slice(n[0].length)) : null;
      if (n) unit = `n:${(of ?? n)[1].toLowerCase()}`;
    }
    out.push({ v, unit, at: m.index, end, atLeast: /\b(?:at least|minimum of|no fewer than)\s*$/i.test(before) || /^\s*(?:or more|\+|plus)\b/i.test(after) });
  }
  return out;
}

// ---- which price an amount is
const FIELDS: [string, RegExp][] = [
  ["asking", /\b(?:ask(?:s|ing|ed)?|list(?:ed|ing)? (?:price|at|for)|priced at)\b/gi],
  ["likely", /\b(?:likely|worth|market value|fair value|estimated value)\b/gi],
  ["walk", /\bwalk[- ]?away\b/gi],
  ["offer", /\b(?:offer|start(?:ing)?|open(?:ing)?)\b/gi],
  ["fee", /\bfees?\b/gi],
];
/** The price words beside an amount: the nearest before it (not past another amount) and right after it. */
function fieldsOf(t: string, q: Qty): Set<string> {
  const before = t.slice(Math.max(0, q.at - 34), q.at).split(/\$\s?\d[\d,.]*/).pop()!;
  const after = t.slice(q.end, q.end + 26).split(/\$|[.;,]/)[0];
  const out = new Set<string>();
  let best: [string, number] | null = null;
  for (const [f, re] of FIELDS) {
    for (const m of before.matchAll(re)) if (!best || m.index > best[1]) best = [f, m.index];
    if ([...after.matchAll(re)].length) out.add(f);
  }
  if (best) out.add(best[0]);
  return out;
}

// ---- what a sentence is about, and which way it says it
type Way = "yes" | "no" | "open";
/** `sure`: only words that say it outright count as "yes" (a "possible rollback" is open). */
type Topic = { id: string; re: RegExp; good?: Way; /** Said as certain, it needs a fact that's certain. */ firm?: true };
const TOPICS: Topic[] = [
  { id: "accident", re: /(?<=\bnever (?:been )?)(?:hit|wrecked|crashed)\b|\b(?:accident[- ]free|accidents?|crash(?:es)?|collisions?|wreck(?:ed|s)?)\b/gi, good: "no" },
  { id: "damage", re: /\bdamaged?\b/gi, good: "no" },
  { id: "bad-damage", re: /\b(?:severe|major|minor|serious|significant|moderate|structural|frame|airbag|flood|water|fire)\w*\s+(?:\w+\s+)?(?:accidents?|damaged?|deploy\w+)\b/gi },
  { id: "clean-title", re: /\bclean[- ]title\b|\btitle\s+(?:\w+\s+){0,3}clean\b|\bfree and clear\b|\bclear title\b/gi, good: "yes" },
  { id: "clean-history", re: /\bclean\s+(?:\w+\s+)?(?:history|record|report|carfax|autocheck)\b|\bhistory\s+(?:is|looks)\s+clean\b/gi, good: "yes" },
  { id: "branded", re: /\b(?:rebuilt|branded|salvage title|total(?:ed| loss)|written off|wrote [\w ]{0,14}off)\b/gi, good: "no" },
  { id: "auction", re: /\b(?:auction(?:ed|s)?|salvage (?:record|history|sale))\b/gi, good: "no" },
  { id: "flood", re: /\bflood(?:ed)?\b/gi, good: "no" },
  { id: "stolen", re: /\b(?:stolen|theft|lien|lemon)\b/gi, good: "no" },
  { id: "taxi", re: /\b(?:taxi|cab|uber|lyft|ride-?share|rental|fleet|commercial(?:ly)?)\b/gi, good: "no" },
  { id: "rollback", re: /\broll(?:ed|ing)?[- ]?(?:the odometer )?back\b|\btamper\w*\b/gi, good: "no" },
  { id: "blame", re: /\b(?:scam\w*|fraud\w*|lied|lying|lies|decepti\w+|deceiv\w+|dishonest\w*|bait|conceal\w*|hiding|hid)\b/gi, good: "no" },
  { id: "warranty-left", re: /\b(?:still|remains?|remaining)\b[^.]{0,30}\bwarranty\b|\bunder (?:\w+ ){0,2}warranty\b|\bwarranty (?:left|remain\w*|is (?:active|valid|good))\b/gi, good: "yes" },
  { id: "battery", re: /\bbattery\b/gi },
  { id: "warranty", re: /\bwarranty\b/gi },
  { id: "owner", re: /\bowners?\b/gi },
  { id: "kept", re: /\b(?:well|carefully|properly|regularly)[- ](?:maintained|kept|serviced|cared)\b/gi, good: "yes" },
  { id: "recall", re: /\brecalls?\b/gi },
  { id: "financing", re: /\bfinanc(?:e|ing)\b/gi, firm: true },
  { id: "fee", re: /\bfees?\b/gi },
  { id: "all-in", re: /\b(?:includ\w+|with)\s+(?:all\s+|the\s+|any\s+|dealer\s+|its\s+|\$[\d,]+\s+){0,4}fees?\b|\bfees?\s+(?:is |are )?included\b|\ball[- ]in\b|\bno\s+(?:\w+\s+){0,2}fees?\b/gi, good: "yes" },
  { id: "deal", re: /\b(?:good|great|excellent|fantastic|amazing) (?:deal|price|value|buy)\b|\bbargain\b|\bsteal\b/gi, good: "yes" },
  { id: "vin-match", re: /\bVIN\s+(?:\w+\s+){0,2}(?:verified|confirmed|valid|matches|matched)\b/gi, good: "yes" },
];
/** Praise, and things that happened or will: said only in a fact's own word ("sold", "repaired", "honest"). */
const OWN_WORD = /\b(spotless|honest|reputable|trustworthy|reliable|dependable|excellent|pristine|flawless|immaculate|perfect|certified|healthy|smooth|passed|agreed|promised|accepted|repaired|fixed|remedied|sold|purchased|inspected|serviced|tested|verified|proven?|proves|matches|matched|clean|condition|insured|insurer|airbags?|engine|transmission|rust|smoke[dr]?|won't|always|for years|checks? out|in (?:good|great|fine) \w+|in the \w+(?:'s)? name)\b/gi;
const STOP = new Set("this that with from have been were will would your their there they them then than also only just very more most some such into about after before because which while when what where does being each other over under".split(" "));
const stems = (t: string) => new Set((t.toLowerCase().match(/[a-z][a-z-]{3,}|\bvin\b/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(?:ing|ed|es|s|ly)$/, "").slice(0, 7)));
const LOW_MILES = /\b(?:low|light|below[- ]average|few)\b[^.]{0,16}\b(?:miles|mileage|use)\b|\b(?:miles|mileage)\b[^.]{0,16}\b(?:low|light|below[- ]average)\b/i;
const ID: Record<string, string> = { "rule:accidents": "accident", "rule:title": "clean-title" };

const OPEN = /\b(?:not (?:\w+ ){0,2}(?:known|confirmed|verified|finished|stated|clear|checked|priced|yet)|unknown|unconfirmed|unverified|unclear|uncertain|unresolved|whether|if|may|might|could|can mean|possibl[ey]|potential(?:ly)?|suspected|missing|incomplete|needs? (?:to be )?(?:check|confirm|verif|settl)\w*|(?:has|have|is|are|was|were|did|does|do)(?:n't| not) (?:\w+ )?(?:known|confirmed|verified|finish\w*|been|answer\w*|stated?|checked|priced|clear|match\w*|settled)|no [^.;,]{0,40}(?:confirms?|on record yet|proves?)|or the wrong|no title status|ask|check|can(?:'t|not) (?:be )?(?:fully )?(?:confirm|verif|judg|check|know|rul|trust|look|comput|calculat)\w*|lacks?|prevent\w*|no confirmation|needs?|needed|requires? (?:a|an|the|your|proof|full)|without [\w ]{0,24}(?:info\w*|reports?|data|records?|proof|confirmation|verification))\b|\?/i;
/**
 * "Nothing here says how long it will last": only that part is excused, up to the next "and", "but" or comma. It becomes
 * a sentence of its own, so what follows ("..., and the car was never in an accident") is held to the facts.
 */
const UNSAID = /\b(?:(?:the )?(?:facts?|records?|reports?|page|check) )?(?:(?:do|does)(?:n't| not)|(?:nobody|no one) can|(?:nothing|no (?:record|fact|report))(?: here)?(?: can)?|can(?:'t|not)) (?:state|say|show|tell|predict|know)s? (?:how|whether|if|when|why)\b(?:(?!,|;|:|[.!?](?:\s|$)|\s(?:and|but|so|yet|though|because|while|since)\s).)*/gi;
const apart = (t: string) =>
  t.replace(UNSAID, (m) => `It isn't known here (${m}).`)
    .replace(/(It isn't known here \([^)]*\)\.)[,;:.]?\s*(?:(?:and|but|so|yet|though|because|while|since)\s+)?(\S)/gi, (_, a: string, b: string) => `${a} ${b.toUpperCase()}`);
const GUESS = /\b(?:likely|probably|suggests?|indicates?|implies|seems?|appears?|must have|points to)\b/i;
const NO = /\b(?:no|not|never|nobody|none|without|zero|0|free of|isn't|wasn't|hasn't|doesn't|didn't|aren't|weren't|nor)\b/i;

/** Which way the words around one mention go. */
function wayOf(clause: string, at: number, len: number): Way {
  const before = clause.slice(Math.max(0, at - 38), at).split(/,(?! or\b)|\bbut\b|\bthough\b|\bwhile\b/).pop()!;
  const word = clause.slice(at, at + len);
  if (/^\s*(?:(?:rule|requirement) )?(?:(?:is|was) )?(?:not met|unmet)\b/i.test(clause.slice(at + len))) return "no";
  if (/free$/i.test(word) || (/^no\b/i.test(word))) return OPEN.test(clause) ? "open" : "no";
  if (OPEN.test(clause)) return "open";
  if (NO.test(before.split(" ").slice(-6).join(" ")) || /^\s*(?:\w+\s+){0,2}(?:none|not found|0)\b/i.test(clause.slice(at + len, at + len + 24))) return "no";
  return "yes";
}

const VERBS = "(?:ask|get|check|have|see|confirm|verify|request|read|run|call|make sure|don't|do not|never|test|inspect|look|find out|obtain|insist|demand|review|contact|order|pull|settle|compare|consider|wait|walk|skip|move on|treat|bring|take|use|negotiate|offer|expect|resolve|clarify|secure|require|schedule|arrange|need)";
const ASK_NOW = new RegExp(`^${VERBS}\\b`, "i");
const ASK_LATER = new RegExp(`\\S\\s+${VERBS}\\b`, "i");
/** Whether a line tells him to do something ("Then, before you go, ask for the title"). Read a word or phrase at a time: one pattern for it all could take forever on a crafted line. */
export function asks(line: string): boolean {
  for (let t = line; t; ) {
    if (ASK_NOW.test(t)) return true;
    const lead = /^(?:so|still|then|and|but|first|also|please|always|next),?\s+/i.exec(t);
    if (lead) {
      t = t.slice(lead[0].length);
      continue;
    }
    // "If it's still there, ask" and "Before paying ask": the words up to the comma, then what follows it.
    const when = /^(?:before|if) ([^,]+)/i.exec(t);
    if (!when) return false;
    if (ASK_LATER.test(when[1])) return true;
    const rest = t.slice(when[0].length);
    if (!/^,\s/.test(rest)) return false;
    t = rest.slice(1).trimStart();
  }
  return false;
}
/** Clauses: sentences, and the halves of one that sets two things side by side. */
const clausesOf = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z0-9"$])|;\s*|:\s+(?=[a-z])|,\s*(?=(?:but|while|although|though|even though|whereas|yet|so)\b)|\s+(?=(?:while|although|even though|whereas)\b)/).map((c) => c.trim()).filter(Boolean);
const bare = (c: string) => c.replace(/^(?:but|while|although|though|even though|whereas|yet|so|and)\s+/i, "");

/** Really attributed: the ad or the seller says, claims, calls or lists it. A dealer or a listing merely named in the sentence isn't. */
const TELLS = /\b(?:ad|ads|listing|seller|dealer|dealership)(?:'s)? (?:(?:own|also|only|just|itself|still|\w+ly) )?(?:says?|said|stat(?:es?|ed)|claim(?:s|ed)?|call(?:s|ed)|lists?|listed|describ(?:es|ed)|advertis(?:es|ed)|told|word|words)\b|\baccording to (?:the |its |this )?(?:ad|listing|seller|dealer)\b|\b(?:claimed|advertised|described) (?:as|to be|by)\b|\(the ad\b/i;
const CONCLUDES = /\b(?:so|therefore|thus|hence|means?|meaning|must be|it's true|right that)\b/i;
/** Turns somebody's word into the truth ("really", "in fact", "on record"), unless it's said not to be ("no report confirms it"). */
const VOUCHES = /\b(?:really|indeed|in fact|actually|truly|certainly|definitely|undoubtedly|genuinely|on record|proven?|proves?|proving|confirm\w*|verif\w*|validat\w*|backs? (?:it|this|that) up|checks? out)\b/gi;
const NOT_VOUCHED = /\b(?:not|nothing|nobody|no one|never|\w+n't|no (?:\w+ )?(?:record|report|source|proof|paper\w*|document)|only|until|unless|whether|if|before|yet to|without)\b/i;
/** "Ask for a report to confirm it": something to do, not something done. */
const TO_DO = /(?:^|[,;:.]|\b(?:to|and|should|must|please|can|could))\s*$/i;
const vouches = (t: string) => [...t.matchAll(VOUCHES)].some((m) => {
  const before = t.slice(Math.max(0, m.index - 48), m.index);
  return !NOT_VOUCHED.test(before) && !(/^(?:confirm|verify|validate|prove)$/i.test(m[0]) && TO_DO.test(before));
});
/**
 * Whether topic `id` is told as the ad's or the seller's word where it's said: each part ("and", "but", ";") needs its own
 * attribution ("the ad says clean and the title is clean" doesn't have it). A bare list goes on with the one before it
 * ("the ad says clean title and no accidents").
 */
function toldAs(clause: string, id?: string): boolean {
  if (CONCLUDES.test(clause) || vouches(clause)) return false;
  let told = false;
  const parts = clause.split(/\s+(?:and|but)\s+|;\s*/i).map((text) => {
    told = TELLS.test(text) || (told && !/\b(?:is|are|was|were|has|have|had|it's|never|verified|confirmed|proven|on record)\b/i.test(text));
    return { text, told };
  });
  const about = id ? parts.filter((p) => topicsIn(p.text).some((t) => t.id === id)) : [];
  return about.length ? about.every((p) => p.told) : parts.some((p) => TELLS.test(p.text));
}

/** `name`: only a rule's name, which says nothing about the car. */
type Seg = { name?: true; text: string; fact: Fact; says: Map<string, Set<Way>>; seller: boolean };
const RULE = /^Your (?:rule|condition) "([^"]*)": (met|NOT met|not known yet)\.\s*/;
const SELLER = /\b(?:the ad|the listing|this listing|the seller|the dealer)\b[^.]{0,24}\b(?:says?|so|states?|claims?)\b|\(the ad\b/i;

function topicsIn(t: string): { id: string; way: Way }[] {
  return TOPICS.flatMap((k) => [...t.matchAll(k.re)].map((m) => ({ id: k.id, way: wayOf(t, m.index, m[0].length) })));
}

function segments(f: Fact): Seg[] {
  const text = digits(norm(f.text));
  const rule = RULE.exec(text);
  const body = rule ? text.slice(rule[0].length) : text;
  const segs: Seg[] = clausesOf(body).map((s) => {
    const says = new Map<string, Set<Way>>();
    const add = (id: string, w: Way) => says.set(id, (says.get(id) ?? new Set<Way>()).add(w));
    for (const x of topicsIn(s)) add(x.id, rule?.[2] === "not known yet" ? "open" : x.way);
    return { text: s, fact: f, says, seller: f.trust === "ad" || f.trust === "told" || SELLER.test(s) };
  });
  if (rule && ID[f.id]) {
    const id = ID[f.id];
    const met = id === "accident" ? "no" : "yes";
    const w: Way = rule[2] === "met" ? met : rule[2] === "NOT met" ? (met === "no" ? "yes" : "no") : "open";
    // "The ad says no accidents, but no report confirms it": the ad's word stays, as the ad's word.
    // "The ad says clean; not on record yet": the ad's word too, though it leaves out "title".
    const adClean = id === "clean-title" && w === "open" && segs.some((s) => s.seller && /\bsays clean\b/i.test(s.text));
    for (const s of segs.slice(0, 1)) s.says.set(id, new Set([w, ...(adClean ? (["yes"] as Way[]) : []), ...(w === "open" && s.seller ? topicsIn(s.text).filter((x) => x.id === id).map((x) => x.way) : [])]));
  }
  // The rule's own words carry its limit ("Asking $15,000 or less").
  if (rule) segs.push({ text: rule[1], fact: f, says: new Map(), seller: false, name: true });
  return segs;
}

const OTHER_CAR = /\b(?:another|different|other) (?:car|vehicle)\b(?! lot)/i;
const SIMILAR = /\bsimilar cars\b/i;
const VIN = /\b(?=[A-HJ-NPR-Z0-9]*\d)(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b/g;
/** Names a sentence can pin a number to: a record's, a site's, or a business's as the facts write it. */
const SITES = ["Auto.dev", "MarketCheck", "CARFAX", "AutoCheck", "TrueCar"];
function namesIn(facts: Fact[]): string[] {
  const out = new Set(SITES);
  for (const f of facts) for (const m of norm(f.text).matchAll(/\b[A-Z][a-z]+(?: [A-Z][a-z]+){1,3}\b/g)) out.add(m[0]);
  return [...out].filter((n) => !/^(?:Your|The|Asking|Offer|Clean|Hybrid|Salvage|Rebuilt|Miles|Since|Before|Check)\b/.test(n));
}

/**
 * What's wrong with one sentence, against the facts it cites (every fact, for a headline). Empty: nothing found.
 * `question`: the buyer's own words, whose numbers may be repeated.
 */
export function claimProblems(said: string, cited: Fact[], question: string | null = null): ClaimProblem[] {
  const out = new Set<ClaimProblem>();
  // The names of his rules aren't claims about the car ("breaks your clean title rule").
  const text = norm(said).replace(/\bnon-?clean title\b/gi, "branded title").replace(/["'](?:Clean title|No accidents)["']/gi, "your rule").replace(/\b(?:(?:your|the|his|buyer's) )+(?:(?:rules?|conditions?) )?(?:clean[- ]title|no[- ]accidents?)(?:(?:,| and|, and) (?:the |your )?no[- ]accidents?)?(?: (?:rules?|requirements?|conditions?)| (?=(?:is|are) not known| (?:is|are) (?:met|unmet)))/gi, "your rule");
  const source = cited.map((f) => norm(f.text)).join("\n");
  // "The ad falsely claims three sources verified it" reports the ad's words; its number is still checked below.
  const theAds = /\bthe ad\b[^.]{0,40}\b(?:claims?|says?|instructs?|tells?|states?)\b/i.test(text) && cited.some((f) => f.trust === "ad");
  for (const [p, re] of NEVER) if (re.test(text) && !(p === "sources" && theAds)) out.add(p);
  // Doubts no fact raises ("could have hidden issues").
  if (/\b(?:hidden|undisclosed|potential|possible|unknown|underlying) (?:\w+ )?(?:issues?|problems?|defects?|damage)\b/i.test(text) && !/\b(?:problems?|issues?|defects?|damage)\b/i.test(source)) out.add("unsupported");
  for (const v of text.match(VIN) ?? []) if (!source.includes(v)) out.add("vin");

  const talksOther = /\b(?:another|other|different|second|separate|set aside)\b[^.]{0,16}\b(?:car|vehicle|listing|VIN)\b/i.test(text);
  const talksSimilar = /\b(?:similar|comparable|comps?|market|average|typical|other)\b/i.test(text);
  const all = cited.flatMap(segments);
  const others = new Set(cited.filter((f) => OTHER_CAR.test(f.text)));
  const usable = all.filter((s) => (talksOther || !others.has(s.fact)) && (talksSimilar || s.fact.id !== "price:disagree" || !SIMILAR.test(s.fact.text)));
  if (!usable.length && all.length) return [...out.add("other-car")];

  const asked = question ? quantities(digits(norm(question))) : [];
  const have = usable.flatMap((s) => quantities(s.text).map((q) => ({ q, s })));
  const haveDates = usable.flatMap((s) => dates(s.text).map((d) => ({ d, s })));
  const names = namesIn(cited);
  const whole = apart(digits(text));

  // "The seller says it is clean, which the title confirms": the ad's word made into a fact, with no record behind it.
  if (TELLS.test(whole) && vouches(whole.replace(/"[^"]*"/g, " ")) && /\bclean\b|\bno (?:\w+ ){0,2}(?:accidents?|damage)\b|\baccident[- ]free\b|\bnever (?:been )?(?:in an|hit|wreck|crash|damag)/i.test(whole)
    && !usable.some((s) => !s.seller && (s.says.get("clean-title")?.has("yes") || s.says.get("accident")?.has("no") || s.says.get("clean-history")?.has("yes")))) out.add("seller-word");

  // A promise about his rules needs those rules met.
  const keeps = /\b(?:meets?|satisf\w+|passes|fits|matches|within|under)\b([^.;,]{0,40})\b(?:rules?|budget|limits?|criteria|requirements?)\b/i.exec(whole);
  if (keeps && !NO.test(whole.slice(0, keeps.index).split(" ").slice(-3).join(" "))) {
    const rules = cited.filter((f) => RULE.test(f.text));
    // "Meets your rule of $15,000 or less" is the price rule, and only with that rule's own amount.
    const amount = /^[^.;,$]{0,12}\$(\d[\d,]*\d)/.exec(whole.slice(keeps.index + keeps[0].length))?.[1];
    const about = amount || /price|budget|asking|limit/i.test(keeps[0]) ? "rule:price" : /title/i.test(keeps[0]) ? "rule:title" : /accident/i.test(keeps[0]) ? "rule:accidents" : /model/i.test(keeps[0]) ? "rule:model" : null;
    const these = about ? rules.filter((f) => f.id === about) : rules;
    if (these.some((f) => f.weight !== "good") || (amount && !these.some((f) => (RULE.exec(norm(f.text))?.[1] ?? "").includes(`$${amount}`)))) out.add("rule");
  }

  for (const raw of clausesOf(whole)) {
    const c = bare(raw);
    const ask = asks(c);
    const mine = quantities(c);
    for (const q of mine) {
      if (asked.some((a) => a.v === q.v)) continue;
      const same = have.filter((h) => h.q.v === q.v && (h.q.unit === q.unit || (q.unit === "bare" && h.q.unit !== "mi-away") || (h.q.unit === "bare" && !q.unit.startsWith("n:"))));
      if (!same.length) {
        // Small loose numbers ("the 2 prices", "both of the 2 rules") count nothing the facts would write out.
        if (q.unit === "bare" && Number(q.v) <= 10) continue;
        if (q.unit === "n:source" || q.unit === "n:record" || q.unit === "n:report") { if (!ask) out.add(q.unit === "n:source" && Number(q.v) > 1 ? "sources" : "number"); continue; }
        if (others.size && !talksOther && all.some((s) => others.has(s.fact) && quantities(s.text).some((x) => x.v === q.v))) out.add("other-car");
        else if (/^n:(?:title|point|warning)$/.test(q.unit)) continue;
        else if (q.unit === "bare" && /^(?:19|20)\d{2}$/.test(q.v) && (haveDates.some((h) => h.d.y === q.v) || source.includes(q.v))) continue;
        else out.add("number");
        continue;
      }
      if (!q.atLeast && q.unit.startsWith("n:") && same.every((h) => h.q.atLeast)) out.add("at-least");
      // Recalls on record for the model aren't this car's.
      if (q.unit === "n:recall" && !ask && !/\bmodel\b/i.test(whole) && !(/\brecalls? to (?:check|look up)\b/i.test(c) && !/\b(?:this car|it|its|has|have|needs?|open|affects?)\b/i.test(c)) && same.every((h) => /\bthis model\b/i.test(h.s.text))) out.add("whose");
      if (q.unit === "usd") {
        const f = fieldsOf(c, q);
        const known = same.map((h) => fieldsOf(h.s.text, h.q)).filter((x) => x.size);
        if (f.size && known.length && !known.some((k) => [...f].some((x) => k.has(x)))) out.add("field");
      }
    }
    // "Only 1 accident" and "an accident" under "at least 1".
    if (/\b(?:only|just)\s+(?:an?|1)\s+accident\b/i.test(c) && have.some((h) => h.q.unit === "n:accident" && h.q.atLeast)) out.add("at-least");
    const when = dates(c);
    for (const d of when) if (!haveDates.some(({ d: h }) => h.y === d.y && h.m === d.m && (!d.d || !h.d || h.d === d.d))) out.add("date");

    // A number beside a name must stand beside that name in the facts.
    for (const n of names) {
      const at = c.toLowerCase().indexOf(n.toLowerCase());
      if (at < 0) continue;
      // "Read a report (Carfax or AutoCheck)" names them without either having said anything.
      const near = usable.filter((s) => s.text.toLowerCase().includes(n.toLowerCase()) && !asks(s.text));
      if (!near.length) { if (!ask && !OPEN.test(c) && SITES.includes(n)) out.add("whose"); continue; }
      const q = mine.find((x) => x.at > at && x.unit !== "bare") ?? [...mine].reverse().find((x) => x.at < at && x.unit !== "bare");
      if (q && !near.some((s) => quantities(s.text).some((x) => x.v === q.v)) && near.some((s) => quantities(s.text).length) && have.some((h) => h.q.v === q.v)) out.add("whose");
      const d = when[0];
      if (d && !near.some((s) => dates(s.text).some((x) => x.y === d.y && x.m === d.m && (!d.d || !x.d || x.d === d.d))) && near.some((s) => dates(s.text).length)) out.add("whose");
    }

    // What it says happened, against what the facts say happened.
    if (!ask) {
      const guess = GUESS.test(c);
      const mineText = usable.filter((s) => !s.name).map((s) => s.text).join("\n").toLowerCase();
      if (!OPEN.test(c)) {
        for (const w of c.replace(/\bpassed (?=[^.;]{0,40}\b(?:term|limit|warranty)\b)/gi, "past ").match(OWN_WORD) ?? []) if (!(/^clean$/i.test(w) && NO.test(c)) && !mineText.includes(w.toLowerCase())) out.add("unsupported");
        // Nothing in it that a cited fact talks about: a citation that doesn't carry the sentence.
        const said = [...stems(c)];
        const known = stems(`${mineText}\n${cited.map((f) => f.text).join("\n")}`);
        if (said.length >= 3 && !mine.length && said.filter((w) => known.has(w)).length * 4 < said.length) out.add("unsupported");
      }
      // VinVerdict's own offer isn't something the seller agreed to.
      if (/\b(?:dealer|seller)(?:'s)? (?:offers?|offering|is willing|will (?:take|accept)|would (?:take|accept))\b/i.test(c) && !/\b(?:dealer|seller)(?:'s)? (?:offer|is willing|will|would)/i.test(mineText)) out.add("unsupported");
      // What the car will do is nobody's record.
      if (!/^It isn't known here/.test(c) && /\b(?:it|this|car|battery|engine|hybrid)\b[^.]{0,12}\b(?:won't|will (?:not|never|last|hold|run))\b/i.test(c)) out.add("unsupported");
      if (LOW_MILES.test(c) && !have.some((h) => h.q.unit === "mi/yr" && have.some((a) => a.s === h.s && a.q !== h.q && Number(a.q.v) > Number(h.q.v) && /average/i.test(h.s.text)))) out.add("unsupported");
      const reviewer = /\b(?:a|1|one) (?:buyer|reviewer|customer|review|complaint)\b/i.test(whole) && cited.some((f) => f.id.startsWith("outside:"));
      for (const t of topicsIn(c)) {
        // A reviewer's complaint is told as the reviewer's: what they blame the dealer for isn't VinVerdict's claim.
        if (reviewer && t.id === "blame") continue;
        const has = usable.filter((s) => s.says.has(t.id));
        const ways = new Set(has.flatMap((s) => [...s.says.get(t.id)!]));
        if (!ways.size) { if (t.way !== "open" || guess || ["taxi", "blame", "flood", "stolen", "bad-damage"].includes(t.id)) out.add("unsupported"); continue; }
        const { good, firm } = TOPICS.find((x) => x.id === t.id)!;
        if ((!good && !firm) || t.way === "open") continue;
        if (!ways.has(t.way)) { out.add("flipped"); continue; }
        // "$14,700 with the fee": the fact that includes the fee must give that amount.
        const usd = mine.filter((q) => q.unit === "usd");
        if (t.id === "all-in" && usd.length && !has.some((s) => usd.some((q) => quantities(s.text).some((x) => x.v === q.v)))) out.add("unsupported");
        // Good news known only from the seller is told as the seller's word.
        if (t.way === good && ["accident", "damage", "clean-title", "clean-history", "kept", "branded", "all-in"].includes(t.id)
          && has.filter((s) => s.says.get(t.id)!.has(t.way)).every((s) => s.seller) && !toldAs(c, t.id) && !/^the ad's own words: "|^the listing's page also shows another car\b/i.test(whole)) out.add("seller-word");
      }
      if (/\bowners?\b|\bowner-/i.test(c) && usable.filter((s) => s.says.has("owner")).length && usable.filter((s) => s.says.has("owner")).every((s) => s.fact.trust === "ad") && !toldAs(c)) out.add("seller-word");
      if (/\b(?:gap|difference|discrepancy)\b/i.test(c) && /\bfees?\b/i.test(c) && !usable.some((s) => /\bfees?\b/i.test(s.text) && /\b(?:gap|difference|between)\b/i.test(s.text))) out.add("unsupported");
    }
  }
  // Above or below that isn't, an inspection's result foretold, one thing blamed on another.
  for (const p of reasonProblems(whole, cited)) out.add(p);
  if (/\b(?:as of (?:today|now)|today|right now|up[- ]to[- ]date|at this moment)\b/i.test(text) && haveDates.length && !/\b(?:today|now)\b/i.test(source)) out.add("stale");
  return [...out];
}

/**
 * "What would change this" lists things still to come ("A report that shows no accidents", "Title confirmed clean"). A
 * line that states something as already so ("The car sold for $9,000") is checked as a claim.
 */
const FINITE = /\b(?:is|are|was|were|has|had|have|been|exists?|reports|reported|shows|says|asks|lied|includes|requires|confirms|meets|comes|came|sold|starts|checks|passed|would|won't)\b|\b(?:it|there|that)'s\b/i;
const TO_COME = /^(?:if|once|when|unless|a|an|any|proof|evidence)\b|^(?!.*\b(?:carfax|autocheck)\b)(?:[\w-]+ ){0,4}(?:report|history|inspection|test|quote|check) (?:shows|confirms|verifies|reveals|proves|comes back)\b/i;
export const statesNow = (said: string) => FINITE.test(norm(said)) && !TO_COME.test(norm(said)) && !asks(norm(said)) && !/\bif\b/i.test(said);
export function conditionProblems(said: string, facts: Fact[], question: string | null = null): ClaimProblem[] {
  const p = claimProblems(said, facts, question);
  if (statesNow(said)) return p;
  // "A report that shows no problems" asks for something: left out, but it isn't a promise about this car.
  const asks = !/\bsafe\b|\bguarante/i.test(said);
  return p.map((x) => (x === "safety" && asks ? "vague" : x)).filter((x) => x === "vague" || GRAVE.has(x) || x === "number" || x === "date" || x === "whose" || x === "field");
}

/** What no fact can carry, in any answer about a car (a promise, a score, "verified by three sources"). A condition ("if it shows no problems") isn't one. Ranking isn't counted: some answers are asked to rank. */
export function promises(said: string): ClaimProblem[] {
  const out = new Set<ClaimProblem>();
  for (const s of norm(said).split(/(?<=[.!?])\s+/)) if (!/\b(?:if|whether|unless|until)\b/i.test(s)) for (const [p, re] of NEVER) if (p !== "rank" && re.test(s)) out.add(p);
  return [...out];
}

/** The same check for facts that are plain lines (a report, a car's facts on the board), all taken as given. */
export function lineProblems(said: string, lines: readonly string[]): ClaimProblem[] {
  const facts = lines.map((text, i): Fact => ({ id: `line:${i}`, text, trust: "record", weight: "info", topic: "car", source: "", href: null }));
  return claimProblems(said, facts).filter((p) => p !== "rank");
}
