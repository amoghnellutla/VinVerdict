/**
 * Still listed? (Amogh, 2026-12-17: Best so far showed cars that had been taken down or sold; "don't do mistake here").
 * The PC collector re-opens the current Best so far cars' own pages, a few each run (lib/searches/listed-plan), and
 * sends what each page showed; `classifyListingPage` reads it. A car leaves Best so far ONLY on positive evidence that
 * its listing is gone:
 * - an HTTP 404 or 410;
 * - the site's own removed or sold words on the listing's own page: Facebook's "This listing isn't available anymore"
 *   or a "Sold" badge beside the listing's title; Craigslist's "This posting has been deleted by its author", "...has
 *   expired", "...has been flagged for removal"; on CarGurus, Autotrader, Cars.com, TrueCar and dealers' sites only the
 *   exact sentences ("This vehicle is no longer available", "This vehicle has been sold", "This listing has expired", CarGurus' "Looks like that one got away") in
 *   the page's title, its heading or the top of its main block, never words further down (a "similar vehicles" strip
 *   showing another car as SOLD, a review saying "sold me a car");
 * - a dealer's page that sent the browser to its inventory search, which doesn't show the car's VIN.
 * A failed read is never evidence: a bot check, a timeout, a network error, a log-in wall, an empty page, or a page that
 * doesn't show the car (a menu) is "couldn't check", and the car stays with when it was last confirmed listed.
 *
 * The answers are kept in a ledger (one entry per listing, by `listedKey`), carried by the collector in every run
 * report; `carGone` reads it for a car with all its listings. Pure.
 */

export type ListedState = "listed" | "gone" | "unknown";

/** What the collector's browser saw on a listing's page (or why it saw nothing: `error`). */
export type PageEvidence = {
  url: string;
  /** The page's HTTP status (null: not known). */
  status?: number | null;
  /** Where the browser ended up (after redirects). */
  final?: string | null;
  title?: string;
  /** The page's first heading (the listing's title on Facebook, Craigslist and the big sites). */
  h1?: string;
  /** The text of the page's main block (`main`, `[role=main]`, else the body), first 5,000 characters. */
  main?: string;
  /** The whole page's text length. */
  n?: number;
  /** The read failed: a timeout, a network error, a bot check, a log-in wall. */
  error?: string;
  /** The car the page should show (from the stored listing). */
  expect?: { year?: number | null; model?: string | null; vin?: string | null };
};

export type PageCheck = { state: ListedState; signal?: string; why?: string };

/**
 * One listing's standing: `at` the last check (any outcome), `listedAt` the last time its page showed the car,
 * `goneAt` when it was first seen gone (kept while it stays gone) with `signal` (what showed it), `why` the last
 * check's reason it couldn't be read, `misses` how many checks in a row couldn't read it.
 */
export type ListedEntry = { key: string; url: string; state: ListedState; at: string; listedAt?: string; goneAt?: string; signal?: string; why?: string; misses?: number; /** The price its page showed when it was last seen listed (./page-ask). */ price?: number; /** When it was listed again after it had been taken down: checks made before that are about the earlier offer. */ backAt?: string };
export type Ledger = Map<string, ListedEntry>;

/** A car's listing that was taken down: which, since when, and what showed it. */
export type GoneMark = { url: string; at: string; signal: string };

/**
 * One key per listing, the same as lib/searches/run-view `listingKey` (kept here so review.ts can use it without an
 * import cycle; a test checks they agree).
 */
