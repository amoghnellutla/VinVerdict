import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bucketOf, digest, evidenceOf, groupEvents, NOT_KEPT, observation, sayOf, WORDS } from "./evidence";
import { fromRow, readEvidence, saveEvidence, toRow, type Row } from "./evidence-store";
import { auditCar, NOW, report, SEEN, V } from "./fixtures/audit-cars";

const all = (r = auditCar(), i = {}) => evidenceOf(r, { now: NOW, ...i }).observations;
const one = (os: ReturnType<typeof all>, field: string) => os.filter((o) => o.field === field);

describe("observations from a stored car", () => {
  it("one per fact, each with who made it, its own date and when it was read", () => {
    const os = all();
    expect(one(os, "accidents")).toMatchObject([{ id: "accidents:autocheck:2026-12-20", value: 0, origin: "AutoCheck", vin: V, scope: "vehicle", effectiveAt: "2026-12-20", observedAt: SEEN, adverse: false }]);
    expect(one(os, "title")[0]).toMatchObject({ value: "clean", origin: "AutoCheck" });
    expect(one(os, "owners").map((o) => [o.value, o.unit])).toEqual(expect.arrayContaining([[2, "previous owners"], [3, "owners in all"]]));
    expect(one(os, "mpg")[0]).toMatchObject({ value: 32, origin: "EPA", scope: "model" });
    expect(one(os, "offer")[0]).toMatchObject({ value: 9_000, unit: "USD", scope: "offer", id: `offer:${SEEN}` });
    for (const o of os) expect(o.hash).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(os.map((o) => o.id)).size).toBe(os.length);
  });
  it("says older readings weren't kept, until they are", () => {
    expect(evidenceOf(auditCar(), { now: NOW })).toMatchObject({ complete: false, note: NOT_KEPT });
    expect(evidenceOf(auditCar(), { now: NOW, kept: [] }).complete).toBe(true);
  });
  it("a page's own words quote a provider; they aren't its record", () => {
    const os = all(auditCar({ facts: null, car: { history: { accidents: 0, title: "clean", provider: "Carfax", asOf: null, channel: "ad-text" } } }));
    expect(one(os, "accidents")).toMatchObject([{ origin: "The ad", quotes: "Carfax", scope: "offer", vin: null }]);
    expect(sayOf(one(os, "accidents")[0])).toMatch(/^The ad, naming Carfax,/);
  });
  it("a section that couldn't be read is unread, never a no", () => {
    const os = all(auditCar({ facts: null, car: { history: { provider: "Carfax", unread: true, channel: "history-section" } } }));
    expect(one(os, "history")).toMatchObject([{ value: null, retrieval: "failed" }]);
    expect(one(os, "accidents")).toEqual([]);
  });
  it("a blocked page and one taken down are different facts", () => {
    const url = "https://dealer-one.example/used/1";
    const key = "dealer-one.example/used/1";
    const led = (o: object) => new Map([[key, { key, url, at: SEEN, ...o }]]) as never;
    const listed = (o: object) => one(evidenceOf(auditCar(), { now: NOW, ledger: led(o) }).observations, "listed");
    expect(listed({ state: "unknown", why: "bot check" })).toMatchObject([{ value: null, retrieval: "blocked", adverse: false }]);
    expect(listed({ state: "gone", signal: "page not found (HTTP 404)" })).toMatchObject([{ value: "taken down", retrieval: "ok", adverse: true }]);
  });
  it("keeps only a few words, and one way to write a moment", () => {
    const o = observation({ id: "x", field: "title", value: "problem found", origin: "NICB", scope: "vehicle", observedAt: "2026-12-27T12:00:00+00:00", words: "salvage ".repeat(100) });
    expect(o.words!.length).toBeLessThanOrEqual(WORDS);
    expect(o.observedAt).toBe(SEEN);
    expect(digest("a")).not.toBe(digest("b"));
  });
  it("freshness counts from the record's own date, and only good news goes stale", () => {
    const o = { field: "accidents", adverse: false, effectiveAt: "2026-11-26" };
    expect(bucketOf(o, NOW)).toBe("expired");
    expect(bucketOf({ ...o, adverse: true }, NOW)).toBe("always");
    expect(bucketOf({ ...o, effectiveAt: null }, NOW)).toBe("undated");
    expect(bucketOf({ ...o, effectiveAt: "2027-02-01" }, NOW)).toBe("future");
    expect(bucketOf({ ...o, effectiveAt: "2026-12-20" }, NOW)).toBe("fresh");
  });
  it("two accidents on two dates in one report are two events", () => {
    const os = all(auditCar({ facts: report({ accidents: 2 }, { damageNone: undefined, damageDates: ["2019-03-01", "2021-05-02"] }) }));
    expect(groupEvents(os).filter((g) => g.field === "damage")).toHaveLength(2);
  });
});

describe("the evidence store", () => {
  const HASH = "a".repeat(64);
  const db = (rpc: (name: string, args: Record<string, unknown>) => unknown) => ({ rpc: vi.fn(async (n: string, a: Record<string, unknown>) => rpc(n, a)) }) as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn> };
  it("a row comes back as the same observation, also with the database's way of writing dates", () => {
    for (const o of all()) {
      const r = JSON.parse(JSON.stringify(toRow(o, V))) as Row;
      const back = { ...r, read_at: r.read_at.replace(".000Z", "+00:00"), effective_at: r.effective_at && (r.effective_at.length === 10 ? `${r.effective_at}T00:00:00+00:00` : r.effective_at.replace(".000Z", "+00:00")) };
      expect(fromRow(back)).toMatchObject({ hash: o.hash, id: o.id, value: o.value, effectiveAt: o.effectiveAt });
    }
  });
  it("a row changed after it was written isn't used", async () => {
    const r = toRow(one(all(), "accidents")[0], V);
    expect(fromRow({ ...r, value: 3 })).toBeNull();
    const kept = await readEvidence(db(() => ({ data: [r, { ...r, adverse: true }], error: null })), HASH, [V]);
    expect(kept).toMatchObject({ state: "ok", damaged: 1 });
  });
  it("without the migration it says so; another failure is an error, never empty", async () => {
    expect(await readEvidence(db(() => ({ data: null, error: { code: "PGRST202" } })), HASH, [V])).toEqual({ state: "not-set-up" });
    expect(await readEvidence(db(() => ({ data: null, error: { code: "57014" } })), HASH, [V])).toEqual({ state: "error" });
    expect(await saveEvidence(db(() => ({ data: null, error: { code: "PGRST202" } })), HASH, [{ about: V, observations: all() }])).toEqual({ state: "not-set-up" });
  });
  it("our own reading of a gate is never stored as evidence", async () => {
    const d = db((_, a) => ({ data: { ok: true, added: (a.p_items as unknown[]).length, same: 0, refused: 0, full: 0 }, error: null }));
    const gate = { ...observation({ id: "value:x", field: "value", value: "ok", origin: "Asking prices of similar cars", scope: "offer", offer: "k", observedAt: SEEN, extractor: "gates@1" }) };
    expect(await saveEvidence(d, HASH, [{ about: V, observations: [...all(), gate] }])).toMatchObject({ state: "ok", added: all().length });
  });
});
