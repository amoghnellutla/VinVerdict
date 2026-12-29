import { describe, expect, it } from "vitest";
import { auditLines, auditOf, cleanAudit, cleanMemo, cleanPages, cleanStep, ROOM, withNight, type AuditReport } from "./audit-report";
import { zero } from "./auditor";

const NOW = new Date("2026-12-28T07:00:00Z");
const report = (o: Partial<AuditReport> = {}): AuditReport => ({
  rev: 1, day: "2026-12-28", at: NOW.toISOString(), state: "done", policy: "nationwide-sedan@1", release: "abc", counts: zero(),
  metrics: { regions: { read: 40, of: 51, behind: 3, never: 11, worstHours: 80 }, sources: [], queue: null, quota: null, noFees: { n: 1, of: 9 }, checked: { n: 2, of: 5 }, wrongVin: { n: 0, of: 30 }, missed: { n: 0, of: 0 }, outside: { n: 0, of: 0, main: null }, reasons: [{ code: "title", n: 7 }], best: 0 },
  alarms: [], quarantine: [], skeptic: [], gaps: [], ...o,
});
const finding = (k: number) => ({ kind: "field-differs" as const, case: "pick" as const, key: `k${k}`, name: "A car", url: null, text: `${k} ${"x".repeat(230)}` });

describe("an audit that came back through the PC", () => {
  it("is kept as it was made", () => expect(cleanAudit(JSON.parse(JSON.stringify(report())))).toEqual(report()));
  it("fits its room: the least urgent findings go, and are counted", () => {
    const c = zero();
    c.findings = [{ ...finding(0), kind: "false-best" }, ...Array.from({ length: 29 }, (_, k) => finding(k + 1))];
    const got = cleanAudit(report({ counts: c, gaps: Array.from({ length: 10 }, () => "g".repeat(160)) }))!;
    expect(JSON.stringify(got).length).toBeLessThanOrEqual(ROOM);
    expect(got.counts.findings[0].kind).toBe("false-best");
    expect(got.counts.findings.length + got.counts.more).toBe(30);
  });
  it("loses anything that isn't its own: odd numbers, script addresses, unknown fields", () => {
    const c = zero();
    c.findings = [{ ...finding(1), url: "javascript:alert(1)", text: "a\u0000b" }];
    c.duplicates = { n: 9, of: 2 };
    const got = cleanAudit({ ...report({ counts: c }), extra: "x", metrics: { best: -4, noFees: { n: "5", of: 3 } } })!;
    expect(got.counts.findings[0]).toMatchObject({ url: null, text: "a b" });
    expect(got.counts.duplicates).toEqual({ n: 2, of: 2 });
    expect(got.metrics).toMatchObject({ best: 0, noFees: { n: 0, of: 3 }, regions: null });
    expect(got).not.toHaveProperty("extra");
    expect([cleanAudit(null), cleanAudit({ rev: 2 }), cleanAudit({ rev: 1, day: "yesterday", at: "x" })]).toEqual([null, null, null]);
  });
  it("a run with no word about the guard keeps none, so an older report's still counts", () => {
    expect(withNight({ a: 1 }, {})).toEqual({ a: 1 });
    expect(withNight({ a: 1 }, { guard: null })).toEqual({ a: 1, guard: null });
    expect(withNight({}, { guard: "nonsense" }).guard).not.toBeNull();
    expect(auditOf([{}, { audit: report() }])!.day).toBe("2026-12-28");
  });
  it("what's carried between requests and nights is held to its own shape", () => {
    expect(cleanStep({ day: "2026-12-28", plan: [] })).toBeNull();
    expect(cleanStep({ day: "2026-12-28", plan: [{ kind: "pick", key: "V", url: "file:///c", at: null, price: 1 }], next: 99 })).toMatchObject({ next: 1, plan: [{ kind: "pick", url: null }] });
    expect(cleanMemo({ picks: [{ key: "V", at: "never" }], bad: { V: ["zz", "0a1b2c3d"] } })).toEqual({ picks: [], bad: { V: ["0a1b2c3d"] }, out: {} });
    const page = { url: "https://dealer-one.example/used/1", status: 200, title: "2016 Toyota Corolla", main: "2016 Toyota Corolla $9,000" };
    expect(cleanPages([{ ...page, at: "2026-12-20T07:00:00Z" }, { ...page, at: "2026-12-29T07:00:00Z" }, page], NOW)).toEqual([]);
  });
});

describe("its words", () => {
  it("every count has what it's out of, and nothing measured isn't a zero", () => {
    const c = zero();
    c.tallies.pick = { all: 3, planned: 3, replayed: 3, reread: 1, checked: 2, unaudited: 1, wrong: 1 };
    const lines = auditLines(report({ counts: c }));
    expect(lines[0]).toBe("Audit of 2026-12-28: 1 wrong of 2 checked");
    expect(lines[1]).toBe("Recommended cars: 3 of 3 looked at, 3 judged again, 1 held to their own page, 1 unaudited, 1 wrong");
    expect(lines.join("\n")).toContain("Missed deals: none left out earlier to measure.");
    expect(lines.join("\n")).toContain("Deep checks in line: not measured");
    expect(lines.join("\n")).toContain("No car is recommended. Most common reasons: title (7)");
  });
});
