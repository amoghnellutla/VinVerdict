/**
 * Which part of the Auto search board an offer belongs to ("Have a look", 2026-12-30). Worked out from the one shared
 * decision (./eligibility `decide`), never instead of it: "best" here is that decision's "best", unchanged, and nothing
 * placed here can make a car a pick. It answers what the board couldn't: which cars are real, deeply checked, with a
 * clean title on record and an ordinary price, and what keeps each of them out of Best so far.
 *
 * First match wins:
 *  - best           the decision says so
 *  - excluded       a known hard failure, or its listing was taken down
 *  - investigating  a fact every browsable car needs is missing, stale or in dispute, or its deep check hasn't run
 *  - waiting        all of that is in, and it asks more than three quarters of the cars like it
 *  - look           all of that is in, a dated record of this VIN says no accidents were reported, its deep check is
 *                   complete but for the paid price check, and its price is fair or better (2027-01-01: an unconfirmed history used to be enough)
 * What may stay open in "look" is said on its row: no receipts, no battery test. Pure.
 *
 * Some of the "investigating" cars are shown in two small groups of their own (`Place.group`). That never moves a car or
 * counts it twice: its section is still "investigating".
 *  - pending      a qualifying record says no accidents were reported, and something that isn't bad news is missing
 *  - unconfirmed  nothing is known against it, its price isn't known to be a dear one, and no such record has been found
 */
import { mi, usd } from "@/lib/format";
import { variantsFor } from "@/lib/profile/catalog";
import { adFault } from "@/lib/profile/gates";
import { adWords } from "./ad-words";
import { deepState, type DeepState } from "./deep-complete";
import type { DeepShown } from "./deep-result";
import { ageOf, confirmedWords, POLICY, type Decision } from "./eligibility";
import { NOT_PRICE_FLAG } from "./real-price";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";

export type Section = "best" | "look" | "waiting" | "investigating" | "excluded";
/** Why it isn't further up, as a code: counts and tests go by it, people read the text. */
export type PlaceCode =
  | "best" | "hard-fail" | "taken-down" | "use" | "owners" | "auction" | "service" | "damage"
  | "review" | "not-confirmed" | "vin" | "link" | "miles" | "listing" | "records-unread" | "spec" | "conflict" | "not-a-price" | "price-open" | "fees" | "title" | "lien" | "research"
  | "overpriced" | "accidents-open" | "price-unknown" | "policy-open" | "deep-open" | "price-check" | "better-car" | "wear";
export type Need = { code: PlaceCode; text: string; /** What VinVerdict does about it by itself, or null when only he or the seller can. */ next: string; /** Two records disagree about which car this is, or about the same fact. */ apart?: true };
export type Group = "pending" | "unconfirmed";
export type Place = {
  section: Section;
  /** Every reason, the one that decides first. */
  needs: Need[];
  /** Its title is on record (dated, for this VIN), whatever its price: the "Documented clean title" filter. */
  titled: boolean;
  /** The seller says "clean title" and nothing backs it: a filter for the held cars, never a reason to show one. */
  titleSaid: boolean;
  /** The small group it's shown in while it's investigated, or null. */
  group: Group | null;
  /** Kept out of both groups until two records stop disagreeing: an identity, a price or a history that can't be one car's. */
  apart: boolean;
};

/** `others`: every found offer of the same VIN (./eligibility `twinsByVin`). What a record says about a car holds for every offer of it; a price or a status never does. */
type Car = { r: Reviewed; decision: Decision; deep?: DeepShown; others?: Reviewed[] };

const NEXT_RUN = "The next searches look for it";
const DEEP_RUN = "Its deep check runs by itself";
/** What a car's use may not have been, in any search: his standing rule. "Non-personal" says too little to call it one of them. */
const RULED_OUT_USE = new Set(["rental", "fleet", "commercial", "taxi"]);
const USE_SAID: Record<string, string> = { corporate_fleet: "company fleet", rideshare: "rideshare", government: "government", rental: "rental" };
/**
 * What a deep check may leave open on a car worth a look: its price, its miles a year, how often it was for sale, what
 * people say of the dealer, one of his softer rules. Every other question (a lien, whose name is on the title, a fault, a
 * deposit) is about this car or this sale, and holds it (review of 2026-12-30: a list of the serious ones missed those).
 */
