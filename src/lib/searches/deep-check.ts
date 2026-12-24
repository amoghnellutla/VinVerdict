import "server-only";

import { aiJson } from "@/lib/ai/client";
import { checkPhotos, photoFindings, photoMessages, type PhotoFinding, type PhotoRead } from "@/lib/ai/photo-read";
import { analyzeListing } from "@/lib/analyze";
import { atMiles, breaksText } from "@/lib/breaks/breaks";
import { readPage } from "@/lib/buyer-report/page";
import { buildReport, reportProblems, type Alt, type BuyerReport } from "@/lib/buyer-report/report";
import { batteryText } from "@/lib/deal/battery";
import { carName } from "@/lib/deal/market";
import { zipToState } from "@/lib/geo/zip";
import { checklistFor } from "@/lib/inspection";
import { aiJpeg } from "@/lib/photos/read";
import { redact } from "@/lib/report/redact";
import type { BuyerRules } from "@/lib/rules/rules";
import { REF } from "@/lib/sources";
import type { Provider } from "@/lib/usage";
import { serverPriceCheck } from "@/lib/value/price-run";
import { analystMessages, checkVerdict, codeVerdict, type Verdict } from "@/lib/verdict/analyst";
import { fullCheck, type PriceDone } from "@/lib/verdict/full-check";
import { checkText } from "./check-text";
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
 *    the free quota can't cover it or the meter can't be read, and counted with `record`;
 * 3. the listing's photos through the free vision AI (wear, damage signs, the odometer, the VIN), at the same time;
 * 4. the decision: the free AI analyst over every fact, with code checking every claim and holding the decision to
 *    fixed limits; when the AI is busy or out of time, the code's own verdict from the same facts;
 * 5. the buyer's report (lib/buyer-report): everything above in the order a buyer decides in.
 * The rules it is checked against are the search's own price limit plus clean title and no accidents (his standing
 * rules); the page applies his saved rules again when it shows the answer.
 */

/** The rules the server checks a car against: what the search asks, clean title and no accidents. */
export const searchRules = (s: Pick<SavedSearch, "maxPrice">): BuyerRules => ({ maxAsking: s.maxPrice, cleanTitle: true, noAccidents: true, models: [], preferColor: null });

/** Under this much time left, the AI isn't asked (the request must finish inside the server's limit). */
const AI_MIN_MS = 8_000;
/** Photos read by the vision AI, at most (one request; the collector sends up to 8). */
const PHOTOS_READ = 8;

/** The listing's page as the PC collector read it (deep check v2): its words, the report links on it, its photos. */
export type PageIn = { url: string; text: string; links: string[]; photos: Buffer[]; error: string | null };

/** The photos read by the free vision AI, or null when there were none or it was busy. */
async function readPhotos(photos: Buffer[], ad: { miles: number | null; vin: string | null }, deadlineMs: number): Promise<{ total: number; reads: PhotoRead[]; findings: PhotoFinding[] } | null> {
  if (!photos.length || deadlineMs < 6_000) return null;
  const jpegs = (await Promise.all(photos.slice(0, PHOTOS_READ).map((b) => aiJpeg(b)))).filter((x): x is string => !!x);
  if (!jpegs.length) return null;
  const ai = await aiJson({ messages: photoMessages(jpegs), vision: true, validate: checkPhotos(jpegs.length), maxTokens: 900, deadlineMs }).catch(() => null);
  if (!ai?.ok) return null;
  return { total: photos.length, reads: ai.data, findings: photoFindings(ai.data, ad) };
}

