import "server-only";

import { aiJson } from "@/lib/ai/client";
import { analyzeListing } from "@/lib/analyze";
import { carName } from "@/lib/deal/market";
import { redact } from "@/lib/report/redact";
import type { BuyerRules } from "@/lib/rules/rules";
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
 * 2. the owner's price check (the live listing, the VIN's listing history, similar cars), refused before any call when
 *    the free quota can't cover it or the meter can't be read, and counted with `record`;
 * 3. the decision: the free AI analyst over every fact, with code checking every claim and holding the decision to
 *    fixed limits; when the AI is busy or out of time, the code's own verdict from the same facts.
 * The rules it is checked against are the search's own price limit plus clean title and no accidents (his standing
 * rules); the page applies his saved rules again when it shows the answer.
 */

/** The rules the server checks a car against: what the search asks, clean title and no accidents. */
export const searchRules = (s: Pick<SavedSearch, "maxPrice">): BuyerRules => ({ maxAsking: s.maxPrice, cleanTitle: true, noAccidents: true, models: [], preferColor: null });

/** Under this much time left, the AI isn't asked (the request must finish inside the server's limit). */
const AI_MIN_MS = 8_000;

export async function deepCheck(
  r: Pick<Reviewed, "url" | "price" | "vin" | "car">,
  o: {
    search: Pick<SavedSearch, "maxPrice">;
    zip: string | null;
    record: (counts: Partial<Record<Provider, number>>) => Promise<void>;
    untilMs: number;
    now?: Date;
    /** Why the paid price check isn't run this time (a listing he shared when the month's quota is kept for searches). */
    noPrice?: string;
  },
): Promise<DeepResult> {
  const c = r.car;
  const text = checkText(r);
  const vin = r.vin ?? c.vin ?? null;
  const [first, p] = await Promise.all([
    analyzeListing(text),
    o.noPrice
      ? Promise.resolve({ status: "error" as const, message: o.noPrice })
      : serverPriceCheck({ vin, year: c.year ?? null, make: c.make ?? null, model: c.model ?? null, trim: c.trim ?? null, miles: c.miles ?? null, zip: o.zip, hybrid: plugIn(c) ? null : c.hybrid ?? null }, { record: o.record, strict: true }),
  ]);
  // NHTSA sometimes doesn't answer in time: one more try before the VIN is called unconfirmed.
  const a = first.listing.vin && first.vinCheck?.ok && !first.decoded ? await analyzeListing(text).catch(() => first) : first;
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
  const note = p.status === "error" ? p.message : done?.sources ? null : "The price check couldn't price it (no ZIP or the car wasn't recognized).";
  return deepFrom({
    key: listingKey(r.url), url: r.url, name: carName(c) || "This car", price: r.price, at: (o.now ?? new Date()).toISOString(), miles: c.miles ?? null,
    verdict, facts: fc.facts, answer: fc.answer, fit: fc.fitCar, priced: !!done?.sources, note,
  });
}