const ROUTINE = /^(?:your (?:rule|condition) "|Asking \$|Not priced|Pricing paused|Very high miles|\d[\d,]* miles (?:a|per) year|About [\d,]+ miles a year|For sale \d+ separate|Listed by this seller for|\d+ complaints about|Accident history unknown|More than one owner)/i;
/** Owners before today's: his most. */
const PRIOR_OWNERS = 3;
/** The parts of a deep check nothing here can stand in for. The rest (photos, the AI's review, the paid price check) is said as open when it didn't run. */
const RESEARCH = ["pageRead", "pageAgrees", "vinDecoded", "milesAgree"] as const;
const RESEARCH_TEXT: Record<(typeof RESEARCH)[number], string> = {
  pageRead: "Its own page couldn't be read yet", pageAgrees: "Its page and the search disagree on this car or its price", vinDecoded: "NHTSA hasn't matched its VIN yet", milesAgree: "Two listings of this VIN give different miles",
};

/** What a deep check that advises against the car was about, when it was only the money. */
const moneyOnly = (d: DeepShown | undefined) => (d && d.decision !== "skip" && d.report?.call === "not-as-listed" ? d.report.because ?? null : null);

/** Its deep check, read as this section needs it: done and current, or what's missing. */
function researched(d: DeepShown | undefined, state: DeepState, backAt?: string | null): Need | null {
  const need = (text: string): Need => ({ code: "research", text, next: DEEP_RUN });
  if (!d || state.state === "none") return need("Not deep-checked yet");
  if (state.state === "outdated") return need(`Its deep check is out of date: ${state.why}`);
  if (backAt && Date.parse(d.at) < Date.parse(backAt)) return need("It was taken down and is listed again: its deep check is from before");
  const lost = RESEARCH.find((k) => d.done?.[k] !== true);
  return lost ? { ...need(RESEARCH_TEXT[lost]), ...(lost === "pageAgrees" || lost === "milesAgree" ? { apart: true as const } : {}) } : null;
}

/** Known facts no car on the board may have, whichever searches found it. The decision already leaves out most of them. */
function known({ r, decision: d, others = [] }: Car): Need | null {
  const out = (code: PlaceCode, text: string): Need => ({ code, text, next: "Nothing to do" });
  const offers = [r, ...(r.merged ?? []), ...others];
  // What a listing's own history section says, and the reports he attached: both are about this VIN.
  const said = [...offers.flatMap((x) => [x.car.history, ...(x.track?.reports ?? []).map((a) => a.facts)]), ...(r.past ?? [])].filter((h) => !!h);
  const label = d.use.labels.find((u) => RULED_OUT_USE.has(u)) ?? said.flatMap((h) => h.detail?.uses ?? []).map((u) => USE_SAID[u]).find(Boolean);
  if (label) return out("use", `A record says ${label} use`);
  // The ad's own words count on every board, as his nationwide rules do.
  const ads = offers.map((x) => adWords(x.car.adText));
  const damage = ads.map((a) => a.damage).find(Boolean);
  if (damage) return out("damage", `Its ad says "${damage}"`);
  const owned = ads.map((a) => a.owners).find(Boolean);
  if (owned) return out("owners", `Its ad says "${owned}"`);
  const used = ads.map((a) => a.use).find(Boolean);
  if (used) return out("use", `Its ad says "${used}"`);
  // Of a total one may be today's owner: 4 in all can be 3 before the seller, 5 can't.
  const many = said.find((h) => (h.detail?.previousOwners ?? 0) > PRIOR_OWNERS || (h.detail?.previousOwners == null && (h.detail?.totalOwners ?? h.owners ?? 0) > PRIOR_OWNERS + 1));
  if (many) return out("owners", `${many.detail?.previousOwners != null ? `${many.detail.previousOwners} earlier owners` : `${many.detail?.totalOwners ?? many.owners} owners in all`} on record`);
  if (said.some((h) => h.detail?.auctions?.some((a) => a.sold))) return out("auction", "A record says it was sold at auction before");
  const gap = said.map((h) => h.detail?.serviceGap).find(Boolean);
  if (gap) return out("service", `A record says its service is incomplete: ${gap}`);
  return null;
}

const HOUR = 3_600_000;
/**
 * Whether the offer was there in the last day, and its price read in it. A search, its deep check (the page was this
 * car's, at this price) or its re-opened page can each show both; that page can also show only that it's there. The
 * limit is Best so far's own, which counts a search alone. `moved`: its page showed another price since.
 */
export function lastSeen(x: { r: Reviewed; decision: Decision; deep?: DeepShown }, now: Date): { there: boolean; at: string; price: string; current: boolean; moved: number | null } {
  const { r, decision: d, deep } = x;
  const page = deep?.done?.pageAgrees === true && deep.price === r.price ? deep.at : null;
  const ask = r.pageAsk?.price === r.price ? r.pageAsk.at : null;
  const times = [d.confirmedAt, page, ask].filter((t): t is string => ageOf(t, now) != null).sort((a, b) => Date.parse(b) - Date.parse(a));
  const price = times[0] ?? d.confirmedAt;
  const within = (t: string | null | undefined) => { const a = ageOf(t, now); return a != null && a < POLICY.offerHours * HOUR; };
  const at = r.stillAt && ageOf(r.stillAt, now) != null && Date.parse(r.stillAt) > Date.parse(price) ? r.stillAt : price;
  return { at, there: within(price) || within(r.stillAt), price, current: within(price), moved: r.pageAsk && r.pageAsk.price !== r.price && Date.parse(r.pageAsk.at) >= Date.parse(price) ? r.pageAsk.price : null };
}

/** Pages that list many cars, by their last part: a link there isn't this car's. */
const MANY = /^(?:search|results|inventory|used|new|certified|pre-?owned|search(?:used|new|results?)\.\w+|used-?cars?|used-?inventory|used-?vehicles?|new-?inventory|vehicles|cars|cars-for-sale|all-?inventory|index\.(?:html?|php|aspx?))$/i;
/** An http(s) address that names one listing: not a site's front page, and not its search page unless the address carries an id. */
export function exactListing(url: string): boolean {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
    const last = u.pathname.split("/").filter(Boolean).at(-1);
    return (!!last && !MANY.test(last)) || /[?&](?:(?:vehicle|listing|car|inventory|auto|unit|item|v|l)[_-]?)?(?:id|stock(?:number|no)?)=[^&]*\d{4,}/i.test(u.search) || /vin=[a-z0-9]{17}/i.test(u.search);
  } catch {
    return false;
  }
}

