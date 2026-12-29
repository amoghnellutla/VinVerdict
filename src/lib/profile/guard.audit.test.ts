/** The pause: what trips it, that it outlives the next request, and that only the owner or a clean audit of a new release lifts it. */
import { describe, expect, it } from "vitest";
import type { Decision } from "@/lib/searches/eligibility";
import type { AuditFinding } from "./auditor";
import { held } from "./decide";
import { V } from "./fixtures/audit-cars";
import { cleanGuard, guardAfter, guardOf, liveTrips, okFrom, pauseFor, pausedUnder, pauseWords, quiet, tripsOf, type Kept, type Live } from "./guard";
import { NATIONWIDE_SEDAN as P } from "./policy";

const NONE: Kept = { guard: null, settled: [] };
const at = (h: number) => new Date(Date.parse("2026-12-27T08:00:00Z") + h * 3_600_000);
const find = (kind: AuditFinding["kind"], text = "x", key = V): AuditFinding => ({ kind, case: "pick", key, name: "2016 Toyota Corolla", url: null, text });
const fine: Live = { owners: 1, freeAi: true, quota: [{ name: "MarketCheck", used: 100, limit: 500 }], paidSearch: false };
const step = (was: Kept, found: ReturnType<typeof tripsOf>, o: Partial<Parameters<typeof guardAfter>[2]> = {}) => guardAfter(was, found, { now: at(0), release: "aaa", done: true, ok: null, ...o });
const wrong = tripsOf([find("false-best", "An accident is on record")], new Set([V]));
const past = tripsOf([find("duplicate-send", "The same note was sent 2 times")], new Set());

describe("what trips it", () => {
  it.each(["false-best", "duplicate-send", "money-mismatch"] as const)("%s", (k) => expect(step(NONE, tripsOf([find(k)], new Set([V]))).guard).toMatchObject({ release: "aaa", trips: [{ trigger: k }] }));
  it.each<[string, Partial<Live>, string]>([["another account's rows", { owners: 2 }, "other-owner"], ["an AI that isn't free", { freeAi: false }, "charge-path"], ["a quota used up", { quota: [{ name: "Auto.dev", used: 1_000, limit: 1_000 }] }, "charge-path"], ["a paid dealer search", { paidSearch: true }, "charge-path"]])("%s", (_, l, trigger) => {
    expect(liveTrips({ ...fine, ...l })).toMatchObject([{ trigger, live: true }]);
  });
  it("nothing else does: a stale field, late bad news or a missed deal is only reported", () => {
    expect(liveTrips(fine)).toEqual([]);
    expect(tripsOf((["late-bad-news", "missed-deal", "field-differs", "wrongly-left-out", "not-corrected"] as const).map((k) => find(k)), new Set([V]))).toEqual([]);
    expect(step(NONE, []).guard).toBeNull();
  });
});

describe("what it does", () => {
  const g = step(NONE, wrong).guard!;
  it("holds every pick and every good note; bad news and corrections go on", () => {
    const d = (outcome: string) => ({ outcome, code: "x", reason: "r", action: "a" }) as unknown as Decision;
    expect(held(pausedUnder(P, g), d("best"))).toMatchObject({ outcome: "checking", reason: pauseWords(g) });
    for (const o of ["excluded", "review", "checking", "unavailable"]) expect(held(pausedUnder(P, g), d(o))).toEqual(d(o));
    expect(pausedUnder(P, null)).toBe(P);
    expect(quiet(g, [{ flag: "best" }, { flag: "lead" }, { flag: "bad" }, { flag: "open" }]).map((s) => s.flag)).toEqual(["open", "open", "bad", "open"]);
    expect(quiet(null, [{ flag: "best" }])).toEqual([{ flag: "best" }]);
    expect(pauseWords(g)).toBe("Paused: a car was recommended that shouldn't have been. Nothing is recommended until it's settled.");
  });
});

describe("it lasts", () => {
  const kept = step(NONE, wrong);
  it("over the next request, another server and reports that don't mention it", () => {
    const stored = JSON.parse(JSON.stringify(kept.guard));
    expect(guardOf([{}, {}, { guard: stored }, { guard: null }], null)).toEqual(kept.guard);
    // Newest first: a later report that says "none" ends it, one that says nothing doesn't.
    expect(guardOf([{ guard: null }, { guard: stored }], null)).toBeNull();
    expect(pauseFor(undefined, stored, null)).toEqual(kept.guard);
    expect(pauseFor(null, stored, null)).toEqual(kept.guard);
    expect(pauseFor(stored, null, null)).toEqual(kept.guard);
    expect(pauseFor(null, null, null)).toBeNull();
  });
  it("damaged, it's still a pause", () => {
    for (const x of ["yes", {}, { ...kept.guard, trips: [] }, { ...kept.guard, id: "x" }, 1]) expect(cleanGuard(x)).not.toBeNull();
    expect(guardOf([{ guard: {} }], null)).not.toBeNull();
  });
  it("a clean audit on the same release doesn't lift it; half an audit on a new one doesn't either", () => {
    expect(step(kept, [], { now: at(24) }).guard).toEqual(kept.guard);
    expect(step(kept, [], { now: at(24), release: "bbb", done: false }).guard).toEqual(kept.guard);
    expect(step(kept, [], { now: at(24), release: null }).guard).toEqual(kept.guard);
  });
  it("the same mistake found again keeps the same pause; a new one asks him again", () => {
    expect(step(kept, wrong, { now: at(24) }).guard).toEqual(kept.guard);
    const two = step(kept, [...wrong, ...past], { now: at(24) }).guard!;
    expect(two.id).not.toBe(kept.guard!.id);
    expect(two.trips).toHaveLength(2);
    expect(guardOf([{ guard: two }], { id: kept.guard!.id, at: at(25).toISOString() })).toEqual(two);
  });
});

describe("what lifts it", () => {
  const kept = step(NONE, [...wrong, ...past]);
  it("a whole clean audit after a new release; what's only on record isn't held against it again", () => {
    // The old duplicate is found every night: it's history, not news.
    const lifted = step(kept, past, { now: at(24), release: "bbb" });
    expect(lifted.guard).toBeNull();
    expect(step(lifted, past, { now: at(48), release: "bbb" }).guard).toBeNull();
    expect(step(lifted, wrong, { now: at(48), release: "bbb" }).guard).not.toBeNull();
  });
  it("a new release that still recommends the wrong car stays paused", () => {
    const still = step(kept, wrong, { now: at(24), release: "bbb" });
    expect(still.guard).toMatchObject({ release: "bbb" });
    expect(step(still, wrong, { now: at(48), release: "bbb" }).guard).not.toBeNull();
  });
  it("the owner, for this pause only, and after it began", () => {
    const g = kept.guard!;
    const ok = (o: object) => okFrom({ maxAsking: null, guardOk: { id: g.id, at: at(1).toISOString(), ...o } });
    expect(guardOf([{ guard: g }], ok({}))).toBeNull();
    expect(pauseFor(g, g, ok({}))).toBeNull();
    for (const o of [{ id: "f".repeat(16) }, { at: at(-1).toISOString() }, { at: "soon" }, { id: 5 }]) expect(guardOf([{ guard: g }], ok(o))).toEqual(g);
    // The next audit: the record is settled, the car still recommended wrongly pauses it again.
    expect(step(kept, past, { now: at(24), ok: ok({}) }).guard).toBeNull();
    expect(step(kept, wrong, { now: at(24), ok: ok({}) }).guard).toMatchObject({ at: at(24).toISOString() });
  });
});
