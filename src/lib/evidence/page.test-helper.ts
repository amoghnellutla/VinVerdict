/**
 * Test helper: the result page's evidence pipeline without React (components/analyzer/Result.tsx), so tests assert
 * what the buyer reads after "Paste a screenshot or report text": the attached card (proofFromText, the same function
 * the drop box calls), the proof summary, the merged answers, the verdict's findings and the headline.
 */
import type { Analysis } from "@/lib/analyze";
import { proofFromText, type Attached } from "@/components/analyzer/CheckYourself";
import { EMPTY_REPORT, mergeAnswers } from "@/lib/history-report";
import { parseListing } from "@/lib/listing/parse";
import { checkVin } from "@/lib/vin";
import { decisionFrom, knownFrom, verdictAndValue } from "@/lib/verdict/full-check";
import { newProofs, summarizeProof } from "./combine";
import { evidenceRequests, sellerDraft } from "./requests";

/** A pasted listing checked without any outside lookup (no NHTSA, no price check). */
export function offline(text: string): Analysis {
  const listing = parseListing(text);
  return {
    text, listing, vinCheck: listing.vin ? checkVin(listing.vin) : null, decoded: null, vehicle: null, recalls: null, ratings: null,
    complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-24", fuel: null, notices: [],
  } as unknown as Analysis;
}

/** Attach texts one at a time through the drop box's path (repeats counted once), like the page does. */
export function attach(have: Attached[], ...texts: string[]): Attached[] {
  let list = have;
  for (const t of texts) {
    const card = proofFromText(t, null, "Pasted text", null);
    if (!card) continue;
    list = [...list, ...newProofs(list, [card]).added];
  }
  return list;
}

/** What the page shows for this listing with these proofs attached. */
export function page(listing: string, proofs: Attached[]) {
  const a = offline(listing);
  const known = knownFrom(a, null);
  const m: Analysis = { ...a, listing: { ...known.merged, miles: known.miles } };
  const goodVin = a.vinCheck?.ok ? a.listing.vin : null;
  const proofSum = summarizeProof(proofs, goodVin, known.merged.miles, carOf(a));
  const answers = mergeAnswers(EMPTY_REPORT, proofSum.report);
  const { result, valuation } = verdictAndValue({
    a, m, done: null, history: null, checklist: {}, phoneMatches: [], answers, proofHits: proofSum.hits,
    milesUsed: known.miles, trimUsed: known.trim, vinOnly: false, deal: null, guide: null, zip: null,
  });
  const decision = decisionFrom({ a, m, hits: result.hits, web: null, answers, checklist: {}, priced: false, valuation, dealChecked: null });
  const all = decision.findings.map((f) => `${f.title}: ${f.reason}`).join("\n");
  // What would change the verdict and the message to the seller, as the page builds them (the title record only when a report settled it).
  const requests = evidenceRequests({
    findings: decision.findings,
    received: answers.title !== "unknown" ? [{ request: "title", kind: "title-record", source: proofSum.from.title ?? "Your history report", outcome: "supports" }] : [],
  });
  const draft = sellerDraft(requests, { car: "car", level: decision.level });
  return { decision, proofSum, answers, all, headline: decision.title, titles: decision.findings.map((f) => f.title), requests, draft };
}

/** The car being checked, as the page knows it (the decoded VIN first, then the ad). */
export function carOf(a: Analysis) {
  return { year: a.decoded?.year ?? a.listing.year ?? null, make: a.decoded?.make ?? a.listing.make ?? null, model: a.decoded?.model ?? a.listing.model ?? null };
}
