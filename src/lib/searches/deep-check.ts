import "server-only";

import { aiJson } from "@/lib/ai/client";
import { checkDash, dashMessages, dashMiles } from "@/lib/ai/dash-read";
import { checkPhotos, milesOff, photoFindings, photoMessages, type PhotoFinding, type PhotoRead } from "@/lib/ai/photo-read";
import { analyzeListing } from "@/lib/analyze";
import { atMiles, breaksText } from "@/lib/breaks/breaks";
import { PAGE_TEXT_MAX, pageAgainstCard, pageIdentity, readPage, wholePage } from "@/lib/buyer-report/page";
import { buildReport, reportProblems, type Alt, type BuyerReport, type Copy } from "@/lib/buyer-report/report";
import { batteryText } from "@/lib/deal/battery";
import { carName } from "@/lib/deal/market";
import { zipToState } from "@/lib/geo/zip";
import { checklistFor } from "@/lib/inspection";
import { aiJpeg } from "@/lib/photos/read";
import type { BuyerRules } from "@/lib/rules/rules";
import { REF } from "@/lib/sources";
import type { Claim } from "@/lib/meter";
import { serverPriceCheck } from "@/lib/value/price-run";
import { codeVerdict } from "@/lib/verdict/analyst";
import type { Fact } from "@/lib/verdict/evidence";
import { fullCheck, type PriceDone } from "@/lib/verdict/full-check";
import { checkText } from "./check-text";
import { aiFacts, aiVerdict } from "./deep-ai";
import { deepDone } from "./deep-done";
import { markedPending, PENDING_TEXT } from "./ad-words";
import { openQuestions } from "./deep-open";
import { decodedName } from "@/lib/profile/spec";
import { deepFrom, type DeepResult } from "./deep-result";
import { plugIn, type SavedSearch } from "./match";
import type { Reviewed } from "./review";
import { listingKey } from "./run-view";

/**
 * The deep check of one car the run found worth a look (Auto search plan, step 4): VinVerdict's whole check, the same
 * one the page runs (lib/verdict/full-check), from the server with no browser:
 * 1. the listing's own words through the scam rules, NHTSA's VIN decode (tried twice), recalls, crash rating, complaints;
 *    since deep check v2 (2026-12-23) the words are the listing's whole page, read by the PC collector, not just its card;
 * 2. the owner's price check (the live listing, the VIN's listing history, similar cars), refused before any call when
 *    the free quota can't cover it or the meter can't be read, and counted before each call with `claim`;
 * 3. the listing's photos through the free vision AI (wear, damage signs, the odometer, the VIN), at the same time;
 * 4. the decision: the free AI analyst over every fact, with code checking every claim and holding the decision to
 *    fixed limits; when the AI is busy or out of time, the code's own verdict from the same facts;
 * 5. the buyer's report (lib/buyer-report): everything above in the order a buyer decides in.
 * The rules it is checked against are the search's own price limit plus clean title and no accidents (his standing
 * rules); the page applies his saved rules again when it shows the answer.
 */

/** The rules the server checks a car against: what the search asks, clean title and no accidents. */
export const searchRules = (s: Pick<SavedSearch, "maxPrice">): BuyerRules => ({ maxAsking: s.maxPrice, cleanTitle: true, noAccidents: true, models: [], preferColor: null });

/** Photos read by the vision AI, at most (one request; the collector sends up to 8). */
const PHOTOS_READ = 8;

/** The listing's page as the PC collector read it (deep check v2): its words, the report links on it, its photos. */
export type PageIn = { url: string; text: string; links: string[]; photos: Buffer[]; error: string | null; /** Photos on the page, when counted. */ photosFound?: number; /** Each photo's place in the page's gallery, in the order of `photos`. */ photoAt?: number[] };

/** The photo findings that are against the car, in their own words ("Possible water damage, photo 4"). */
export function signsOf(findings: PhotoFinding[]): { hold: string[]; look: string[] } | null {
  const of = (hold: boolean) => findings.filter((f) => (f.tone === "bad" || f.tone === "warn") && (f.tone === "bad" || f.title.startsWith("The odometer reads")) === hold).map((f) => f.title.slice(0, 160)).slice(0, 4);
  const out = { hold: of(true), look: of(false) };
  return out.hold.length || out.look.length ? out : null;
}

