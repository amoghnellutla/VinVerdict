/** Made-up cars for the evidence and audit tests. Test-only: nothing in the app imports it. */
import type { HistoryFacts } from "@/lib/evidence/history-facts";
import { VIN_MATCH_TEXT, type Reviewed } from "@/lib/searches/review";
import { synthVin } from "@/lib/searches/replay/harness";

export const NOW = new Date("2026-12-27T17:00:00Z");
export const SEEN = "2026-12-27T12:00:00.000Z";
export const V = synthVin(41), OTHER = synthVin(42);

/** A whole AutoCheck report the way lib/evidence/history-detail reads one, all good. */
export const report = (o: object = {}, detail: object = {}): HistoryFacts => ({
  accidents: 0, title: "clean", use: ["personal"], provider: "AutoCheck", asOf: "2026-12-20", channel: "owner-paste", vin: V, seenAt: SEEN, ...o,
  detail: { rows: 12, previousOwners: 2, totalOwners: 3, auctions: [], lien: { state: "none", date: "2026-12-20" }, damageNone: true, service: [{ date: "2026-10-01", miles: 78_000, items: ["oil", "brake fluid"] }], openRecalls: 0, ...detail },
} as unknown as HistoryFacts);

const DAY0 = "2026-12-20T12:00:00.000Z";
type Over = Partial<Omit<Reviewed, "car" | "track">> & { car?: object; facts?: HistoryFacts | null; track?: object };
/** A 2016 Corolla at a dealer that every gate's evidence is on file for, unless told otherwise. */
export function auditCar({ car, facts, track, ...o }: Over = {}): Reviewed {
  const vin = o.vin === undefined ? V : o.vin;
  return {
    id: 1, searchId: 1, url: "https://dealer-one.example/used/1", source: "dealer", price: 9_000, cost: 9_000, vin, flags: [{ level: "good", text: VIN_MATCH_TEXT }], stop: false, titleRisk: false, maybeSold: false, isNew: false,
    alsoOn: [], research: null, tier: null, typical: null, below: null, perYear: null, drop: null, prices: [], firstSeen: DAY0, lastSeen: SEEN, checkedAt: NOW.toISOString(), vinStatus: "decoded",
    track: facts === null ? null : { status: "new", note: null, at: SEEN, reports: [{ id: "a", label: "Report you attached", at: SEEN, vin: V, facts: facts ?? report() }], ...track },
    buyer: { rev: "nationwide-sedan@1", spec: { body: { kind: "sedan", source: "nhtsa" }, gearbox: { kinds: ["automatic"], from: "vin" }, mpg: { low: 32, high: 32, ids: [36_401] }, hybrid: "none" }, vin: { year: 2016, clean: true, note: "" } },
    ...o,
    car: { id: "1", source: "marketcheck", vin, year: 2016, make: "Toyota", model: "Corolla", hybrid: false, trim: "LE", miles: 80_000, seller: "dealer", feesIncluded: true, dealer: "Dealer One", accident: null, cleanTitle: null, city: "Trenton", state: "NJ", ...car },
  } as unknown as Reviewed;
}