const SPEC = new Set(["identity", "year", "body", "transmission", "mpg"]);

/** What a car needs before he can be asked to look at it, in order. Empty: it's all in. */
function missing({ r, decision: d, deep }: Car, now: Date): Need[] {
  const out: Need[] = [];
  const add = (code: PlaceCode, text: string, next = NEXT_RUN) => out.push({ code, text, next });
  const disagree = (code: PlaceCode, text: string, next: string) => out.push({ code, text, next, apart: true });
  const check = (id: string) => d.checks.find((c) => c.id === id);
  const bad = (id: string) => check(id)?.status !== "ok";
  const seen = lastSeen({ r, decision: d, deep }, now);
  if (seen.moved) add("not-confirmed", `Its page showed ${usd(seen.moved)} ${confirmedWords(r.pageAsk!.at)}, not this price`, "Its page is read again for the price");
  else if (!seen.there) add("not-confirmed", `Not confirmed since ${confirmedWords(seen.price)}: that doesn't mean it sold`, "Its page is opened again to see");
  else if (!seen.current) add("not-confirmed", `Still listed, but its price was last read ${confirmedWords(seen.price)}`, "Its page is read again for the price");
  if (!r.flags.some((f) => f.text === VIN_MATCH_TEXT) || bad("vin")) add("vin", check("vin")?.text ?? "VIN not matched yet");
  if (!exactListing(r.url)) add("link", "No link to this car's own page", "The next searches look for its page");
  if (bad("miles")) add("miles", "Miles not stated");
  if (!r.listing) add("listing", "The free check of its listing couldn't run");
  for (const g of d.gates ?? []) {
    if (SPEC.has(g.id) && g.state === "pending") add("spec", g.text, g.next ?? NEXT_RUN);
    if (g.state === "conflict") disagree("conflict", g.text, g.next ?? "Ask the seller which record is right");
  }
  // A summary on its page that names another VIN is another car's (a recommended one's, often): it proves nothing here.
  const own = (r.vin ?? r.car.vin ?? "").toUpperCase();
  if (own && [r, ...(r.merged ?? [])].some((x) => x.car.history?.vin && x.car.history.vin.toUpperCase() !== own)) disagree("conflict", "A history summary on its page is for another VIN", "Its page is read again");
  if (r.notPrice) add("not-a-price", r.flags.find((f) => f.text.startsWith(NOT_PRICE_FLAG))?.text.replace(/ Ask for the full cash price$/, "") ?? "Its price isn't stated", "Ask for the full cash price");
  else if (d.price.doubt || d.price.twoSellers) disagree("price-open", d.price.doubt ?? d.price.note ?? "Two sellers list it", "Ask why the same VIN is listed twice");
  else if (d.price.unsettled) add("price-open", d.price.note ?? "Its price isn't settled", "Ask for the cash price, itemized");
  if (bad("fees")) add("fees", "The dealer's fee isn't stated", "Its page is read again for it");
  // Under his nationwide policy its own title rule decides (a loan, who holds the title, how old the report may be).
  const paper = d.gates?.find((g) => g.id === "title");
  if (!hasTitle(d)) add("title", paper?.text ?? d.title.text, "The next deep check looks for a record");
  const fault = [r, ...(r.merged ?? [])].map((x) => adFault(x.car.adText)).find(Boolean);
  if (fault) add("review", `The ad says "${fault}"`, "Get a written diagnosis and repair estimate first");
  const lien = r.flags.find((f) => /^Lien on the title/.test(f.text));
  const owes = [r, ...(r.merged ?? [])].some((x) => adWords(x.car.adText).lien);
  if (lien || owes) add("lien", lien?.text ?? "Its ad says there's a lien or a loan on it", "Ask for the lien release");
  for (const t of deep?.photoSigns?.hold ?? []) add("review", t, "Look at the photo, then ask the seller");
  if (r.unread) add("records-unread", "Some of your saved listings couldn't be read, so bad news could be missing", "The next look reads them again");
  const state = deepState(deep, r.price, now, r.car.miles, null);
  const serious = state.state === "open" ? state.open.find((t) => !ROUTINE.test(t)) : null;
  if (serious) add("review", serious, "Open its deep check: this has to be settled first");
  const res = researched(deep, state, r.backAt);
  if (res) out.push(res);
  return out;
}