export async function deepCheck(
  r: Pick<Reviewed, "url" | "price" | "vin" | "car">,
  o: {
    search: Pick<SavedSearch, "maxPrice">;
    zip: string | null;
    record: (counts: Partial<Record<Provider, number>>) => Promise<void>;
    untilMs: number;
    now?: Date;
    /** Why the paid price check isn't run this time (a listing he shared when the day's deep-check share is used). */
    noPrice?: string;
    /** The listing's page, when the collector read it. */
    page?: PageIn | null;
    /** Other cars the run found, for the side-by-side and "already found" (best first). */
    alternatives?: Alt[];
  },
): Promise<{ result: DeepResult; report: BuyerReport }> {
  const c = r.car;
  const now = o.now ?? new Date();
  const card = checkText(r);
  const pageText = o.page?.text?.trim() ? o.page.text.trim() : "";
  // The card's facts first (what the search already read and checked), then the page's own words. The card's year,
  // make, model, price and miles stand: a dealer page also prints other cars' prices and the old price.
  const text = pageText ? `${card}\n\n${pageText}`.slice(0, 20_000) : card;
  const fixes = pageText
    ? Object.fromEntries(Object.entries({ year: c.year, make: c.make, model: c.model, price: r.price, miles: c.miles }).filter(([, v]) => v != null && v !== ""))
    : null;
  const vin = r.vin ?? c.vin ?? null;
  const photoJob = readPhotos(o.page?.photos ?? [], { miles: c.miles ?? null, vin }, Math.min(30_000, o.untilMs - Date.now() - 12_000));
  const [first, p] = await Promise.all([
    analyzeListing(text, fixes),
    o.noPrice
      ? Promise.resolve({ status: "error" as const, message: o.noPrice })
      : serverPriceCheck({ vin, year: c.year ?? null, make: c.make ?? null, model: c.model ?? null, trim: c.trim ?? null, miles: c.miles ?? null, zip: o.zip, hybrid: plugIn(c) ? null : c.hybrid ?? null }, { record: o.record, strict: true }),
  ]);
  // NHTSA sometimes doesn't answer in time: one more try before the VIN is called unconfirmed.
  const a = first.listing.vin && first.vinCheck?.ok && !first.decoded ? await analyzeListing(text, fixes).catch(() => first) : first;
  const done: PriceDone | null = p.status === "done" ? { live: p.live, history: p.history, sources: p.sources, car: p.car } : null;
  const fc = fullCheck({ a, done, web: null, dealerWeb: null, rules: searchRules(o.search), zip: o.zip });

  let verdict: Verdict = codeVerdict(fc.facts);
  const left = o.untilMs - Date.now();
  if (left > AI_MIN_MS) {
    // Phone numbers and emails out of every fact before anything leaves, as on the page.
    const facts = fc.facts.map((f) => ({ ...f, text: redact(f.text).text }));
    const ai = await aiJson({ messages: analystMessages(facts, null), validate: (raw) => checkVerdict(raw, facts, null), maxTokens: 1_400, deadlineMs: left - 2_000 }).catch(() => null);
    if (ai?.ok) verdict = ai.data;
  }
  const photos = await photoJob;
  const note = p.status === "error" ? p.message : done?.sources ? null : "The price check couldn't price it (no ZIP or the car wasn't recognized).";
  const key = listingKey(r.url);
  const name = carName(c) || "This car";
  const result = deepFrom({
    key, url: r.url, name, price: r.price, at: now.toISOString(), miles: c.miles ?? null,
    verdict, facts: fc.facts, answer: fc.answer, fit: fc.fitCar, priced: !!done?.sources, note,
  });

  const ans = fc.answer;
  const checklist = checklistFor(a);
  const report = buildReport({
    key, url: r.url, name, price: r.price, miles: c.miles ?? null, vin: a.listing.vin ?? vin, at: result.at,
    car: {
      year: a.decoded?.year ?? c.year ?? null, make: a.decoded?.make ?? c.make ?? null, model: a.decoded?.model ?? c.model ?? null, trim: c.trim ?? a.listing.trim ?? null,
      hybrid: fc.fitCar.hybrid, color: a.listing.exteriorColor ?? c.color ?? null, plant: null,
      vinOk: a.vinCheck ? a.vinCheck.ok : null, decodedTrim: a.decoded ? [a.decoded.model, a.decoded.trim].filter(Boolean).join(" ") || null : null,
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
    page: pageText || o.page?.links.length ? readPage(pageText, o.page?.links ?? []) : null,
    photos,
    alternatives: o.alternatives ?? [],
    buyerState: o.zip ? zipToState(o.zip) : null,
    gaps: [
      ...(o.page?.error ? [`The listing's page couldn't be read (${o.page.error}).`] : []),
      ...(o.page?.photos.length && !photos ? ["The photos weren't read this time (the free photo AI was busy or out of time)."] : []),
      ...(note ? [note] : []),
    ],
    now,
  });
  const problems = reportProblems(report, { history: !!fc.history?.stints.length });
  if (problems.length) console.error("buyer report", key.slice(0, 80), problems.join("; "));
  return { result: { ...result, report: { call: report.call } }, report };
}
