import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evidenceOf, independentOrigins, type Observation } from "./evidence";
import { auditCar, NOW, OTHER, report, V } from "./fixtures/audit-cars";
import { NATIONWIDE_SEDAN as policy } from "./policy";
import { ROLES, ROLES_NOTE, rolesFor, type RoleId, type RolesInput } from "./roles";

const seen = (r = auditCar()) => evidenceOf(r, { now: NOW }).observations;
const run = (observations: Observation[], o: Partial<RolesInput> = {}) => {
  const out = rolesFor({ vin: V, observations, policy, now: NOW, ...o });
  return (id: RoleId) => out.find((x) => x.role === id)!;
};

describe("the ten roles", () => {
  it("are ten, each with work, a check by another role, and code that's really there", () => {
    expect(ROLES.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const absent: string[] = [];
    for (const r of ROLES) {
      expect(r.challenge.by, r.name).not.toContain(r.id);
      expect(r.challenge.by.length, r.name).toBeGreaterThan(0);
      for (const ref of [...r.code, ...r.challenge.code]) {
        const [file, name] = ref.split("#");
        const code = existsSync(file) ? readFileSync(file, "utf8") : "";
        if (!new RegExp(file.endsWith(".py") ? `^def ${name}\\(` : `^export (?:const|(?:async )?function) ${name}\\b`, "m").test(code)) absent.push(ref);
      }
    }
    expect(absent).toEqual([]);
  });
  it("aren't ten sources: however many roles read one report, it's one record maker", () => {
    expect(ROLES_NOTE).toMatch(/aren't ten sources/);
    expect(independentOrigins(seen(), "title")).toEqual(["autocheck"]);
  });
});

describe("each role on one car", () => {
  it("brings its own records and passes its check when they're all there", () => {
    const by = run(seen());
    expect(by("identity").produced).toEqual(expect.arrayContaining(["vin:nhtsa", "year:nhtsa"]));
    expect(by("history").produced).toContain("title:autocheck:2026-12-20");
    expect(by("history").missing).not.toContain("title");
    expect([by("discovery"), by("identity"), by("history"), by("fraud"), by("skeptic")].map((x) => x.challenge.state)).toEqual(["held", "held", "held", "held", "held"]);
  });
  it("with nothing read, says what's missing, and no check is called passed", () => {
    const by = run(seen(auditCar({ facts: null, flags: [], buyer: undefined })));
    expect(by("history").missing).toEqual(expect.arrayContaining(["title", "accidents", "owners"]));
    for (const id of ["discovery", "identity", "history", "mechanical", "finance", "decision", "auditor"] as RoleId[]) expect(by(id).challenge.state, id).toBe("not-done");
  });
  it("a report that names another VIN fails identity's check", () => {
    const by = run([...seen(), ...seen(auditCar({ facts: report({ vin: OTHER, asOf: "2026-12-21" }) })).filter((o) => o.vin === OTHER).slice(0, 1), { ...seen()[0], id: "x", hash: "x", vin: OTHER, field: "title", scope: "vehicle", retrieval: "ok" }]);
    expect(by("identity").challenge.state).toBe("failed");
    expect(by("discovery").challenge.state).toBe("failed");
  });
  it("two workings-out of the money that differ fail finance's; one that wasn't done isn't held", () => {
    const money = { delivered: { low: 1, high: 2 }, fiveYear: null } as never;
    expect(run(seen(), { money, mismatches: [] })("finance").challenge.state).toBe("held");
    expect(run(seen(), { money, mismatches: null })("finance").challenge.state).toBe("not-done");
    expect(run(seen(), { money, mismatches: [{ field: "delivered" }] as never })("finance").challenge.state).toBe("failed");
  });
  it("a recommendation the second check doesn't share fails the decision's", () => {
    const branded = seen(auditCar({ facts: report({ title: "branded" }) }));
    expect(run(branded, { outcome: "best" })("decision").challenge).toMatchObject({ state: "failed", text: expect.stringContaining("excluded") });
    expect(run(branded, { outcome: "excluded" })("decision").challenge.state).toBe("held");
  });
  it("the auditor's own record is so many of so many; none checked isn't a good score", () => {
    expect(run(seen(), { audit: { checked: 0, wrong: 0 } })("auditor").challenge.state).toBe("not-done");
    expect(run(seen(), { audit: { checked: 30, wrong: 2 } })("auditor").challenge).toEqual({ state: "failed", text: "2 of 30 were wrong" });
  });
});
