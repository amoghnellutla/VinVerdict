import { describe, expect, it } from "vitest";
import { evidenceOf, observation, type Observation } from "./evidence";
import { auditCar, NOW, OTHER, report, SEEN, V } from "./fixtures/audit-cars";
import { independentCheck } from "./independent";
import { NATIONWIDE_SEDAN as P } from "./policy";
import { reviewEvidence, skeptic, type SkepticInput } from "./reviewers";

const DEEP = observation({ id: "deep", field: "deep-check", value: "buy", origin: "VinVerdict", scope: "offer", offer: "k", vin: V, observedAt: SEEN });
const all = (o: Parameters<typeof auditCar>[0] = {}, more: Observation[] = []) => evidenceOf(auditCar(o), { now: NOW, kept: [DEEP, ...more] }).observations;
const kinds = (os: Observation[]) => reviewEvidence(os, V, NOW).issues.map((i) => `${i.kind}:${i.field}`);
const ask = (os: Observation[], o: Partial<SkepticInput> = {}) => skeptic({ vin: V, evidence: os, policy: P, now: NOW, delivered: { low: 9_800, high: 10_400 }, mpg: 32, alternatives: [], ...o });
const rec = (o: Partial<Observation> & Pick<Observation, "field" | "value">) => observation({ id: `${o.field}:x`, origin: "Carfax", vin: V, scope: "vehicle", observedAt: SEEN, effectiveAt: "2026-12-20", ...o });

describe("the evidence reviewer", () => {
  it("nothing to say about a car with good records, but our own check isn't a source", () => {
    expect(kinds(all())).toEqual(["circular:deep-check"]);
  });
  it("another VIN's record isn't used, for good or for bad", () => {
    const other = rec({ field: "accidents", value: "at least 1", adverse: true, vin: OTHER });
    const r = reviewEvidence(all({}, [other]), V, NOW);
    expect(r.issues).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "wrong-vin", field: "accidents" })]));
    expect(r.usable.some((o) => o.hash === other.hash)).toBe(false);
  });
  it("says stale, undated, future, unread, a disagreement and a claim only the seller makes", () => {
    expect(kinds(all({ facts: report({ asOf: "2026-08-01" }) }))).toEqual(expect.arrayContaining(["stale:accidents", "stale:title"]));
    expect(kinds(all({ facts: report({ asOf: null }) }))).toContain("undated:title");
    expect(kinds(all({ facts: report({ asOf: "2027-08-01" }) }))).toContain("future:title");
    expect(kinds(all({}, [rec({ field: "title", value: null, retrieval: "blocked" })]))).toContain("unread:title");
    expect(kinds(all({}, [rec({ field: "accidents", value: "damage reported", adverse: true })]))).toContain("contradiction:accidents");
    expect(kinds(all({ facts: null, car: { cleanTitle: true } }))).toContain("seller-only:title");
  });
  it("the ad quoting a report is the ad's word", () => {
    const os = all({ facts: null, car: { history: { accidents: 0, title: "clean", provider: "Carfax", asOf: "2026-12-20", channel: "ad-text" } } });
    expect(kinds(os)).toEqual(expect.arrayContaining(["circular:accidents", "seller-only:accidents"]));
    expect(reviewEvidence(os, V, NOW).origins.accidents).toBe(0);
  });
});

describe("the skeptical reviewer", () => {
  it("the strongest recorded fact first, a record before a seller's word, each with what would disprove it", () => {
    const c = ask(all({ facts: report({ accidents: 1, title: "branded" }) }));
    expect(c.reject).toMatchObject({ field: "title", evidence: ["title:autocheck:2026-12-20"] });
    expect(c.reject!.disproof).toMatch(/same record maker/i);
    expect(c.also.map((r) => r.field)).toContain("accidents");
    const claim = observation({ id: "title:ad", field: "title", value: "branded", origin: "The ad", scope: "offer", adverse: true, observedAt: SEEN });
    expect(ask(all({ facts: report({ accidents: 1 }) }, [claim])).reject!.field).toBe("accidents");
  });
  it("something nobody recorded is a question, never a reason to say no", () => {
    const c = ask(all({ facts: null }));
    expect(c.reject).toBeNull();
    expect(c.doubt).toMatchObject({ field: "title" });
  });
  it("over the policy's owners is a reason; at the limit it isn't", () => {
    expect(ask(all({ facts: report({}, { previousOwners: 4, totalOwners: 5 }) })).reject).toMatchObject({ field: "owners" });
    expect(ask(all({ facts: report({}, { previousOwners: 3, totalOwners: 4 }) })).reject).toBeNull();
  });
  it("the overlooked car surely costs less, burns no more and has nothing against it", () => {
    const alt = { id: "b", name: "2017 Honda Civic", delivered: { low: 8_000, high: 9_000 }, mpg: 33, clean: true };
    expect(ask(all(), { alternatives: [alt] }).alternative).toMatchObject({ id: "b" });
    for (const o of [{ clean: false }, { mpg: 30 }, { mpg: null }, { delivered: { low: 8_000, high: null } }, { delivered: { low: 8_000, high: 9_900 } }]) expect(ask(all(), { alternatives: [{ ...alt, ...o }] }).alternative).toBeNull();
  });
  it("has no place to be told the recommendation", () => {
    const i: SkepticInput = { vin: V, evidence: all(), policy: P, now: NOW, delivered: null, mpg: null, alternatives: [] };
    // @ts-expect-error a decision's outcome doesn't fit its input
    const told: SkepticInput = { ...i, outcome: "best" };
    expect(skeptic(told)).toEqual(skeptic(i));
    // And our own conclusion, slipped in as evidence, changes nothing.
    const against = observation({ ...DEEP, id: "deep2", value: "skip", adverse: true });
    expect(skeptic({ ...i, evidence: [...i.evidence, against] })).toEqual(skeptic(i));
  });
});