export function listedKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    const fb = host === "facebook.com" || host.endsWith(".facebook.com") ? u.pathname.match(/\/marketplace\/item\/(\d+)/) : null;
    return fb ? `facebook:${fb[1]}` : `${host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url;
  }
}

const SITES: [RegExp, string, string][] = [
  [/(^|\.)facebook\.com$/, "facebook", "Facebook"],
  [/(^|\.)craigslist\.org$/, "craigslist", "Craigslist"],
  [/(^|\.)cargurus\.com$/, "cargurus", "CarGurus"],
  [/(^|\.)autotrader\.com$/, "autotrader", "Autotrader"],
  [/(^|\.)cars\.com$/, "cars.com", "Cars.com"],
  [/(^|\.)truecar\.com$/, "truecar", "TrueCar"],
  [/(^|\.)carvana\.com$/, "carvana", "Carvana"],
  [/(^|\.)carmax\.com$/, "carmax", "CarMax"],
  [/(^|\.)offerup\.com$/, "offerup", "OfferUp"],
  [/(^|\.)privateauto\.com$/, "privateauto", "PrivateAuto"],
  [/(^|\.)autotempest\.com$/, "autotempest", "AutoTempest"],
  [/(^|\.)autolist\.com$/, "autolist", "Autolist"],
];

/** The site a listing is on: its id (the collector's name for it, for its bot-check memory) and its name in words. */
export function siteOf(url: string): { id: string; name: string } {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return { id: "web", name: "the site" };
  }
  const s = SITES.find(([re]) => re.test(host));
  return s ? { id: s[1], name: s[2] } : { id: host, name: host };
}

// The same bot-check words as the collector's BOT_WALL_TEXT (tools/auto_collect.py), on a short page only (a real
// listing can say "unavailable" somewhere).
const BOT_WALL = /access denied|access to this page has been denied|press & hold|press and hold|just a moment|performing security verification|verify you are (?:a )?human|are you a robot|verification required|while we verify your request|page (?:is )?unavailable|site is currently unavailable/i;
const LOGIN_WALL = /you must log in|log in to continue|sign in to continue|log into facebook to/i;

const FB_GONE = /\bthis listing (?:isn['’]t|is not|is no longer) available(?: anymore)?\b/i;
const CL_GONE: [RegExp, string][] = [
  [/\bthis posting has been deleted by its author\b/i, "deleted by its author"],
  [/\bthis posting has expired\b/i, "posting expired"],
  [/\bthis posting has been flagged for removal\b/i, "flagged for removal"],
];
// Whole sentences about this listing, searched only in the title, the heading and the top of the main block.
const EXACT_GONE: [RegExp, string][] = [
  [/\b(?:this|the) (?:listing|vehicle|car|ad)(?: you(?:['’]re| are) looking for| you requested)? is no longer available\b/i, "no longer available"],
  [/\b(?:this|the) (?:vehicle|car) has (?:already )?been sold\b/i, "this vehicle has been sold"],
  [/\bwe['’]re sorry\W{1,4}this vehicle was sold\b/i, "this vehicle was sold"],
  [/\b(?:this|the) (?:listing|ad) has expired\b/i, "listing has expired"],
  [/\b(?:this|the) vehicle is no longer in (?:our )?(?:stock|inventory)\b/i, "no longer in stock"],
  // CarGurus, a line of its own above "Similar cars to consider" (Dec 30: the page answers 200 and names no car).
  [/(?:^|\n)\s*looks like that one got away[.!]?\s*(?:\n|$)/i, "no longer available"],
];
// In the page's own title or heading only (short, and about the page itself).
const HEAD_GONE: [RegExp, string][] = [
  [/\bno longer available\b/i, "no longer available"],
  [/\bhas been sold\b/i, "this vehicle has been sold"],
  [/\blisting (?:has )?expired\b/i, "listing has expired"],
];
/** How much of the main block counts as "the top" (the listing itself, before similar cars, reviews or a footer). */
const TOP = 1_500;
// The seller's own sentence naming the car: "This Honda Accord Hybrid has just been Sold." (a Craigslist dealer's post,
// Dec 27: its VIN was still on the page, so it read as listed). It must start the sentence ("once this car has been
// sold" is a promise), end with "sold" ("has been sold new here" is history), and name this car's model.
const SOLD_LINE = /(?:^|[\n.!?])[^\w\n.!?]*this ((?:[\w'&/-]+ ){1,8})has (?:(?:just|already|now|recently) )?been sold[^\w\n.!?]*(?:[.!\n]|$)/gi;
const BARE_CAR = /^(?:vehicle|car|truck|suv|listing|item|unit)$/i;

// A dealer's stamp in the car's own details: "* SOLD! *" three lines under its VIN, with the price still there (Dec 30, a
// dealer in Orange, CA). Capitals or an exclamation mark, a line of its own, right after this car's VIN and before any
// other car: a page's list of similar cars has stamps of its own, tabs above the car can say "SOLD", and so can "SOLD / BY".
const STAMP = /^[^\w\n]*(?:SOLD|[Ss]old\s?!+)[^\w\n]*$/;
const VIN_LINE = /\b[A-HJ-NPR-Z0-9]{17}\b/g;
const OTHERS = /\b(?:similar|related|recommended|other|more|also|featured|you may|viewed|inventory)\b|^\W*(?:19|20)\d\d [a-z]/i;
function stamped(text: string, vin: string | null | undefined): boolean {
  const vins = new Set((text.toUpperCase().match(VIN_LINE) ?? []).filter((v) => /\d/.test(v) && /[A-Z]/.test(v)));
  const own = vin ? vin.toUpperCase() : vins.size === 1 ? [...vins][0] : null;
  if (!own || !vins.has(own)) return false;
  const ls = lines(text);
  return ls.some((l, i) => {
    if (!STAMP.test(l)) return false;
    const from = Math.max(0, i - 6);
    const at = ls.slice(from, i).findLastIndex((x) => x.toUpperCase().includes(own));
    if (at < 0 || /^by\b/i.test(ls[i + 1] ?? "")) return false;
    return ![...ls.slice(from + at + 1, i), ls[i + 1] ?? ""].some((x) => OTHERS.test(x) || (x.toUpperCase().match(VIN_LINE) ?? []).some((v) => vins.has(v) && v !== own));
  });
}

// A dealer page whose own price box says Sold where the price goes: "Price / Sold / Mileage / 92,541" (Dec 31: 8 pages of one dealer
// platform, all still in a national feed at their old prices, and all read as listed). Only the page's first price label, near its top
// and right under a line naming a car: a list of other cars further down has price labels of its own.
const PRICE_LABEL = /^(?:(?:asking|sale|our|internet|dealer|list) )?price:?$/i;
const PRICE_SOLD = /^(?:(?:asking|sale|our|internet|dealer|list) )?price\s*:?\s*sold\W*$/i;
function pricedSold(text: string, model: string | null | undefined): boolean {
  const ls = lines(text).slice(0, 80);
  const i = ls.findIndex((l) => PRICE_LABEL.test(l) || PRICE_SOLD.test(l));
  if (i < 0 || !(PRICE_SOLD.test(ls[i]) || /^sold\W*$/i.test(ls[i + 1] ?? ""))) return false;
  const m = (model ?? "").toLowerCase().trim();
  const above = ls.slice(Math.max(0, i - 4), i);
  return above.some((l) => /\b(?:19|20)\d\d\b/.test(l) && (!m || l.toLowerCase().includes(m))) && !ls.slice(0, i).some((l) => PRICE.test(l) || /\b(?:similar|related|recommended|featured|you may)\b/i.test(l));
}

/** The words at the top of a listing's own page, or stamped beside its VIN, that say the car is gone, or null. */
export function goneWords(text: string, model: string | null | undefined, vin?: string | null): string | null {
  if (stamped(text, vin)) return "its own page is marked sold";
  if (pricedSold(text, model)) return "its own page says Sold where the price goes";
  // Craigslist dealers' tools write it with no-break spaces.
  const top = text.slice(0, TOP).replace(/[^\S\n]+/g, " ");
  for (const [re, said] of EXACT_GONE) if (re.test(top)) return said;
  const m = (model ?? "").toLowerCase().trim();
  for (const x of top.matchAll(SOLD_LINE)) {
    const what = x[1].trim().toLowerCase();
    if (BARE_CAR.test(what) || (m && ` ${what} `.includes(` ${m} `))) return "its own page says it has been sold";
  }
  return null;
}
/** A dealer's inventory search, where a sold car's page often sends the browser. */
const INVENTORY = /^(?:(?:used|new|pre-owned|certified|all)[-_]?)?(?:inventory|vehicles|cars|cars-for-sale|all-cars|used-cars-for-sale|search|searchresults|searchused|searchnew|used|new|pre-owned)(?:\.(?:aspx|htm|html|xhtml|php))?$/i;
const PRICE = /\$\s?\d{1,3}(?:,\d{3})+|\$\s?\d{4,6}\b/;

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").slice(0, max) : "");
function lines(s: string): string[] { return s.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean); }

/**
 * Facebook's "Sold" badge: a line saying just "Sold" right beside the listing's heading (never further down the page),
 * and only when that heading names the car (its year or model), so a menu's heading never counts.
 */
function fbSold(h1: string, main: string, expect: PageEvidence["expect"]): boolean {
  const h = h1.replace(/\s+/g, " ").trim();
  const names = [expect?.year ? String(expect.year) : "", (expect?.model ?? "").toLowerCase().trim()].filter(Boolean);
  if (!h || !names.some((x) => h.toLowerCase().includes(x))) return false;
  if (/^sold\s*[·•:|-]\s*\S/i.test(h) || /\S\s*[·•|-]\s*sold$/i.test(h)) return true;
  const ls = lines(main);
  const i = ls.findIndex((l) => l.toLowerCase() === h.toLowerCase());
  if (i < 0) return false;
  return ls.slice(Math.max(0, i - 2), i + 4).some((l, k) => k !== Math.min(2, i) && /^sold$/i.test(l));
}

/** A dealer's page that sent the browser to its inventory search, where the car (by its VIN) isn't. */
function sentToInventory(url: string, final: string, vin: string | null, text: string): boolean {
  if (!vin || !final) return false;
  let a: URL, b: URL;
  try {
    a = new URL(url);
    b = new URL(final);
  } catch {
    return false;
  }
  const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
  if (host(a) !== host(b) || a.pathname.replace(/\/+$/, "") === b.pathname.replace(/\/+$/, "")) return false;
  const last = b.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  if (!INVENTORY.test(last)) return false;
  const v = vin.toUpperCase();
  return !text.toUpperCase().includes(v) && !final.toUpperCase().includes(v);
}

/** The one signal that's a guess, not the listing's own word: its address now opens the dealer's inventory search. */
const INFERRED = "sent to its inventory search, the car isn't there";
export const EXPIRED = "Autotrader sent it to its page for ended listings";
const REDIRECTED = "sent to its inventory search: that doesn't say it sold";
/**
 * What a gone mark rests on. "sold": the listing's own page says so. "removed": the address is gone (a 404, the site's
 * "no longer available"), which isn't proof of a sale. "inferred": only a redirect, which is no evidence at all.
 */
export const goneKind = (signal: string): "sold" | "removed" | "inferred" => (signal.includes(INFERRED) ? "inferred" : /\bsold\b/i.test(signal) ? "sold" : "removed");
/** The ledger for the nationwide profile: a listing marked gone only because of a redirect is "couldn't check" again, so it's opened again by itself. */
export const strictLedger = (l: Ledger): Ledger => new Map([...l].map(([k, e]) => {
  if (e.state !== "gone" || goneKind(e.signal ?? "") !== "inferred") return [k, e] as const;
  return [k, { key: e.key, url: e.url, state: "unknown" as const, at: e.at, why: REDIRECTED, misses: 1, ...(e.listedAt ? { listedAt: e.listedAt } : {}) }] as const;
}));

/**
 * What one listing page shows: listed (the car is there), gone (with the signal), or couldn't check (with why).
 * `strict` (the nationwide profile): a redirect away from the listing is never "gone", only "couldn't check".
 */
export function classifyListingPage(e: PageEvidence, o: { strict?: boolean } = {}): PageCheck {
  const site = siteOf(e.url);
  if (e.error) return { state: "unknown", why: clean(e.error, 80) || "the page didn't load" };
  const title = clean(e.title, 300);
  const h1 = clean(e.h1, 300);
  const main = clean(e.main, 5_000);
  const n = typeof e.n === "number" && Number.isFinite(e.n) ? e.n : main.length;
  const final = clean(e.final, 1_000);
  const head = `${title}\n${h1}\n${main.slice(0, TOP)}`;
  const sold = goneWords(main, e.expect?.model, e.expect?.vin);
  const status = typeof e.status === "number" ? e.status : null;

  // Failed reads first: whatever else the page says, these are never evidence.
  if (n < 3_000 && BOT_WALL.test(`${title}\n${main.slice(0, TOP)}`)) return { state: "unknown", why: "a bot check" };
  if (site.id === "facebook" && /\/(?:login|checkpoint)\b/.test(final)) return { state: "unknown", why: "Facebook asked to log in" };
  if (n < 2_000 && LOGIN_WALL.test(head)) return { state: "unknown", why: "a log-in wall" };
  if (status != null && (status === 401 || status === 403 || status === 407 || status === 429 || status === 451 || status >= 500)) return { state: "unknown", why: `the site refused or failed (HTTP ${status})` };

  // Positive evidence that it's gone.
  if (status === 404 || status === 410) return { state: "gone", signal: `${site.name}: page ${status === 410 ? "gone" : "not found"} (HTTP ${status})` };
  if (site.id === "facebook") {
    if (FB_GONE.test(`${title}\n${h1}\n${main}`)) return { state: "gone", signal: "Facebook: listing isn't available anymore" };
    if (fbSold(h1, main, e.expect)) return { state: "gone", signal: "Facebook: marked Sold" };
  } else if (site.id === "craigslist") {
    for (const [re, said] of CL_GONE) if (re.test(`${title}\n${h1}\n${main}`)) return { state: "gone", signal: `Craigslist: ${said}` };
    if (sold) return { state: "gone", signal: `Craigslist: ${sold}` };
  } else {
    for (const [re, said] of HEAD_GONE) if (re.test(`${title}\n${h1}`)) return { state: "gone", signal: `${site.name}: ${said}` };
    for (const [re, said] of EXACT_GONE) if (re.test(head)) return { state: "gone", signal: `${site.name}: ${said}` };
    if (sold) return { state: "gone", signal: `${site.name}: ${sold}` };
    const vin = e.expect?.vin ? String(e.expect.vin) : null;
    if (sentToInventory(e.url, final, vin, `${title}\n${h1}\n${main}`)) return o.strict ? { state: "unknown", why: REDIRECTED } : { state: "gone", signal: `${site.name}: ${INFERRED}` };
  }

  // Autotrader sends an ended listing to a results page marked so (seen 2027-01-02). Only counted for now: a new way to call a car
  // gone is watched for four runs first (CLAUDE.md, Releases).
  if (site.id === "autotrader" && /[?&]redirectExpiredPage=1\b/.test(final)) return { state: "unknown", why: EXPIRED };

  // Nothing read.
  if (n < 200 && main.trim().length < 100) return { state: "unknown", why: "the page was empty" };

  // Positive evidence that it's listed: its VIN, or its year and model in the heading with a price on the page.
  const vin = e.expect?.vin ? String(e.expect.vin).toUpperCase() : null;
  const all = `${title}\n${h1}\n${main}`;
  if (vin && all.toUpperCase().includes(vin)) return { state: "listed" };
  const year = e.expect?.year ? String(e.expect.year) : null;
  const model = (e.expect?.model ?? "").toLowerCase().trim();
  const named = `${h1}\n${title}`.toLowerCase();
  if (year && model && named.includes(year) && named.includes(model) && PRICE.test(all)) return { state: "listed" };
  return { state: "unknown", why: "the page didn't show the car" };
}

/**
 * A listing's entry after one more check. Listed replaces anything (the page shows the car again). Gone keeps the
 * first time it was seen gone and what showed it. A check that couldn't read the page changes nothing about gone or
 * listed: it only says when it was tried and why it failed.
 */
export function nextEntry(prev: ListedEntry | null | undefined, url: string, check: PageCheck, at: string, price?: number | null): ListedEntry {
  const key = listedKey(url);
  const listedAt = prev?.listedAt;
  const back = prev?.state === "gone" && check.state === "listed" ? at : prev?.backAt;
  const kept = back ? { backAt: back } : {};
  if (check.state === "listed") return { key, url, state: "listed", at, listedAt: at, ...(price ? { price } : {}), ...kept };
  if (check.state === "gone") {
    const was = prev?.state === "gone" && prev.goneAt ? prev : null;
    return { key, url, state: "gone", at, goneAt: was?.goneAt ?? at, signal: was?.signal ?? check.signal ?? "taken down", ...(listedAt ? { listedAt } : {}) };
  }
  if (prev?.state === "gone") return { ...prev, url, at, why: check.why ?? "couldn't read the page" };
  return { key, url, state: "unknown", at, why: check.why ?? "couldn't read the page", misses: prev?.state === "unknown" ? (prev.misses ?? 1) + 1 : 1, ...(listedAt ? { listedAt, ...(prev?.price ? { price: prev.price } : {}) } : {}), ...kept };
}

const LONGEST_REST = 8;
/**
 * A page that couldn't be read is left alone for a day, then 2, 4 and at most 8 days, until it's read once. By Dec 26,
 * 2026 a quarter of all re-visits (39 of 159) had read nothing, most of them the same ten pages: two had met a bot check
 * five times each. Asking again a few hours later never helped, and it took another car's place.
 */
export function resting(e: ListedEntry | undefined, now: Date): boolean {
  return now.getTime() < restEnds(e);
}
/** When its rest is over (ms); 0 for a page that isn't one that failed. */
export function restEnds(e: ListedEntry | undefined): number {
  return e?.state === "unknown" ? Date.parse(e.at) + Math.min(2 ** ((e.misses ?? 1) - 1), LONGEST_REST) * 86_400_000 : 0;
}

const iso = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
const httpUrl = (v: unknown) => {
  if (typeof v !== "string" || v.length > 1_000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

/**
 * A ledger as sent by the collector (in a run report or a request), checked: http(s) links, known states, real dates,
 * short plain text; a gone entry needs when and what showed it. Gone entries first, then the newest, at most `max`.
 */
/** Pages still up that are always kept beside the ones taken down. */
const STILL_UP = 50;
export function cleanLedger(raw: unknown, max = 150): ListedEntry[] {
  const out: ListedEntry[] = [];
  for (const x of Array.isArray(raw) ? raw.slice(0, 2_000) : []) {
    const e = (x ?? {}) as Record<string, unknown>;
    const url = httpUrl(e.url);
    const at = iso(e.at);
    const state = e.state === "listed" || e.state === "gone" || e.state === "unknown" ? e.state : null;
    if (!url || !at || !state) continue;
    const goneAt = iso(e.goneAt);
    const signal = clean(e.signal, 120).replace(/\s+/g, " ").trim();
    if (state === "gone" && (!goneAt || !signal)) continue;
    const listedAt = iso(e.listedAt);
    const backAt = iso(e.backAt);
    const price = Number.isInteger(e.price) && Number(e.price) > 0 && Number(e.price) < 1_000_000 ? Number(e.price) : null;
    const why = clean(e.why, 80).replace(/\s+/g, " ").trim();
    out.push({ key: listedKey(url), url, state, at, ...(listedAt ? { listedAt } : {}), ...(state === "gone" ? { goneAt, signal } : { ...(price && listedAt ? { price } : {}), ...(backAt ? { backAt } : {}) }), ...(why ? { why } : {}), ...(state === "unknown" && Number.isInteger(e.misses) && Number(e.misses) > 0 ? { misses: Math.min(Number(e.misses), 99) } : {}) });
  }
  const newest = (gone: boolean) => out.filter((e) => (e.state === "gone") === gone).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const gone = newest(true).slice(0, max);
  // The gone ones never push out every page still up: what those showed (a price, when) keeps a car on the board.
  return [...gone, ...newest(false).slice(0, Math.max(max - gone.length, STILL_UP))];
}

/** What the collector sent about one page, checked (an http(s) link, typed fields, capped text); null if unusable. */
export function cleanEvidence(raw: unknown): PageEvidence | null {
  const e = (raw ?? {}) as Record<string, unknown>;
  const url = httpUrl(e.url);
  if (!url) return null;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const x = (e.expect ?? {}) as Record<string, unknown>;
  const vin = typeof x.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/i.test(x.vin) ? x.vin.toUpperCase() : null;
  return {
    url,
    status: typeof e.status === "number" && Number.isInteger(e.status) && e.status >= 100 && e.status <= 599 ? e.status : null,
    final: httpUrl(e.final),
    title: str(e.title, 300),
    h1: str(e.h1, 300),
    main: str(e.main, 5_000),
    n: typeof e.n === "number" && Number.isFinite(e.n) && e.n >= 0 ? Math.floor(e.n) : undefined,
    error: str(e.error, 120),
    expect: {
      year: typeof x.year === "number" && Number.isInteger(x.year) && x.year > 1980 && x.year < 2100 ? x.year : null,
      model: typeof x.model === "string" && x.model.length <= 40 ? x.model : null,
      vin,
    },
  };
}

/** Several ledgers (the stored runs' reports, a request's) as one: each listing's newest check wins. */
export function ledgerOf(lists: ListedEntry[][]): Ledger {
  const m: Ledger = new Map();
  for (const list of lists) {
    for (const e of list) {
      const had = m.get(e.key);
      if (!had || Date.parse(e.at) > Date.parse(had.at)) m.set(e.key, e);
    }
  }
  return m;
}

/** One of a car's listings, as the review has it (`kept`: the owner's "Put it back", from the tracker). */
export type CarListing = { url: string; vin: string | null; firstSeen: string; kept?: { at: string } | null; /** Its page, opened in a run, said the car is gone (`goneWords`): when it was read, and the words. */ said?: { at: string; signal: string } | null };

/**
 * Whether a car (all its listings: the same car on several sites is one row) was taken down. Gone when one of its
 * listings is gone (and the owner hasn't put that one back since it was first seen gone), unless another listing of
 * the very same VIN shows it listed again after that: its own page checked and listed since, or a new listing of the
 * VIN first seen since. A car joined only by year, miles and price never brings a removed car back, and a search
 * result or feed still carrying the old link isn't the listing's page.
 */
export function carGone(listings: CarListing[], ledger: Ledger | undefined): GoneMark | null {
  const marks: (GoneMark & { vin: string | null })[] = [];
  for (const l of listings) {
    const e = ledger?.get(listedKey(l.url));
    // What its own page said when a run opened it, unless it was seen listed again since, or he put it back.
    if (l.said && !(e && Date.parse(e.listedAt ?? "") > Date.parse(l.said.at)) && !(l.kept && Date.parse(l.kept.at) >= Date.parse(l.said.at)) && !(e?.state === "gone")) {
      marks.push({ url: l.url, at: l.said.at, signal: l.said.signal, vin: l.vin ? l.vin.toUpperCase() : null });
      continue;
    }
    if (!e || e.state !== "gone" || !e.goneAt) continue;
    if (l.kept && Date.parse(l.kept.at) >= Date.parse(e.goneAt)) continue;
    marks.push({ url: l.url, at: e.goneAt, signal: e.signal ?? "taken down", vin: l.vin ? l.vin.toUpperCase() : null });
  }
  const open = marks.filter((m) => {
    const t = Date.parse(m.at);
    return !listings.some((l) => {
      if (listedKey(l.url) === listedKey(m.url) || !m.vin || !l.vin || l.vin.toUpperCase() !== m.vin) return false;
      const e = ledger?.get(listedKey(l.url));
      return (e?.state === "listed" && Date.parse(e.at) > t) || Date.parse(l.firstSeen) > t;
    });
  });
  if (!open.length) return null;
  const m = open.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  return { url: m.url, at: m.at, signal: m.signal };
}

const day = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** "Taken down Dec 17 (Facebook: listing isn't available anymore)". */
export const goneText = (g: GoneMark) => `Taken down ${day(g.at)} (${g.signal})`;

/**
 * What the last check of a car's listing said, for a car still shown: "Still listed (checked Dec 17)", or "Couldn't
 * check the listing on Dec 17 (a bot check); last confirmed listed Dec 15". Null when it was never checked.
 */
export function listedNote(url: string, ledger: Ledger | undefined): string | null {
  const e = ledger?.get(listedKey(url));
  if (!e || e.state === "gone") return null;
  if (e.state === "listed") return `Still listed (checked ${day(e.at)})`;
  return `Couldn't check the listing on ${day(e.at)} (${e.why ?? "couldn't read the page"}); ${e.listedAt ? `last confirmed listed ${day(e.listedAt)}` : "not confirmed listed by a check yet"}`;
}
