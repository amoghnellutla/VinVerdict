/** Test-only: a found car and its context made from plain facts (../reference.ts `RawCar`), as a review would hand it to `decide()`. */
import type { HistoryDetail } from "@/lib/evidence/history-detail";
import type { HistoryFacts } from "@/lib/evidence/history-facts";
import { decide, type DecideContext, type Decision } from "@/lib/searches/eligibility";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import { VIN_MATCH_TEXT, type Reviewed } from "@/lib/searches/review";
import { NATIONWIDE_SEDAN, policyRev } from "../policy";
import type { RawCar, RawReport } from "../reference";
import type { BuyerRow } from "../spec";
import type { Money } from "../types";

export const NOW = new Date("2026-12-27T18:00:00Z");
/** A made-up VIN, so no real car is described. */
export const TEST_VIN = "TSTVN000000000001";
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const day = (days: number) => ago(days).slice(0, 10);

/** Everything the policy asks for, documented: the one that must become a pick. */
export const DOCUMENTED: RawCar = {
  year: 2015, vinYear: 2015, body: "sedan", gearbox: "automatic", mpg: [41, 41], hybrid: true, miles: 45_000, adSays: [], seller: "dealer", hoursSinceSeen: 3, feesKnown: true, value: "saves", deepCheck: true,
  reports: [{ days: 5, title: "clean", loan: "none", accidents: 0, damageFree: true, previousOwners: 1, use: "personal", whole: true, service: "every-item", battery: { result: "excellent", days: 10, proven: true }, openRecalls: 0 }],
};
export const but = (o: Partial<RawCar>): RawCar => ({ ...DOCUMENTED, ...o });
export const report = (o: Partial<RawReport>): RawReport => ({ ...DOCUMENTED.reports[0], ...o });

export function moneyOf(v: RawCar["value"]): Money | undefined {
  if (!v) return undefined;
  const at = v === "costs-more" ? 14_000 : 11_000;
  const known = { low: at, high: at };
  return {
    cash: known, delivered: known, lines: [], routes: [], cheaper: null, fiveYear: null,
    comps: v === "too-few" ? { n: 2, q1: null, median: null, range: null, asOf: day(1), basis: "asks", strong: false, text: "Only 2 similar cars" } : { n: 8, q1: 12_000, median: 13_000, q3: 14_000, range: [11_500, 15_000], asOf: day(1), basis: "asks", strong: v === "saves", text: "8 similar cars" },
  };
}

function factsOf(r: RawReport): HistoryFacts {
  const u = r.use;
  const detail: HistoryDetail = {
    ...(r.whole ? { rows: 12 } : {}), ...(r.previousOwners !== undefined ? { previousOwners: r.previousOwners } : {}), ...(r.totalOwners !== undefined ? { totalOwners: r.totalOwners } : {}),
    ...(u === "rental" || u === "rideshare" || u === "government" ? { uses: [u] } : u === "fleet" ? { uses: ["corporate_fleet"] } : {}),
    ...(r.auction ? { auctions: [{ date: "2022-03-01", sold: r.auction === "sold" }] } : {}),
    ...(r.loan ? { lien: { state: r.loan === "owed" ? "reported" : r.loan, date: null } } : {}), ...(r.damageFree ? { damageNone: true } : {}),
    ...(r.service === "declined" ? { serviceGap: "service declined" } : r.service ? { service: (r.service === "some" ? [10_000] : [10_000, 20_000, 30_000, 40_000]).map((miles) => ({ date: `20${16 + miles / 10_000}-05-01`, miles, items: ["oil" as const] })) } : {}),
    ...(r.battery ? { battery: { result: r.battery.result, date: day(r.battery.days), underLoad: r.battery.proven, faultsClear: r.battery.proven, qualified: r.battery.proven } } : {}),
    ...(r.openRecalls !== undefined ? { openRecalls: r.openRecalls } : {}),
  };
  return {
    provider: "Carfax", asOf: r.days === null ? null : day(r.days), ...(r.title ? { title: r.title } : {}), ...(r.accidents !== undefined ? { accidents: r.accidents } : {}),
    ...(u === "personal" || u === "commercial" || u === "taxi" ? { use: [u] } : {}), firstTitled: { date: "2015-02-01", miles: 10 }, detail,
  };
}

const AD = { manual: "Clean car with a 6-speed manual transmission", damage: "Runs great, minor damage on the rear bumper", accident: "" };

/** The row and its context. `more`: anything a case needs that the plain facts don't say. */
export function built(c: RawCar, more: { row?: Partial<Omit<Reviewed, "car">>; car?: Partial<Reviewed["car"]>; buyer?: Partial<BuyerRow>; ctx?: DecideContext } = {}): { r: Reviewed; ctx: DecideContext } {
  const seen = new Date(NOW.getTime() - c.hoursSinceSeen * 3_600_000).toISOString();
  const mpg = c.mpg && { low: c.mpg[0], high: c.mpg[1], ids: [36340], open: c.mpg[0] === c.mpg[1] ? [] : ["engine"] };
  const buyer: BuyerRow = {
    rev: policyRev(NATIONWIDE_SEDAN),
    spec: {
      body: { kind: c.body === "hatchback" ? "other" : c.body, text: `Body: ${c.body}`, source: null },
      gearbox: { kinds: c.gearbox === "unknown" ? ["automatic", "manual"] : [c.gearbox], from: c.gearbox === "unknown" ? null : "vin" },
      mpg, noMpg: mpg ? null : "not-listed", hybrid: c.hybrid === "unknown" ? "unknown" : c.hybrid ? "hybrid" : "none",
    },
    vin: { year: c.vinYear, clean: true, note: "" }, money: moneyOf(c.value),
    schedule: { source: "https://example.com/schedule", items: [{ id: "oil", label: "Oil change", miles: 10_000, months: null }] }, ...more.buyer,
  };
  const adText = c.adSays.map((x) => AD[x]).filter(Boolean).join(". ") || null;
  const r = {
    id: 1, searchId: 1, url: "https://dealer1.example.com/car", vin: TEST_VIN, price: 10_500, cost: 10_500, below: 800, perYear: 4_000, stop: false, titleRisk: false, maybeSold: false, tier: null, typical: null,
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], research: null, dealerReport: null, source: "dealer", alsoOn: [], firstSeen: seen, lastSeen: seen, checkedAt: NOW.toISOString(), track: null, listing: { serious: [], accident: false }, buyer, ...more.row,
    car: { vin: TEST_VIN, year: c.year, make: "Toyota", model: "Camry", hybrid: c.hybrid === true, miles: c.miles, feesIncluded: c.feesKnown ? true : null, cleanTitle: null, accident: c.adSays.includes("accident") ? "reported" : null, seller: c.seller, adText, ...more.car },
  } as unknown as Reviewed;
  const reports = c.reports.map((x, i) => ({ facts: factsOf(x), at: ago(x.days ?? 0), label: `report ${i + 1}` }));
  // The deep check rests on this very evidence.
  const ctx: DecideContext = { now: NOW, reports, ...(c.deepCheck ? { deep: deepOk(r, ago(0.1)) } : {}), ...more.ctx };
  return { r, ctx };
}
export const judged = (...a: Parameters<typeof built>): Decision => {
  const { r, ctx } = built(...a);
  return decide(r, ctx);
};
export const gate = (d: Decision, id: string) => d.gates!.find((g) => g.id === id)!;