/** Open questions that keep a car out of "look": no qualifying accident record, no price to compare with, a deep check that isn't finished. */
const PROOF = new Set<PlaceCode>(["accidents-open", "price-unknown", "deep-open"]);
/** `deep-open` covers two things: a part that never ran (holds it) and a question it raised (said on the row). */
const unfinished = (n: Need) => PROOF.has(n.code) && (n.code !== "deep-open" || n.next !== SETTLE);
const SETTLE = "Settle it with the seller";

/** What's still open about a car that has everything above: the most important first. Never a reason to hide it, always said. */
function open({ r, decision: d, deep }: Car, now: Date): Need[] {
  const out: Need[] = [];
  if (d.accident.state !== "none") out.push({ code: "accidents-open", text: d.accident.state === "stale" ? d.accident.text : "Accident history unconfirmed", next: "Every search looks for a dated report" });
  else if (!d.accident.providers.length) out.push({ code: "accidents-open", text: "Only your own check says no accidents", next: "Attach the report it came from" });
  // What a photo may show is a guess, so it comes after what no record says.
  for (const t of deep?.photoSigns?.look ?? []) out.push({ code: "wear", text: t, next: "Look at it before you agree on a price" });
  if (moneyOnly(deep) === "better-car") out.push({ code: "better-car", text: "Its deep check found a stronger car", next: "Compare them in its report" });
  // Under his nationwide policy the value gate compares what it costs at home; else the price model does.
  const value = d.gates?.find((g) => g.id === "value");
  if (value ? value.state === "pending" : r.tier == null || r.typical == null) out.push({ code: "price-unknown", text: "Price uncertain: too few similar cars", next: "It's compared again as similar cars are found" });
  const damage = d.gates?.find((g) => g.id === "accidents" && g.state === "pending");
  if (damage && d.accident.state === "none") out.push({ code: "accidents-open", text: damage.text, next: damage.next ?? NEXT_RUN });
  for (const g of d.gates ?? []) if ((g.state === "pending" || (g.state === "fail" && g.id === "value")) && !SPEC.has(g.id) && !["offer", "title", "accidents"].includes(g.id)) out.push({ code: "policy-open", text: g.text, next: g.next ?? NEXT_RUN });
  const s = deepState(deep, r.price, now, r.car.miles, null);
  // "Asking $13,295" alone only repeats the price: what's open about it is that its price check hasn't run, said below.
  if (s.state === "open") out.push(...s.open.filter((t) => !/^Asking \$[\d,]+(?: \+ \$[\d,]+ dealer fee)?$/.test(t)).map((text): Need => ({ code: "deep-open", text, next: SETTLE })));
  if (s.state === "partial") out.push(...s.missing.filter((m) => m !== "its price check").map((m): Need => ({ code: "deep-open", text: `Its deep check still needs ${m}`, next: DEEP_RUN })));
  // Last: it waits until everything else is known (./deep-plan), which is the order of things and not a gap in this car. It
  // doesn't hold one either: its price is already judged against the cars his searches read, and this is a second opinion on it.
  if (deep?.done?.priced === false) out.push({ code: "price-check", text: "Its full price check hasn't run", next: cleanRecord(d) ? "A later search runs it" : "That runs once its accident history is known" });
  return out;
}

