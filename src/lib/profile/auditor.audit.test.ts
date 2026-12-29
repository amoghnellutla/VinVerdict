/** The nightly audit, held to cases labelled by hand: what it must find, what it must not claim, and its denominators. */
import { describe, expect, it } from "vitest";
import type { Decision } from "@/lib/searches/eligibility";
import { listedKey, type Ledger } from "@/lib/searches/listed";
import type { Reviewed } from "@/lib/searches/review";
import { synthVin } from "@/lib/searches/replay/harness";
import { auditCars, auditOne, badOf, duplicateSends, memoAfter, metricsOf, missedDeals, NO_MEMO, planAudit, reread, SAMPLE, zero, type AuditCar, type AuditCase, type AuditContext, type Memo, type PageRead, type Told } from "./auditor";
import { evidenceOf, observation } from "./evidence";
import { auditCar, NOW, report, SEEN, V } from "./fixtures/audit-cars";
import { NATIONWIDE_SEDAN as P } from "./policy";

const DEEP = observation({ id: "deep", field: "deep-check", value: "buy", origin: "VinVerdict", scope: "offer", offer: "k", vin: V, observedAt: SEEN });
const decision = (outcome: string, code: string = outcome, more: object = {}) => ({ outcome, code, reason: code, concerns: [], deep: { state: outcome === "best" ? "complete" : "none" }, ...more }) as unknown as Decision;
const car = (o: Parameters<typeof auditCar>[0] = {}, d = decision("best"), more: Partial<AuditCar> = {}): AuditCar => {
  const r = auditCar(o);
  const kept = more.kept ?? [DEEP];
  return { key: r.vin ?? r.url, name: "2016 Toyota Corolla", r, decision: d, observations: evidenceOf(r, { now: NOW, kept }).observations, ...more, kept };
};
const url = "https://dealer-one.example/used/1";
const page = (o: Partial<PageRead> = {}): PageRead => ({ url, at: SEEN, status: 200, title: "2016 Toyota Corolla LE", h1: "2016 Toyota Corolla LE", main: `$9,000\n80,000 miles\nVIN ${V}\nAutomatic\nA well kept car, call us to see it today at our lot in Trenton.`, n: 900, ...o });
const ctx = (cars: AuditCar[], o: Partial<AuditContext> = {}): AuditContext => ({ policy: P, now: NOW, cars: new Map(cars.map((c) => [c.key, c])), told: null, ledger: new Map() as Ledger, pages: new Map(), memo: NO_MEMO, ...o });
const kase = (kind: AuditCase["kind"], o: Partial<AuditCase> = {}): AuditCase => ({ kind, key: V, url, at: null, price: 9_000, ...o });
const pages = (p: PageRead) => new Map([[listedKey(p.url), p]]);
const found = (c: AuditCase, x: AuditContext) => auditOne(c, x).findings.map((f) => f.kind);
const told = (o: Partial<Told> = {}): Told => ({ offer: `${V}|dealer one`, state: "s1", kind: "best", price: 9_000, url, at: "2026-12-26T12:00:00Z", ...o });