/** Dashboard photos read again on their own. */
const DASH_READS = 2;

/**
 * The miles on a dashboard photo, read alone: among 8 photos the AI saw the 2014 Accord's dashboard but no number; alone it
 * read 269,427 three times of three (Dec 27). Its lights aren't used: it took the hybrid battery gauge for a warning each
 * time. Miles that contradict the ad count only when two reads give the same number.
 */
async function dashOdometer(jpeg: string, first: number | null, adMiles: number | null, end: number): Promise<number | null> {
  const read = async (): Promise<number | null> => {
    const left = end - Date.now();
    if (left < 4_000) return null;
    const ai = await aiJson({ messages: dashMessages(jpeg), vision: true, validate: checkDash, maxTokens: 300, deadlineMs: Math.min(left, 15_000) }).catch(() => null);
    return ai?.ok ? dashMiles(ai.data) : null;
  };
  const off = (m: number) => adMiles != null && milesOff(m, adMiles);
  const one = (await read()) ?? first;
  if (one == null || !off(one)) return one;
  return (await read()) === one ? one : null;
}

/** The photos read by the free vision AI, or null when there were none or it was busy. */
async function readPhotos(photos: Buffer[], at: number[] | undefined, ad: { miles: number | null; vin: string | null }, deadlineMs: number): Promise<{ total: number; reads: PhotoRead[]; findings: PhotoFinding[] } | null> {
  if (!photos.length || deadlineMs < 6_000) return null;
  const end = Date.now() + deadlineMs;
  const sent = (await Promise.all(photos.slice(0, PHOTOS_READ).map(async (b, k) => ({ jpeg: await aiJpeg(b), n: at?.[k] ?? k + 1 })))).filter((x) => !!x.jpeg);
  const jpegs = sent.map((x) => x.jpeg!);
  if (!jpegs.length) return null;
  const ai = await aiJson({ messages: photoMessages(jpegs), vision: true, validate: checkPhotos(jpegs.length), maxTokens: 900, deadlineMs }).catch(() => null);
  if (!ai?.ok) return null;
  const again = new Set(ai.data.filter((r) => r.shows === "dashboard" || r.odometer != null).slice(0, DASH_READS));
  // Numbered as in the page's gallery, so "photo 26" is the one he finds there.
  const reads = await Promise.all(ai.data.map(async (r) => {
    const from = sent[r.n - 1];
    const odometer = again.has(r) && from ? await dashOdometer(from.jpeg!, r.odometer, ad.miles, end) : again.has(r) ? r.odometer : null;
    return { ...r, n: from?.n ?? r.n, odometer };
  }));
  return { total: photos.length, reads, findings: photoFindings(reads, ad) };
}