/**
 * It asks too much, on comparable terms. The older searches: over three quarters of the cars like it. Under his policy:
 * what it costs at home against what those cost; "no saving" alone is a fair price, so it's over their top quarter.
 */
export function asksTooMuch(r: Reviewed, d: Decision): boolean {
  const value = d.gates?.find((g) => g.id === "value");
  const money = r.buyer?.money;
  if (value?.state === "pass") return false;
  if (value?.state === "fail" && money?.comps.q3 != null) return money.delivered.low > money.comps.q3;
  return r.tier === "overpay" && !d.price.held;
}

/**
 * EPA's combined figure for the versions it can still be: his policy's own reading of it, else by its name, year and,
 * once NHTSA matched its VIN, whether it's the hybrid. Versions more than 5 MPG apart say nothing, so none is given.
 */
export function mpgOf(r: Reviewed): { low: number; high: number } | null {
  const had = rated.get(r);
  if (had !== undefined) return had;
  const m = readMpg(r);
  rated.set(r, m);
  return m;
}
/** Its rating is looked up in a long list, and one page asks several times for the same car. */
const rated = new WeakMap<Reviewed, { low: number; high: number } | null>();
function readMpg(r: Reviewed): { low: number; high: number } | null {
  const own = r.buyer?.spec.mpg;
  const all = own ? null : variantsFor({ year: r.car.year, make: r.car.make ?? null, model: r.car.model, trim: r.car.trim }).variants.filter((v) => v.hybrid !== "electric");
  const sure = r.flags.some((f) => f.text === VIN_MATCH_TEXT) && r.car.hybrid != null;
  const xs = (all ?? []).filter((v) => !sure || (v.hybrid === "hybrid") === r.car.hybrid).map((v) => v.mpg);
  const m = own ?? (xs.length ? { low: Math.min(...xs), high: Math.max(...xs) } : null);
  return m && m.high - m.low <= 5 ? { low: m.low, high: m.high } : null;
}