describe("the audit's own check", () => {
  const check = (os: Observation[]) => independentCheck(os, P, { vin: V, now: NOW });
  it("a car with every record on file passes; with none it's still being checked", () => {
    expect(check(all())).toEqual({ outcome: "best", against: [], split: [], missing: [] });
    const bare = check(all({ facts: null }));
    expect(bare.outcome).toBe("checking");
    expect(bare.missing.map((m) => m.field)).toEqual(expect.arrayContaining(["title", "accidents", "owners", "use", "auction", "service", "recalls"]));
  });
  it.each<[string, Parameters<typeof auditCar>[0], string]>([
    ["an accident", { facts: report({ accidents: 1 }) }, "accidents"], ["damage on a date", { facts: report({}, { damageNone: undefined, damageDates: ["2020-01-02"] }) }, "accidents"], ["a branded title", { facts: report({ title: "branded" }) }, "title"],
    ["a total loss", { facts: report({ totalLoss: true }) }, "title"], ["four previous owners", { facts: report({}, { previousOwners: 4, totalOwners: 5 }) }, "owners"], ["rental use", { facts: report({ use: ["rental"] }) }, "use"],
    ["fleet use", { facts: report({}, { uses: ["corporate_fleet"] }) }, "use"], ["an auction sale", { facts: report({}, { auctions: [{ date: "2022-01-01", sold: true }] }) }, "auction"], ["a service gap", { facts: report({}, { serviceGap: "declined the 60,000 mile service" }) }, "service"],
  ])("%s puts it out", (_, o, field) => expect(check(all(o))).toMatchObject({ outcome: "excluded", against: [{ field }] }));
  it.each<[string, Parameters<typeof auditCar>[0], string]>([
    ["a stale report", { facts: report({ asOf: "2026-11-20" }) }, "accidents"], ["no word on damage", { facts: report({}, { damageNone: undefined }) }, "accidents"], ["a summary only", { facts: report({}, { rows: 1 }) }, "auction"],
    ["a loan still open", { facts: report({}, { lien: { state: "reported", date: "2024-01-01" } }) }, "lien"], ["an open recall", { facts: report({}, { openRecalls: 1 }) }, "recalls"], ["miles not stated", { car: { miles: null } }, "miles"],
    ["an offer a day old", { lastSeen: "2026-12-26T16:00:00.000Z" }, "offer"], ["an auction listing, no sale", { facts: report({}, { auctions: [{ date: "2022-01-01", sold: false }] }) }, "auction"],
  ])("%s keeps it open", (_, o, field) => {
    const c = check(all(o));
    expect(c.outcome).toBe("checking");
    expect(c.missing.map((m) => m.field)).toContain(field);
  });
  it("a hybrid needs its battery test; the ad's miles under a dated reading need settling", () => {
    const buyer = { ...(auditCar() as unknown as { buyer: { spec: object } }).buyer };
    const hybrid = { buyer: { ...buyer, spec: { ...buyer.spec, hybrid: "hybrid" } } } as object;
    expect(check(all(hybrid)).missing.map((m) => m.field)).toEqual(["battery"]);
    const battery = { result: "excellent", date: "2026-12-10", underLoad: true, faultsClear: true, qualified: true };
    expect(check(all({ ...hybrid, facts: report({}, { battery }) })).outcome).toBe("best");
    expect(check(all({ ...hybrid, facts: report({}, { battery: { ...battery, underLoad: false } }) })).missing.map((m) => m.field)).toEqual(["battery"]);
    expect(check(all({ facts: report({ lastReading: { miles: 121_000, date: "2026-10-01" } }) }))).toMatchObject({ outcome: "review", split: [{ field: "odometer" }] });
  });
});