describe("a recommended car", () => {
  it("with every record on file: right, but only re-read when its page was opened", () => {
    const r = auditOne(kase("pick"), ctx([car()]));
    expect(r).toMatchObject({ replayed: true, reread: false, wrong: false, findings: [] });
    expect(auditOne(kase("pick"), ctx([car()], { pages: pages(page()) }))).toMatchObject({ reread: true, wrong: false });
  });
  it("with bad news that was on file then is a false pick; bad news that came later isn't, but is said", () => {
    const hurt = car({ facts: report({ accidents: 1, seenAt: "2026-12-20T00:00:00Z" }) }, decision("excluded", "accident-rule"));
    const early = { ...hurt, kept: hurt.observations.map((o) => ({ ...o, observedAt: "2026-12-20T00:00:00.000Z" })) };
    expect(found(kase("pick", { at: "2026-12-24T00:00:00Z" }), ctx([early]))).toEqual(["false-best"]);
    const late = auditOne(kase("pick", { at: "2026-12-24T00:00:00Z" }), ctx([hurt]));
    expect(late.findings.map((f) => f.kind)).toEqual(["late-bad-news"]);
    expect(late.wrong).toBe(false);
  });
  it.each<[string, Parameters<typeof auditCar>[0]]>([["an accident", { facts: report({ accidents: 1 }) }], ["a stale title", { facts: report({ asOf: "2026-08-01" }) }], ["no report", { facts: null }], ["a rental past", { facts: report({ use: ["rental"] }) }]])("recommended now with %s is a false pick", (_, o) => {
    expect(found(kase("pick"), ctx([car(o)]))).toEqual(["false-best"]);
  });
  it("its own page against what's stored: another VIN, another price, bad news not stored, gone", () => {
    const of = (o: Partial<PageRead>) => found(kase("pick"), ctx([car()], { pages: pages(page(o)) }));
    expect(of({ main: page().main!.replace(V, synthVin(77)) })).toEqual(["wrong-vin"]);
    expect(of({ main: page().main!.replace("$9,000", "$9,995") })).toEqual(["field-differs"]);
    expect(of({ main: `${page().main}\nTitle: Salvage title` })).toEqual(["false-best"]);
    expect(of({ status: 404, title: "Page not found", h1: "", main: "Page not found" })).toEqual(["field-differs"]);
    // A page that couldn't be read proves nothing either way.
    expect(auditOne(kase("pick"), ctx([car()], { pages: pages(page({ error: "a bot check" })) }))).toMatchObject({ reread: false, wrong: false });
  });
  it("money worked out twice with two answers, and a labelled answer that differs", () => {
    expect(found(kase("pick"), ctx([car({}, decision("best"), { money: { mismatches: [{ field: "delivered", said: 1, again: 2 }] } })]))).toEqual(["money-mismatch"]);
    expect(found(kase("pick"), ctx([car()], { reference: () => "checking" }))).toEqual(["false-best"]);
  });
  it("not stored any more: unaudited, never right", () => {
    expect(auditOne(kase("pick"), ctx([]))).toMatchObject({ replayed: false, reread: false, unaudited: "it isn't stored any more", wrong: false });
  });
});

describe("alerts", () => {
  it("the same note twice is a duplicate; a price change or a correction isn't", () => {
    expect(duplicateSends([told(), told({ at: "2026-12-27T01:00:00Z" })])).toHaveLength(1);
    expect(duplicateSends([told(), told({ state: "s2" }), told({ kind: "fix" })])).toEqual([]);
    expect(duplicateSends(null)).toEqual([]);
  });
  it("a car that turned bad needs its correction within half a day", () => {
    const bad = (seen: string) => { const c = car({ facts: report({ accidents: 1 }), track: { reports: [{ id: "a", label: "r", at: seen, vin: V, facts: report({ accidents: 1, seenAt: seen }) }] } }, decision("excluded", "accident-rule"), { kept: [] }); return c; };
    const alert = kase("alert", { at: "2026-12-24T12:00:00Z" });
    const t = [told({ at: alert.at! })];
    expect(auditOne(alert, ctx([bad("2026-12-26T00:00:00Z")], { told: t }))).toMatchObject({ corrected: "no" });
    expect(auditOne(alert, ctx([bad("2026-12-27T12:00:00Z")], { told: t }))).toMatchObject({ corrected: "waiting" });
    expect(auditOne(alert, ctx([bad("2026-12-26T00:00:00Z")], { told: [...t, told({ kind: "fix", state: "f", at: "2026-12-26T06:00:00Z" })] }))).toMatchObject({ corrected: "yes" });
  });
});

describe("bad news", () => {
  const hurt = car({ facts: report({ accidents: 1 }) }, decision("excluded", "accident-rule"));
  const memo: Memo = { ...NO_MEMO, bad: { [V]: badOf(hurt.observations) } };
  it("that went away without a correction is found, and so is a car that isn't stored any more", () => {
    expect(found(kase("negative"), ctx([car()], { memo }))).toEqual(["vanished-bad-news", "false-best"].slice(0, 1));
    expect(found(kase("negative"), ctx([hurt], { memo }))).toEqual([]);
    expect(auditOne(kase("negative"), ctx([], { memo }))).toMatchObject({ unaudited: "it isn't stored any more", findings: [{ kind: "vanished-bad-news" }] });
  });
  it("only dated again isn't a change; another event is", () => {
    const again = car({ facts: report({ accidents: 1, asOf: "2026-12-26" }) }, decision("excluded"));
    expect(badOf(again.observations)).toEqual(memo.bad[V]);
    expect(planAudit({ day: "2026-12-27", cars: [again], memo, told: null, ledger: new Map() }).filter((c) => c.kind === "negative")).toEqual([]);
    const more = car({ facts: report({ accidents: 1, title: "branded" }) }, decision("excluded"));
    expect(planAudit({ day: "2026-12-27", cars: [more], memo, told: null, ledger: new Map() }).filter((c) => c.kind === "negative")).toHaveLength(1);
  });
});