/** Under this many miles a year it was driven little; the average is about 13,500 (FHWA, lib/sources). */
const LIGHT_USE = 10_000;
const FRUGAL = 38;
/** Close enough to see in a day without a hotel. */
const NEAR = 150;
/** What's concretely good about it, best first, each from a number on file. Said on its row; having none never hides a car. */
export function strengthsOf(r: Reviewed, more: { away?: number | null } = {}): string[] {
  const mpg = mpgOf(r)?.low ?? null;
  const share = r.typical ? (r.below ?? 0) / r.typical : 0;
  const owners = [r, ...(r.merged ?? [])].map((x) => x.car.history).find((h) => h?.channel === "history-section" && h.owners === 1);
  return [
    r.tier !== "overpay" && share >= 0.03 ? `About ${usd(Math.round(r.below! / 50) * 50)} under a typical price for its year and miles` : null,
    r.perYear != null && r.perYear <= LIGHT_USE ? `Driven little: about ${mi(Math.round(r.perYear / 100) * 100)} a year` : null,
    owners ? `One owner on record (${owners.provider})` : null,
    mpg != null && mpg >= FRUGAL ? `${mpg} MPG or better (EPA combined)` : null,
    more.away != null && more.away <= NEAR ? "Close enough to see in a day" : null,
    r.car.feesIncluded === true ? "The price includes the dealer's fees" : null,
    r.tier === "fair" ? "Fairly priced for its year and miles" : null,
  ].filter((t): t is string => !!t);
}

/** A dated record of this VIN says its title is clean. A seller's word never counts. */
export function hasTitle(d: Decision): boolean {
  const paper = d.gates?.find((g) => g.id === "title");
  return paper ? paper.state === "pass" : d.title.state === "record" || d.title.state === "summary";
}
/** Its title is on record and nothing known rules it out: worth asking NHTSA about its VIN, whatever its price. */
export const titledLead = (d: Decision) => hasTitle(d) && (d.behind ?? d).outcome !== "excluded" && d.code !== "gone";

/** At this many miles a car has its own part of every list, under the others: a place to put it, not a forecast of its life. */
export const HIGH_MILES = 200_000;
/** A lower-mileage car: checked ahead of its turn (./deep-plan) and the only kind in "Check these first" (./look). */
export const LEAD_MILES = 130_000;
/** A dated record of this VIN, by a named company, says no accidents were reported. Nothing else counts as one. */
export const cleanRecord = (d: Decision) => d.accident.state === "none" && d.accident.providers.length > 0;
/** Needs that are a doubt about the car or the sale, not a piece that's missing. */
const HOLDS = new Set<PlaceCode>(["review", "lien", "conflict", "records-unread", "vin"]);

/** Which small group an investigated car is shown in (`Place.group`). `d`: the decision behind "not confirmed lately". */
function groupOf(r: Reviewed, d: Decision, needs: Need[], titled: boolean): Group | null {
  // A price far under the others is a reason to check the title first. With no accidents on record that's the one thing missing; with nothing on record it's a warning.
  const risky = d.code === "title-risk" || r.titleRisk;
  // A reported or disputed accident is never listed as one to look at, whatever else is missing (the owner, 2027-01-02).
  if (d.accident.state === "reported" || d.accident.state === "conflict") return null;
  if (needs.some((n) => n.apart || (HOLDS.has(n.code) && !(d.code === "title-risk" && n.text === d.reason)))) return null;
  if (cleanRecord(d)) return "pending";
  if (risky || r.maybeSold || (r.stop && !r.notPrice) || !r.car.miles || needs.some((n) => n.code === "link")) return null;
  // Not judged dear: a fair price or better, or too few cars like it to say. The second is said on its row and listed apart.
  return titled || r.tier !== "overpay" ? "unconfirmed" : null;
}