export async function deepCheck(
  r: Pick<Reviewed, "url" | "price" | "vin" | "car">,
  o: {
    search: Pick<SavedSearch, "maxPrice">;
    zip: string | null;
    claim: Claim;
    untilMs: number;
    now?: Date;
    /** Why the paid price check isn't run this time (a listing he shared when the day's deep-check share is used). */
    noPrice?: string;
    /** His buyer policy is on: NHTSA's "Toyota Scion iA" is read as the Scion the ad names (lib/profile/spec `decodedName`). */
    buyer?: boolean;
    /** The evidence known when it's made (lib/searches/eligibility `evidenceRev`). */
    rev?: string;
    /** The listing's page, when the collector read it. */
    page?: PageIn | null;
    /** Other cars the run found, for the side-by-side and "already found" (best first). */
    alternatives?: Alt[];
    /** Other listings of this car's VIN the run found (shown in the report, never as alternatives). */
    copies?: Copy[];
  },
): Promise<{ result: DeepResult; report: BuyerReport; /** The facts, when the AI was busy: its review can be made later without a new check (lib/searches/deep-ai). */ retry?: Fact[] }> {
  const c = r.car;
  const now = o.now ?? new Date();
  const card = checkText(r);
  const read = o.page?.text?.trim() ? o.page.text.trim() : "";
  // The page against the card it was opened from (audit Deep Check risk 4): another car's page (a redirect, a reused
  // address: a VIN on it, none the card's) is set aside whole, its words, links and photos; a different price on this
  // car's own page is kept as a conflict to settle (the card's price stands, the call is judged at the higher one).
  const identity = read ? pageIdentity(read) : null;
  const pageCheck = identity ? pageAgainstCard({ vin: r.vin ?? c.vin ?? null, price: r.price }, identity) : null;
  const otherCar = !!pageCheck?.otherVin || !!pageCheck?.unsure;
  const pageText = otherCar ? "" : read;
  const pagePhotos = otherCar ? [] : o.page?.photos ?? [];
  const pageLinks = otherCar ? [] : o.page?.links ?? [];
  // The card's facts first (what the search already read and checked), then the page's own words. The card's year,
  // make, model, price and miles stand: a dealer page also prints other cars' prices and the old price.
  const text = pageText ? `${card}\n\n${pageText}`.slice(0, PAGE_TEXT_MAX) : card;
  // Cut before its own car's words ended: the page wasn't read whole, and the check says so (lib/searches/deep-done).
  const whole = wholePage(pageText, PAGE_TEXT_MAX - card.length - 2);
  const fixes = pageText
    ? Object.fromEntries(Object.entries({ year: c.year, make: c.make, model: c.model, price: r.price, miles: c.miles }).filter(([, v]) => v != null && v !== ""))
    : null;
  const vin = r.vin ?? c.vin ?? null;
  const photoJob = readPhotos(pagePhotos, o.page?.photoAt, { miles: c.miles ?? null, vin }, Math.min(30_000, o.untilMs - Date.now() - 12_000));
  const [first, p] = await Promise.all([
    analyzeListing(text, fixes),
    o.noPrice
      ? Promise.resolve({ status: "error" as const, message: o.noPrice })
      : serverPriceCheck({ vin, year: c.year ?? null, make: c.make ?? null, model: c.model ?? null, trim: c.trim ?? null, miles: c.miles ?? null, zip: o.zip, hybrid: plugIn(c) ? null : c.hybrid ?? null }, { claim: o.claim, strict: true }),
  ]);
  // NHTSA sometimes doesn't answer in time: one more try before the VIN is called unconfirmed.
  const a = first.listing.vin && first.vinCheck?.ok && !first.decoded ? await analyzeListing(text, fixes).catch(() => first) : first;
  const done: PriceDone | null = p.status === "done" ? { live: p.live, history: p.history, sources: p.sources, car: p.car } : null;
  const fc = fullCheck({ a, done, web: null, dealerWeb: null, rules: searchRules(o.search), zip: o.zip });

  const facts = aiFacts(fc.facts);
  const verdict = (await aiVerdict(facts, o.untilMs - Date.now())) ?? codeVerdict(fc.facts);
  const photos = await photoJob;
  const note = p.status === "error" ? p.message : done?.sources ? null : "The price check couldn't price it (no ZIP or the car wasn't recognized).";
  const key = listingKey(r.url);
  const name = carName(c) || "This car";
  const result = deepFrom({
    key, url: r.url, name, price: r.price, at: now.toISOString(), miles: c.miles ?? null,
    verdict, facts: fc.facts, answer: fc.answer, fit: fc.fitCar, priced: !!done?.sources, priceTried: !o.noPrice, rev: o.rev, note, vin, open: [...(markedPending(pageText) ? [PENDING_TEXT] : []), ...openQuestions(fc.facts)],
  });

  const ans = fc.answer;
  const checklist = checklistFor(a);
  const report = buildReport({
    key, url: r.url, name, price: r.price, miles: c.miles ?? null, vin: a.listing.vin ?? vin, at: result.at,
    car: {
      year: a.decoded?.year ?? c.year ?? null, make: a.decoded?.make ?? c.make ?? null, model: a.decoded?.model ?? c.model ?? null, trim: c.trim ?? a.listing.trim ?? null,
      hybrid: fc.fitCar.hybrid, color: a.listing.exteriorColor ?? c.color ?? null, plant: null,
      vinOk: a.vinCheck ? a.vinCheck.ok : null, decodedTrim: a.decoded ? [a.decoded.model, a.decoded.trim].filter(Boolean).join(" ") || null : null,
      decoded: !!a.decoded,
    },
    seller: { name: c.dealer ?? null, kind: c.seller === "private" ? "private" : c.dealer || c.seller === "dealer" ? "dealer" : "unknown", city: c.city ?? null, state: c.state ?? null },
    rules: fc.fit?.items ?? [],
    verdict: { decision: verdict.decision, headline: verdict.headline, reasons: verdict.reasons.map((x) => x.text), changeMind: verdict.changeMind, by: verdict.by },
    money: ans ? { low: ans.low, high: ans.high, likely: ans.likely, confidence: ans.confidence, basis: ans.basisText, label: ans.labelText, open: ans.open, walkAway: ans.walkAway, leverage: ans.leverage } : null,
    history: fc.history,
    recalls: a.recalls ?? [],
    complaints: a.complaints ? { total: a.complaints.total, top: a.complaints.topComponents.map((x) => ({ component: x.component, count: x.count })) } : null,
    battery: fc.battery ? { text: batteryText(fc.battery), over: fc.battery.over, href: REF[fc.battery.term.source].href } : null,
    breaks: (() => {
      const b = atMiles(a.breaks, c.miles ?? null);
      return b ? breaksText(b).map((t) => t.replace(/^-\s*/, "")) : [];
    })(),
    checklist: [...checklist.known, ...checklist.fromComplaints].map((x) => `${x.title}: ${x.check}`),
    stops: fc.decision.findings.filter((f) => f.severity === "stop").map((f) => `${f.title}. ${f.reason}`),
    page: pageText || pageLinks.length ? readPage(pageText, pageLinks, { state: c.state ?? null, price: r.price, vin }) : null,
    pageCheck,
    photos,
    alternatives: o.alternatives ?? [],
    copies: o.copies ?? [],
    buyerState: o.zip ? zipToState(o.zip) : null,
    gaps: [
      ...(o.page?.error ? [`The listing's page couldn't be read (${o.page.error}).`] : []),
      ...(pagePhotos.length && !photos ? ["The photos weren't read this time (the free photo AI was busy or out of time)."] : []),
      ...(note ? [note] : []),
    ],
    now,
  });
  const problems = reportProblems(report, { history: !!fc.history?.stints.length });
  if (problems.length) console.error("buyer report", `${key.slice(0, 80)}: ${problems.join("; ")}`.replace(/\r|\n/g, ""));
  // What really ran, for Best so far (lib/searches/deep-complete): a pick needs every part.
  const ran = deepDone({
    vin, price: r.price, miles: c.miles ?? null, ad: { year: c.year, make: c.make, model: c.model },
    priced: !!done?.sources && !!ans,
    page: pageText && !o.page?.error ? identity : null, whole, pageCheck,
    decoded: o.buyer && a.decoded ? { ...a.decoded, ...decodedName(a.decoded) } : a.decoded, decodedVin: a.listing.vin ?? null, vinOk: a.vinCheck?.ok === true,
    milesAgree: o.copies ? report.evidence?.milesAgree : undefined,
    photosRead: photos?.reads.length ?? 0, photosOnPage: o.page?.photosFound ?? null, ai: verdict.by === "ai",
  });
  const signs = photos ? signsOf(photos.findings) : null;
  return { result: { ...result, done: ran, ...(signs ? { photoSigns: signs } : {}), report: { call: report.call, ...(report.because ? { because: report.because } : {}) } }, report, ...(verdict.by !== "ai" && verdict.decision !== "skip" && report.call !== "skip" && report.call !== "not-as-listed" ? { retry: facts } : {}) };
}