const many = (n: number, source: string, d = decision("excluded", "policy-fail", { gates: [{ id: "accidents", state: "fail" }] }), o: Parameters<typeof auditCar>[0] = {}) =>
  Array.from({ length: n }, (_, k) => { const c = car({ ...o, id: k, vin: synthVin(100 + k + source.length * 100), url: `https://${source}.example/${k}`, facts: null, car: { accident: "reported" } }, d); return { ...c, r: { ...c.r, source } as Reviewed }; });

describe("the night's plan", () => {
  const cars = [...many(30, "a"), ...many(4, "bb"), car()];
  const plan = (day: string, o: Partial<Parameters<typeof planAudit>[0]> = {}) => planAudit({ day, cars, memo: NO_MEMO, told: null, ledger: new Map(), ...o });
  const keys = (cs: AuditCase[], kind: string) => cs.filter((c) => c.kind === kind).map((c) => c.key);
  it("every pick and alert, 10 left-out cars of each source or all it has, whatever order the cars come in", () => {
    const p = plan("2026-12-27", { told: [told(), told({ kind: "lead", state: "l", offer: `${synthVin(9)}|x` })] });
    expect(keys(p, "pick")).toEqual([V]);
    expect(keys(p, "alert")).toHaveLength(2);
    expect(keys(p, "exclusion")).toHaveLength(SAMPLE + 4);
    expect(plan("2026-12-27", { cars: [...cars].reverse() })).toEqual(plan("2026-12-27"));
    expect(keys(plan("2026-12-28"), "exclusion")).not.toEqual(keys(plan("2026-12-27"), "exclusion"));
  });
  it("an earlier pick stays in the audit after it stopped being one", () => {
    const memo = { ...NO_MEMO, picks: [{ key: synthVin(5), url: "https://x.example/5", at: "2026-10-01T00:00:00Z", price: 8_000 }] };
    expect(keys(plan("2026-12-27", { memo }), "pick")).toEqual([synthVin(5), V]);
  });
  it("blocked offers take turns until each had one", () => {
    const shut = many(25, "a", decision("checking", "offer-stale"));
    const ledger: Ledger = new Map(shut.map((c) => [listedKey(c.r.url), { key: listedKey(c.r.url), url: c.r.url, state: "unknown" as const, at: SEEN, why: "bot check" }]));
    const seen = new Set(["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"].flatMap((d) => keys(planAudit({ day: d, cars: shut, memo: NO_MEMO, told: null, ledger }), "blocked")));
    expect(seen.size).toBe(25);
  });
});

describe("left out and blocked", () => {
  it("left out with nothing on file that says so is found; a reason only the site judges is unaudited", () => {
    const wrong = car({}, decision("excluded", "policy-fail", { gates: [{ id: "accidents", state: "fail" }] }));
    expect(found(kase("exclusion"), ctx([wrong]))).toEqual(["wrongly-left-out"]);
    expect(auditOne(kase("exclusion"), ctx([car({}, decision("excluded", "overpriced"))]))).toMatchObject({ replayed: false, wrong: false, unaudited: expect.stringContaining("overpriced") });
    expect(auditOne(kase("exclusion"), ctx([car({}, decision("excluded", "policy-fail", { gates: [{ id: "value", state: "fail" }] }))]))).toMatchObject({ replayed: false, findings: [] });
  });
  it("a page that opens again after it was marked taken down is a blocked page taken for a sale", () => {
    const e = { key: listedKey(url), url, at: SEEN };
    const c = car({}, decision("unavailable", "gone"));
    expect(auditOne(kase("blocked"), ctx([c], { ledger: new Map([[e.key, { ...e, state: "gone" as const }]]), pages: pages(page()) }))).toMatchObject({ recovered: true, wrong: true, findings: [{ kind: "blocked-as-sold" }] });
    expect(auditOne(kase("blocked"), ctx([c], { ledger: new Map([[e.key, { ...e, state: "unknown" as const }]]) }))).toMatchObject({ reread: false, wrong: false, unaudited: expect.stringContaining("still can't be opened") });
  });
  it("left out earlier and fine now at the same price is a missed deal; cheaper now isn't", () => {
    const memo: Memo = { ...NO_MEMO, out: { [V]: { at: "2026-12-20T00:00:00Z", price: 9_000, code: "policy-fail" } } };
    const now = new Map([[V, car()]]);
    expect(missedDeals(memo, now, P, NOW)).toMatchObject({ rate: { n: 1, of: 1 }, cheaper: 0 });
    expect(missedDeals({ ...memo, out: { [V]: { ...memo.out[V], price: 9_500 } } }, now, P, NOW)).toMatchObject({ rate: { n: 0, of: 1 }, cheaper: 1 });
    expect(missedDeals(memo, new Map([[V, car({ facts: report({ accidents: 1 }) }, decision("review"))]]), P, NOW).rate.n).toBe(0);
  });
});