export function placeOf(x: Car, now: Date): Place {
  const { r, deep } = x;
  // "Not confirmed lately" is decided before everything else about a car, so what's behind it is read here: its page may
  // show it's still for sale, and a doubt about its odometer or its title must not be lost on the way.
  const behind = x.decision.behind;
  const d: Decision = behind ? { ...x.decision, ...behind } : x.decision;
  const titled = hasTitle(d);
  const place = (section: Section, needs: Need[]): Place => ({
    section, needs, titled, titleSaid: d.title.state === "seller",
    group: section === "investigating" ? groupOf(r, d, needs, titled) : null,
    apart: section === "investigating" && (d.accident.state === "conflict" || needs.some((n) => n.apart)),
  });
  // Only the decision itself makes a pick. With nothing else behind it, what's left is that one reason: its price, or that no search has seen it lately.
  if (x.decision.outcome === "best") return place("best", []);
  const out = (code: PlaceCode, text = d.reason): Place => place("excluded", [{ code, text, next: "Nothing to do" }, ...missing(x, now)]);
  if (d.code === "gone") return out("taken-down");
  if (d.outcome === "excluded") return out("hard-fail");
  // Reported damage is known, not something to look into, whatever his rules say about the search.
  if (d.accident.state === "reported") return out("hard-fail", d.accident.text);
  const bad = known(x);
  if (bad) return place("excluded", [bad, ...missing(x, now)]);
  const money = moneyOnly(deep);
  const needs = missing(x, now);
  if (d.outcome === "review" && d.code !== "deep-against") return place("investigating", [{ code: "review", text: d.reason, next: d.action }, ...needs]);
  // The rule that a deep check against the car holds it stands, unless it was only about the money.
  if (d.deep.state === "against" && !money) return place("investigating", [{ code: "review", text: "The deep check advises against it", next: "Open its deep check" }, ...needs]);
  if (needs.length) return place("investigating", [...needs, ...open(x, now).filter((n) => unfinished(n) && n.code !== "deep-open")]);
  const rest = open(x, now);
  if (x.decision.code === "not-confirmed") rest.push({ code: "not-confirmed", text: "The searches haven't shown it for a day; its own page still does", next: NEXT_RUN });
  const dear = asksTooMuch(r, d);
  const value = dear ? d.gates?.find((g) => g.id === "value" && g.state === "fail")?.text : undefined;
  if (dear || money === "price") return place("waiting", [{ code: "overpriced", text: value ?? (dear ? "Asks more than three quarters of the cars like it" : "Asks more than its deep check found it's worth"), next: "Its price is checked every search" }, ...rest.filter((n) => n.text !== value)]);
  // What holds it is said first; a strength or a low price never stands in for any of it.
  if (rest.some(unfinished)) return place("investigating", [...rest.filter(unfinished), ...rest.filter((n) => !unfinished(n))]);
  return place("look", rest);
}

/**
 * Would be worth a look, or worth waiting for (asking too much), if only its deep check had run: those get a place of
 * their own in line (./deep-plan), and their pages are read again (./listed-plan).
 * A car with its title on record is nearer to Best so far than any bargain without one, and there are few.
 */
export function awaitsLook(r: Reviewed, d: Decision, now: Date, deep?: DeepShown, others?: Reviewed[]): boolean {
  const p = placeOf({ r, decision: d, deep, others }, now);
  // Reading its page is part of the check: its fee, which of its two prices holds and whether it's still there may be what it finds out.
  return p.section === "investigating" && p.titled && p.needs.some((n) => n.code === "research") && p.needs.every((n) => n.code === "research" || n.code === "fees" || n.code === "not-confirmed" || PROOF.has(n.code) || (n.code === "price-open" && !d.price.doubt && !d.price.twoSellers));
}
