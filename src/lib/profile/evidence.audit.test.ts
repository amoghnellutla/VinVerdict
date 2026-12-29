/** The owner's profile, evidence rows of its test table: copies, blanks, late bad news, corrections, input order. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bucketOf, evidenceOf, groupEvents, independentOrigins, observation, snapshotOf, standing, type Observation } from "./evidence";
import { auditCar, NOW, OTHER, report, SEEN, V } from "./fixtures/audit-cars";
import { NATIONWIDE_SEDAN as P } from "./policy";

const all = (r = auditCar(), i = {}) => evidenceOf(r, { now: NOW, ...i }).observations;
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const section = (o: object) => ({ provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section", ...o });

describe("duplicate reports", () => {
  const url = (k: number) => `https://site-${k}.example/car/${k}`;
  const copies = [1, 2, 3].map((k) => auditCar({ id: k, url: url(k), facts: null, car: { history: section({ accidents: 0, title: "clean" }) } }));
  it("one AutoCheck record on three sites is one source and one event", () => {
    const os = all(copies[0], { twins: copies.slice(1) });
    expect(os.filter((o) => o.field === "accidents")).toHaveLength(3);
    expect(independentOrigins(os, "accidents")).toEqual(["autocheck"]);
    expect(groupEvents(os).filter((g) => g.field === "accidents")).toHaveLength(1);
  });
  it("the ad quoting the same record adds none; another provider does", () => {
    const quoted = auditCar({ id: 4, url: url(4), facts: null, car: { history: { ...section({ accidents: 0 }), channel: "ad-text" } } });
    expect(independentOrigins(all(copies[0], { twins: [quoted] }), "accidents")).toEqual(["autocheck"]);
    expect(independentOrigins(all(quoted), "accidents")).toEqual([]);
    const carfax = auditCar({ id: 5, url: url(5), facts: null, car: { history: { ...section({ accidents: 0 }), provider: "Carfax" } } });
    expect(independentOrigins(all(copies[0], { twins: [carfax] }), "accidents")).toEqual(["autocheck", "carfax"]);
  });
});

describe("bad news and later reads", () => {
  const hurt = all(auditCar({ facts: report({ accidents: 1, asOf: "2026-12-01" }, { damageNone: undefined }) }));
  const bad = hurt.find((o) => o.field === "accidents" && o.adverse)!;
  it("a newer blank read doesn't take it away", () => {
    const blank = observation({ id: "accidents:blank", field: "accidents", value: null, origin: "AutoCheck", vin: V, scope: "vehicle", observedAt: SEEN, retrieval: "empty" });
    expect(standing([...hurt, blank], "accidents")).toMatchObject({ adverse: [{ hash: bad.hash }], clear: [] });
  });
  it("a newer clean report doesn't either: records disagree, the bad news stands", () => {
    const s = standing([...all(), ...hurt], "accidents");
    expect(s.adverse.map((o) => o.hash)).toContain(bad.hash);
    expect(s.clear.length).toBe(1);
  });
  it("late bad news counts from the moment it's read, however old the record is", () => {
    const before = all();
    expect(standing(before, "accidents").adverse).toEqual([]);
    expect(standing(all(auditCar(), { kept: hurt }), "accidents").adverse).toHaveLength(1);
    expect(snapshotOf(before, P, NOW)).not.toBe(snapshotOf(all(auditCar(), { kept: hurt }), P, NOW));
  });

  const fix = (o: Partial<Observation> = {}) => observation({ id: "accidents:autocheck:fixed", field: "accidents", value: 0, origin: "AutoCheck", vin: V, scope: "vehicle", observedAt: SEEN, effectiveAt: "2026-12-26", replaces: bad.hash, words: "Accident of 03/2021 removed: reported to the wrong VIN", ...o });
  it("a correction by the same record maker that names it does", () => {
    const s = standing([...hurt, fix()], "accidents");
    expect(s.adverse).toEqual([]);
    expect(s.corrected).toMatchObject([{ was: { hash: bad.hash }, by: { value: 0 } }]);
  });
  it.each<[string, Partial<Observation>]>([
    ["from the seller", { origin: "The ad", scope: "offer" }], ["from another provider", { origin: "Carfax" }], ["from VinVerdict itself", { origin: "VinVerdict" }], ["about another VIN", { vin: OTHER }], ["without a VIN", { vin: null }],
    ["older than what it corrects", { effectiveAt: "2026-11-01" }], ["without its own date", { effectiveAt: null }], ["without its words", { words: null }], ["that couldn't be read", { value: null, retrieval: "failed" }], ["of something not on file", { replaces: "0".repeat(32) }],
  ])("a correction %s doesn't", (_, o) => {
    const s = standing([...hurt, fix(o)], "accidents");
    expect(s.adverse.map((x) => x.hash)).toContain(bad.hash);
    expect(s.refused).toHaveLength(1);
  });
});

describe("the snapshot code", () => {
  const base = all();
  const code = snapshotOf(base, P, NOW);
  it("doesn't change with the order things were read in, or when the same fact is read again", () => {
    const shuffled = [...base].map((o, k) => [((k + 1) * 7919) % 104_729, o] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    expect(snapshotOf(shuffled, P, NOW)).toBe(code);
    expect(snapshotOf([...base].reverse(), P, NOW)).toBe(code);
    const twins = [auditCar({ id: 2, url: "https://b.example/2" }), auditCar({ id: 3, url: "https://c.example/3", price: 9_100 })];
    expect(evidenceOf(auditCar(), { now: NOW, twins }).observations).toEqual(evidenceOf(auditCar(), { now: NOW, twins: [...twins].reverse() }).observations);
    expect(snapshotOf(all(auditCar({ lastSeen: "2026-12-27T13:00:00.000Z" })), P, NOW)).toBe(code);
  });
  it.each<[string, Parameters<typeof auditCar>[0]]>([
    ["the price", { price: 9_001 }], ["the miles", { car: { miles: 80_001 } }], ["the title", { facts: report({ title: "branded" }) }], ["the report's date", { facts: report({ asOf: "2026-12-21" }) }], ["an owner more", { facts: report({}, { previousOwners: 3 }) }],
  ])("changes with %s", (_, o) => expect(snapshotOf(all(auditCar(o)), P, NOW)).not.toBe(code));
  it("changes when a fact goes stale and when the policy's version does", () => {
    expect(snapshotOf(base, P, later(1))).not.toBe(code);
    expect(snapshotOf(base, { ...P, version: 2 }, NOW)).not.toBe(code);
    expect(snapshotOf(base, null, NOW)).not.toBe(code);
  });
});

describe("the evidence table (file only: it hasn't been run)", () => {
  const sql = readFileSync("supabase/migrations/20261228c_evidence.sql", "utf8");
  const code = sql.replace(/^\s*--.*$/gm, "");
  it("can only be added to, by its owner's key, and read by its owner", () => {
    expect(code).toMatch(/enable row level security/);
    expect(code).toMatch(/revoke insert, update, delete, truncate on public\.profile_evidence from authenticated/);
    expect(code).toMatch(/before update on public\.profile_evidence/);
    expect(code).not.toMatch(/\b(?:delete from|update public|drop table|truncate table)\b/i);
    const fns = code.split(/create or replace function /).slice(1);
    expect(fns).toHaveLength(4);
    for (const f of fns) expect(f).toMatch(/set search_path = ''/);
    // Both key functions look up the owner from the key and use nothing the caller says about it.
    for (const f of fns.slice(1)) {
      expect(f).toMatch(/security definer/);
      expect(f).toMatch(/from public\.collector_keys/);
      expect(f).toMatch(/[er]\.user_id = owner/);
    }
    expect(code).not.toMatch(/p_user/);
  });
});

describe("how old a record is", () => {
  it("good news runs out, bad news never does", () => {
    const at = (value: number, days: number) => { const o = observation({ id: "a", field: "accidents", value, origin: "AutoCheck", vin: V, scope: "vehicle", adverse: value > 0, observedAt: SEEN, effectiveAt: "2026-12-20" }); return bucketOf(o, later(days)); };
    expect([at(0, 0), at(0, 60)]).toEqual(["fresh", "expired"]);
    expect([at(2, 0), at(2, 4_000)]).toEqual(["always", "always"]);
  });
});