describe("the count", () => {
  it("adds up over several requests exactly as in one, and unaudited cars are never counted as checked", () => {
    const cars = [...many(12, "a"), car()];
    const x = ctx(cars);
    const cases = planAudit({ day: "2026-12-27", cars, memo: NO_MEMO, told: [told({ offer: `${synthVin(3)}|x` })], ledger: new Map() });
    const whole = auditCars(cases, x);
    let c = zero(), k = 0, calls = 0;
    while (k < cases.length) {
      let left = 5;
      const r = auditCars(cases, x, c, k, () => left-- <= 0);
      [c, k] = [r.counts, r.next];
      calls++;
    }
    expect(calls).toBeGreaterThan(2);
    expect(c).toEqual(whole.counts);
    expect(c.tallies.pick).toMatchObject({ unaudited: 1, replayed: 1 });
    expect(c.why["it isn't stored any more"]).toBe(2);
  });
  it("tomorrow's memory keeps picks, bad news of a car that vanished, and what was left out", () => {
    const hurt = car({ facts: report({ accidents: 1 }) }, decision("excluded", "policy-fail"));
    const gone = synthVin(8);
    const m = memoAfter({ picks: [], bad: { [gone]: ["aaaaaaaa"] }, out: {} }, [kase("pick", { key: gone, at: "2026-12-01T00:00:00Z" }), kase("exclusion")], new Map([[V, hurt]]), NOW);
    expect(m.picks).toMatchObject([{ key: gone, at: "2026-12-01T00:00:00Z" }]);
    expect(m.bad[gone]).toEqual(["aaaaaaaa"]);
    expect(m.bad[V]).toEqual(badOf(hurt.observations));
    expect(m.out[V]).toMatchObject({ price: 9_000, code: "policy-fail" });
  });
  it("metrics say so when nothing was measured, and never leave out what they're out of", () => {
    const m = metricsOf({ cars: [...many(3, "a"), car({ car: { feesIncluded: null } })], now: NOW, states: null, places: 51, sources: null, work: null, quota: null, missed: { n: 0, of: 0 } });
    expect(m).toMatchObject({ regions: null, queue: null, quota: null, best: 1, noFees: { n: 1, of: 4 }, outside: { n: 1, of: 4, main: "a" }, reasons: [{ code: "policy-fail", n: 3 }] });
    expect(metricsOf({ cars: [], now: NOW, states: { NJ: "2026-12-27T00:00:00Z", CA: "2026-12-20T00:00:00Z" }, places: 51, sources: [], work: [], quota: [], missed: { n: 0, of: 0 } }).regions).toEqual({ read: 2, of: 51, behind: 1, never: 49, worstHours: 185 });
  });
});

describe("the page itself", () => {
  it("a field the page doesn't show proves nothing", () => {
    expect(reread(auditCar(), page({ main: "$9,000. A well kept car. Call us to see it at our lot in Trenton any day of the week, we're open late." }))).toMatchObject({ state: "same", diffs: [], bad: [] });
    expect(reread(auditCar(), undefined)).toMatchObject({ state: "unread" });
    // Nor does a redirect to the dealer's other cars, or a page that names no car.
    expect(reread(auditCar(), page({ final: "https://dealer-one.example/used-inventory/", title: "Used cars", h1: "Used cars for sale", main: "200 used cars in stock. ".repeat(20) }))).toMatchObject({ state: "unread" });
  });
});
