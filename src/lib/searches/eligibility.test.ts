/**
 * The shared eligibility rule (lib/searches/eligibility), the Best so far spec's release matrix at its lowest layer
 * (2026-12-24): what each history phrase means, conflicts in either order, one provider counted once, freshness,
 * mandatory evidence, and the fixes found while re-checking (a scam repost's price, a listing's word against its summary).
 */
import { describe, expect, it } from "vitest";
import { readHistoryFacts } from "@/lib/evidence/history-facts";
import { boardGroups } from "./best";
import { accidentEvidence, decide as decideFor, type DecideContext } from "./eligibility";
import { allDeep, deepOk, withReport } from "./fixtures/deep-ok";
import { oneLimitPreview, type SearchInput } from "./match";
import type { Reviewed } from "./review";

const NOW = new Date("2026-12-24T18:00:00Z");
const at = "2026-12-24T12:00:00Z";
/** The rules under test here come before the last gate, the deep check: every car has a complete one (lib/searches/deep-complete). */
const decide = (r: Reviewed, ctx: DecideContext) => decideFor(r, { deep: deepOk(r, ctx.now!), ...ctx });
const V = (id: number) => `TSTVN0000000000${String(id).padStart(2, "0")}`;
const VIN_OK = { level: "good" as const, text: "The VIN matches the ad (NHTSA)" };
/** A car with everything a pick needs (his own clean history check), unless `o` takes something away. */
const bare = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, url: `https://d${id}.example.com/car`, vin: V(id), price: 12_000, cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [VIN_OK], typical: 12_800, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(),
    track: { status: null, quote: null, note: "", at: "2026-12-20T12:00:00Z", history: "clean" },
    ...o,
    car: { vin: V(id), year: 2015, make: "Toyota", model: "Camry", miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const car = (...a: Parameters<typeof bare>) => withReport(bare(...a));
/** A marketplace's own history section, as the collector captures it (`channel`). */
const summary = (t: string) => ({ ...readHistoryFacts(t), channel: "history-section" as const });

describe("what each history phrase means", () => {
  it.each([
    ["No accidents reported. AutoCheck 12/01/2026", { accidents: 0 }],
    ["0 accidents", { accidents: 0 }],
    ["4 Accidents\nAutoCheck 10/24/2026", { accidents: 4 }],
    ["At least 1 accident or damage reported", { accidents: null }],
    ["Accident or damage reported", { damageReported: true }],
  ])("%s", (t, want) => expect(summary(t)).toMatchObject(want));

  it("'No structural damage reported' is about structure only: it never clears accidents", () => {
    const f = summary("No structural damage reported");
    expect(f.structuralNone).toBe(true);
    expect(f.accidents).toBeUndefined();
    expect(accidentEvidence([car(1, { track: null, car: { history: f } })], { now: NOW }).state).toBe("unknown");
  });

  it("a clean title alone says nothing about accidents", () => {
    const d = decide(car(1, { track: null, car: { history: summary("Clean title. Vehicle history data provided by AutoCheck on 12/01/2026") } }), { now: NOW });
    expect(d.title.state).toBe("summary");
    expect(d.accident.state).toBe("unknown");
    expect(d.outcome).toBe("checking");
  });
});

describe("conflicts, sources and freshness", () => {
  it("a positive and an independent zero conflict in either order; there is no majority vote", () => {
    const bad = { history: summary("2 accidents reported. Carfax 12/10/2026") };
    for (const order of [["2026-12-01", "2026-12-20"], ["2026-12-20", "2026-12-01"]]) {
      const r = car(1, { track: { status: null, quote: null, note: "", at: `${order[0]}T12:00:00Z`, history: "clean" }, car: { ...bad, history: { ...bad.history, asOf: order[1] } } });
      const e = accidentEvidence([r], { now: NOW });
      expect(e.state).toBe("conflict");
      expect(decide(r, { now: NOW }).outcome).toBe("review");
    }
  });

  it("a listing's own 'accident reported' against its summary's zero is a conflict, not a clear", () => {
    const r = car(1, { track: null, car: { accident: "reported", history: { ...summary("No accidents reported"), provider: "AutoCheck" as const, asOf: "2026-12-01" } } });
    expect(accidentEvidence([r], { now: NOW }).state).toBe("conflict");
    expect(decide(r, { now: NOW }).outcome).toBe("review");
  });

  it("two sites printing one provider's summary count once", () => {
    const h = summary("1 accident reported. AutoCheck 11/02/2026");
    const a = car(1, { track: null, car: { history: h } });
    const b = car(2, { track: null, vin: V(1), url: "https://other.example.com/x", car: { vin: V(1), history: h } });
    const e = accidentEvidence([a, b], { now: NOW });
    expect(e.state).toBe("reported");
    expect(e.sources).toHaveLength(1);
  });

  it("a zero older than 30 days is stale: the car waits for a fresh check", () => {
    const r = car(1, { track: { status: null, quote: null, note: "", at: "2026-10-01T12:00:00Z", history: "clean" } });
    expect(accidentEvidence([r], { now: NOW }).state).toBe("stale");
    expect(decide(r, { now: NOW }).outcome).toBe("checking");
  });

  it("other VINs never lend their history to this car", () => {
    const subject = car(1, { track: null });
    const other = car(2, { car: { history: summary("No accidents reported. Carfax 12/20/2026") } });
    expect(decide(subject, { now: NOW, twins: [other] }).accident.state).toBe("unknown");
  });
});

describe("mandatory evidence", () => {
  it("the full set is Best; each missing piece keeps it Checking with the missing piece named", () => {
    expect(decide(car(1), { now: NOW }).outcome).toBe("best");
    for (const [name, o] of [
      ["miles blank", { car: { miles: null } }],
      ["no VIN", { vin: null, car: { vin: null } }],
      ["VIN not matched", { flags: [] }],
      ["no typical price", { typical: null }],
      ["fees unknown", { car: { feesIncluded: false, fee: null } }],
    ] as const) {
      const d = decide(car(1, o as Partial<Omit<Reviewed, "car">> & { car?: object }), { now: NOW });
      expect(d.outcome, name).toBe("checking");
      expect(d.reason, name).not.toBe("");
    }
  });

  it("zero miles, or miles only in the description, is not a reading the board trusts", () => {
    expect(decide(car(1, { car: { miles: 0 } }), { now: NOW }).outcome).toBe("checking");
  });

  it("a $2,000 price drop alone never promotes a car with its history unknown", () => {
    const r = car(1, { track: null, price: 10_000, below: 2_800, tier: "great" });
    const d = decide(r, { now: NOW });
    expect(d.outcome).toBe("checking");
    expect(d.accident.state).toBe("unknown");
  });

  it("no pick at all: the board says so with real counts and the most common next actions", () => {
    const items = [{ search: { id: 1, name: "Camry" }, reviewed: [car(1, { track: null }), car(2, { track: null }), car(3, { stop: true })] }];
    const g = boardGroups(items, allDeep(NOW), { now: NOW });
    expect(g.counts).toMatchObject({ best: 0, checking: 2, excluded: 1 });
    expect(g.topMissing[0].n).toBe(2);
  });
});

describe("fixes found while re-checking (2026-12-24)", () => {
  it("a scam repost of the same VIN at a lower price doesn't knock the real listing off the board", () => {
    const real = car(1, { price: 14_800, car: { dealer: "Good Motors" } });
    const scam = car(2, { vin: V(1), url: "https://scam.example.com/x", price: 11_900, stop: true, track: null, car: { vin: V(1) } });
    expect(decide(real, { now: NOW, twins: [scam] }).outcome).toBe("best");
    // Another dealer offering the same VIN $2,900 apart is a question about the car itself.
    const other = car(3, { vin: V(1), url: "https://other.example.com/x", price: 11_900, track: null, car: { vin: V(1), dealer: "Other Cars" } });
    const d = decide(real, { now: NOW, twins: [other] });
    expect(d.outcome).toBe("review");
    expect(d.reason).toBe("Listed by different sellers: $11,900 to $14,800 before tax, each with its own fees ($2,900 apart)");
    // The same dealer's price $1,100 apart on two sites isn't settled: ask which one is the cash price (release review:
    // no blanket same-seller exception).
    const sameDealer = car(4, { vin: V(1), url: "https://cars.example.com/x", price: 13_700, track: null, car: { vin: V(1), dealer: "Good Motors LLC" } });
    const s2 = decide(real, { now: NOW, twins: [sameDealer] });
    expect(s2).toMatchObject({ outcome: "checking", code: "price-unsettled" });
    expect(s2.concerns).toContain("Two prices before tax, each with its own fees: $13,700 and $14,800 ($1,100 apart)");
  });

  it("never offers to raise a limit for a car with an accident reported", () => {
    const s: SearchInput = { name: "Camry", make: "Toyota", model: "Camry", hybrid: false, minYear: 2013, maxYear: 2020, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: null };
    const c = { year: 2015, make: "Toyota", model: "Camry", price: 15_400, miles: 90_000, accident: "reported" } as Parameters<typeof oneLimitPreview>[0];
    expect(oneLimitPreview(c, s, NOW)).toBeNull();
    expect(oneLimitPreview({ ...c, accident: null }, s, NOW)).not.toBeNull();
  });

  it("his pasted report counts only for its own VIN", () => {
    const rep = { facts: summary("3 accidents reported. Carfax 12/22/2026"), at, label: "your attached Carfax" };
    expect(decide(car(1, { track: { status: null, quote: null, note: "", at, reports: [{ ...rep, vin: V(1) }] } }), { now: NOW }).accident.count).toBe(3);
    expect(decide(car(1, { track: { status: null, quote: null, note: "", at, reports: [{ ...rep, vin: V(9) }] } }), { now: NOW }).accident.state).toBe("unknown");
  });
});
