import { describe, expect, it } from "vitest";
import type { Analysis } from "@/lib/analyze";
import { decide } from "@/lib/decision";
import { summarizeProof } from "@/lib/evidence/combine";
import { EMPTY_REPORT } from "@/lib/history-report";
import { summarizeHistory } from "@/lib/history/summary";
import { parseListing } from "@/lib/listing/parse";
import { mergeLive } from "@/lib/live/merge";
import { buildReport } from "@/lib/report/markdown";
import { shareSummary } from "@/lib/share-summary";
import { checkVin } from "@/lib/vin";
import { valueCar } from "@/lib/value/estimate";
import { buildVerdict } from "@/lib/verdict";
import { loadExample } from "@/lib/demo/examples";
import { reportInput, type ReportState } from "./report-input";

/**
 * R18: a report downloaded while the check is still running, then again when it's done. The first is a dated
 * snapshot that says what isn't in it yet; the second has the current facts. Neither carries the seller's contact
 * details or any data the page didn't show (no hidden fields in the data header). Same pipeline as report.test.ts.
 */
const NOW = new Date("2026-12-24T12:00:00Z");

function report(a: Analysis, price: { live: ReportState["live"]; history: ReportState["rawHistory"]; sources: ReportState["sources"] } | null, generated: string, short = false) {
  const live = price?.live ?? null;
  const rawHistory = price?.history ?? null;
  const history = rawHistory ? summarizeHistory(rawHistory, NOW) : null;
  const m: Analysis = { ...a, listing: mergeLive(a.listing, live) };
  const sources = price?.sources ?? null;
  const goodVin = a.vinCheck?.ok ? a.listing.vin : null;
  const proofSum = summarizeProof([], goodVin, m.listing.miles);
  const valuation = sources
    ? valueCar(sources, { price: m.listing.price, miles: m.listing.miles, sellerType: m.listing.sellerType, accident: m.listing.accident, titleStatus: m.listing.titleStatus, usage: m.listing.usage, damage: "unknown" })
    : null;
  const verdict = buildVerdict({ ...a, live, phoneMatches: [], history, report: EMPTY_REPORT, proofHits: [] }, {}, NOW);
  const decision = decide({
    hits: verdict.hits, kind: a.listing.kind, hasVin: !!goodVin, hasPrice: m.listing.price != null, decoded: !!a.decoded,
    recalls: a.recalls?.length ?? null, report: EMPTY_REPORT, checklist: {}, dealer: m.listing.sellerType === "dealer", adTitle: m.listing.titleStatus,
    listingStatesHistory: false, priced: !!sources,
    price: valuation ? { label: valuation.label, low: valuation.low, high: valuation.high, confidence: valuation.confidence, unpriced: valuation.unpriced } : null,
  });
  const md = buildReport(
    reportInput({
      generated, listingUrl: null, state: "NJ", stateSaved: false, name: "Test car", a, m, decision, hits: decision.findings, goodVin,
      make: a.decoded?.make ?? a.listing.make, live, history, rawHistory, sources, valuation, milesUsed: m.listing.miles, recordedAt: null,
      answers: EMPTY_REPORT, proofSum, proofs: [], checklist: {}, replies: "", replyHits: [], knownIssues: [], phrase: "maple jasmine jungle",
      selling: false, parts: {},
    }),
    { short },
  );
  return { md, decision, m };
}

const header = (md: string) => md.slice(4, md.indexOf("\n---\n", 4));
const field = (md: string, k: string) => header(md).match(new RegExp(`^${k}: (.*)$`, "m"))?.[1];
const HEADER_KEYS = ["report", "report_kind", "report_format", "generated", "car", "vin", "asking_price_usd", "dealer_fee_usd", "miles", "seller", "verdict", "verdict_level", "serious_warnings", "things_to_check", "estimated_fair_price_usd", "out_the_door_usd", "listing_url", "open_items"];

describe("R18: export mid-check, then after the check", () => {
  it("the first file is dated and says the price isn't in it; the second has the price and fewer open items", async () => {
    const d = await loadExample("camry");
    const partial = report(d.analysis, null, "2026-12-24").md;
    const done = report(d.analysis, d.price, "2026-12-24").md;
    // Dated.
    for (const md of [partial, done]) {
      expect(field(md, "generated")).toBe("2026-12-24");
      expect(md).toContain("- **Made:** 2026-12-24 with VinVerdict");
    }
    // The partial snapshot: no estimate, says so, and lists the price check as still to do.
    expect(field(partial, "estimated_fair_price_usd")).toBe("null");
    expect(partial).toContain("- [ ] Run the price check");
    expect(partial).toMatch(/not priced/i);
    expect(partial).not.toContain("- [x] Price check run");
    expect(partial).not.toMatch(/\*\*Estimated fair price:\*\*/);
    // After the check: the current facts.
    expect(field(done, "estimated_fair_price_usd")).toMatch(/^\[\d+, \d+\]$/);
    expect(done).toContain("- [x] Price check run (section 5)");
    expect(Number(field(done, "open_items"))).toBeLessThan(Number(field(partial, "open_items")));
    // The same car in both: nothing from the price data changes what car it is.
    for (const k of ["vin", "car", "asking_price_usd", "miles"]) expect(field(done, k), k).toBe(field(partial, k));
  });

  it("no hidden fields: the data header has exactly the documented keys, in both files and both lengths", async () => {
    const d = await loadExample("camry");
    for (const price of [null, d.price]) {
      for (const short of [false, true]) {
        const md = report(d.analysis, price, "2026-12-24", short).md;
        expect(header(md).split("\n").map((l) => l.split(":")[0])).toEqual(HEADER_KEYS);
      }
    }
  });
});

describe("R18: private text stays out of every export", () => {
  // Synthetic seller details (none real).
  const PRIVATE = { email: "dana.example@example.com", phone: "(609) 555-0142", phone2: "609.555.0199" };
  const text = `2019 Honda Accord LX, 92,101 miles, $14,850. VIN 1HGCV1F13KA000000. Private seller. Clean title in my name.
Text me at ${PRIVATE.phone} or ${PRIVATE.phone2}, or email ${PRIVATE.email}. Bring a mechanic.`;
  const listing = parseListing(text);
  const a = { text, listing, vinCheck: listing.vin ? checkVin(listing.vin) : null, decoded: null, vehicle: null, recalls: null, ratings: null, complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-24", fuel: null, notices: [] } as unknown as Analysis;

  it("the Markdown report (full and short) has no email or phone number anywhere, and says how many it removed", () => {
    for (const short of [false, true]) {
      const { md } = report(a, null, "2026-12-24", short);
      for (const p of Object.values(PRIVATE)) expect(md, `${short ? "short" : "full"}: ${p}`).not.toContain(p);
      expect(md).not.toMatch(/555[\s.-]?01(42|99)/);
      expect(md).toMatch(/phone numbers or emails removed/);
    }
  });

  it("the share summary carries the car, the verdict and the open items, never the ad's words or contacts", () => {
    const { decision, m } = report(a, null, "2026-12-24");
    const s = shareSummary({ name: "2019 Honda Accord LX", price: m.listing.price, miles: m.listing.miles, vin: listing.vin }, decision);
    for (const p of Object.values(PRIVATE)) expect(s).not.toContain(p);
    expect(s).not.toContain("Bring a mechanic");
    expect(s).toMatch(/^VinVerdict check: 2019 Honda Accord LX \(\$14,850, 92,101 miles\)/);
  });
});
