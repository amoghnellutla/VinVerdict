/**
 * What a deep check must have before its car is a pick (the owner, 2026-12-26, "verify before showing any
 * recommendation"): the AI's review with its claims checked by code, nothing the full check left open, its report where
 * he can read it, and no earlier check's bad news dropped. A busy AI is asked again for free. Made-up cars.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { latestReports } from "@/lib/buyer-report/latest";
import { buildReport, fitReport, withVerdict, type BuyerReport } from "@/lib/buyer-report/report";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import { codeVerdict } from "@/lib/verdict/analyst";
import type { Fact } from "@/lib/verdict/evidence";
import { vinCheckDigit } from "@/lib/vin";

const ai = vi.hoisted(() => ({ says: null as unknown, asked: 0 }));
vi.mock("@/lib/ai/client", () => ({
  aiJson: async (o: { validate: (raw: unknown) => unknown }) => {
    ai.asked++;
    const data = ai.says == null ? null : o.validate(ai.says);
    return data ? { ok: true, provider: "glm", data } : { ok: false, reason: "busy" };
  },
}));

import { cleanRun } from "./collector-run";
import { reviewLater } from "./deep-ai";
import { deepState } from "./deep-complete";
import { deepLookup, newestAnswers } from "./deep-lookup";
import { openQuestions } from "./deep-open";
import { deepPlan } from "./deep-plan";
import { cleanDeep, withRules, type DeepResult, type DeepShown } from "./deep-result";
import { decide, readyForDeep } from "./eligibility";
import { ALL_DONE, deepOk } from "./fixtures/deep-ok";
import type { Reviewed } from "./review";

const NOW = new Date("2026-12-26T18:00:00Z");
const at = "2026-12-26T12:00:00Z";
const YESTERDAY = "2026-12-25T12:00:00Z";
const raw = "4T1BD1FK0GU100001";
const VIN = raw.slice(0, 8) + vinCheckDigit(raw) + raw.slice(9);
const car = (o: Partial<Reviewed> = {}): Reviewed =>
  ({
    id: 1, searchId: 1, url: "https://dealer1.example.com/car", vin: VIN, price: 12_000, cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }], typical: 12_800, research: null, dealerReport: null, source: "cars.com", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(), track: null, budget: 15_000,
    ...o,
    car: { vin: VIN, year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", dealer: "Example Motors", history: { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section" } },
  }) as unknown as Reviewed;
const r = car();
const of = (deep: DeepShown | undefined) => decide(r, { now: NOW, deep });
const byCode = (o: Partial<DeepShown> = {}) => deepOk(r, at, { by: "code", done: { ...ALL_DONE, ai: false }, ...o });

beforeEach(() => {
  ai.says = null;
  ai.asked = 0;
});

it("control: a complete deep check makes the car a pick", () => expect(of(deepOk(r, at)).outcome).toBe("best"));

describe("the AI's review", () => {
  it("not there yet: Checking, said in plain words, whatever the rest says", () => {
    expect(of(byCode())).toMatchObject({ outcome: "checking", code: "ai-pending", reason: "AI review pending" });
    // Neither half alone counts: the record of what ran and the verdict's own author must both say so.
    expect(of(deepOk(r, at, { by: "code" })).code).toBe("ai-pending");
    expect(of(deepOk(r, at, { done: { ...ALL_DONE, ai: false } })).code).toBe("ai-pending");
  });
  it("an answer from before it was needed is incomplete, and the collector can't claim it for a code verdict", () => {
    const { ai: _ai, ...before } = ALL_DONE;
    void _ai;
    expect(of(deepOk(r, at, { done: before as typeof ALL_DONE })).outcome).toBe("checking");
    expect(cleanDeep({ ...deepOk(r, at), by: "code" })!.done!.ai).toBe(false);
  });
});

describe("agreement with the full check", () => {
  it.each([
    ["it says skip", { decision: "skip" as const }, "excluded", "deep-skip"],
    ["its report says skip", { report: { call: "skip" as const, saved: true } }, "excluded", "deep-skip"],
    ["don't buy it as listed", { report: { call: "not-as-listed" as const, saved: true } }, "review", "deep-against"],
    ["it left a warning to settle", { open: ["The ad and the feed disagree on its miles"] }, "checking", "deep-open"],
    ["nobody recorded whether it left anything", { open: undefined }, "checking", "deep-incomplete"],
  ])("%s", (_n, o, outcome, code) => expect(of(deepOk(r, at, o))).toMatchObject({ outcome, code }));
  it("a rule of his it couldn't confirm holds the car, except the title and accidents the board has on record", () => {
    const rules = { maxAsking: 15_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null };
    expect(of(withRules(deepOk(r, at), rules)).outcome).toBe("best");
    const noModel = withRules(deepOk(r, at, { fit: { ...deepOk(r, at).fit, model: null } }), { ...rules, models: [{ make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: null }] } as never);
    expect(of(noModel).outcome).not.toBe("best");
  });
  it("every warning is a question, but for the standard steps and what the board settles itself", () => {
    const f = (id: string, weight: Fact["weight"], text = `${id} says so. More words.`) => ({ id, weight, text });
    expect(openQuestions([f("battery", "warn"), f("distance", "warn"), f("miles:per-year", "warn"), f("rule:title", "warn"), f("rule:accidents", "warn"), f("price", "good"), f("recalls", "info")])).toEqual([]);
    expect(openQuestions([f("conflict:miles", "warn"), f("rule:color", "warn"), f("f:x", "bad")])).toEqual(["conflict:miles says so", "rule:color says so", "f:x says so"]);
  });
});

describe("the report he can open", () => {
  it("not kept anywhere he can read it: not a pick", () => {
    expect(of(deepOk(r, at, { report: { call: "buy-if" } }))).toMatchObject({ outcome: "checking", code: "report-pending" });
    expect(of(deepOk(r, at, { report: undefined })).outcome).toBe("checking");
  });
  it("a run report marks only the answers whose own report it carries", () => {
    const report = fitReport(buildReport(accordInput()));
    const d = (o: Partial<DeepResult>) => ({ ...deepOk(r, at, { report: { call: report.call } }), key: report.key, at: report.at, by: report.by, ...o });
    const page = { search: "s", searchId: 1, where: "w", url: null, read: 1, fit: 1, new: 0 };
    const run = (deep: unknown[], reports: unknown[]) => cleanRun({ pages: [page], fits: [], deals: 0, deep, reports }, NOW)!.deep!.map((x) => x.report?.saved ?? false);
    expect(run([d({})], [report])).toEqual([true]);
    expect(run([d({})], [])).toEqual([false]);
    expect(run([d({ at: YESTERDAY }), d({ key: "other.example/1" }), d({ by: report.by === "ai" ? "code" : "ai" })], [report])).toEqual([false, false, false]);
  });
});

describe("the AI review made later", () => {
  const facts: Fact[] = [
    { id: "price", text: "It's $1,200 under its fair range.", trust: "computed", weight: "good", topic: "price", source: "VinVerdict", href: null },
    { id: "miles:per-year", text: "About 10,000 miles a year.", trust: "computed", weight: "info", topic: "car", source: "VinVerdict", href: null },
  ];
  const v = codeVerdict(facts);
  const report: BuyerReport = { ...fitReport(buildReport(accordInput({ verdict: { decision: v.decision, headline: v.headline, reasons: v.reasons.map((x) => x.text), changeMind: v.changeMind, by: v.by } }))), key: deepOk(r, at).key, at: new Date(at).toISOString() };
  const waiting = byCode({ decision: v.decision, reasons: v.reasons.map((x) => x.text), report: { call: report.call, saved: true } });
  const later = (o: Partial<Parameters<typeof reviewLater>[0]> = {}) => reviewLater({ result: waiting, report, facts, ...o }, 40_000, NOW);

  it("facts kept from another asking price never review this one", async () => {
    ai.says = { decision: "strong", headline: "A strong candidate.", reasons: [{ text: "It's $1,200 under its fair range.", cites: ["price"] }], changeMind: [] };
    const asks = (n: number): Fact[] => [{ ...facts[0], id: "price:ask", text: `Asking $${n.toLocaleString("en-US")}.` }, ...facts];
    const before = ai.asked;
    expect(await later({ facts: asks(waiting.price - 700) })).toBeNull();
    expect(ai.asked).toBe(before);
    expect(await later({ facts: asks(waiting.price) })).not.toBeNull();
  });

  it("comes from the kept facts, keeps the day the check was made, and completes it once its report is kept", async () => {
    ai.says = { decision: "strong", headline: "A strong candidate.", reasons: [{ text: "It's $1,200 under its fair range.", cites: ["price"] }], changeMind: [] };
    const made = (await later())!;
    expect(made.result).toMatchObject({ by: "ai", at: waiting.at, done: ALL_DONE });
    expect(made.report).toMatchObject({ by: "ai", at: report.at, key: report.key });
    // The report on the page is still the one without it: not complete until the new one is there.
    expect(of(withRules(made.result, null)).code).toBe("report-pending");
    expect(of(withRules({ ...made.result, report: { ...made.result.report!, saved: true } }, null)).outcome).toBe("best");
  });
  it("still no answer, an answer that fails the checks, or facts that aren't facts: still pending", async () => {
    expect(await later()).toBeNull();
    ai.says = { decision: "strong", headline: "Great.", reasons: [{ text: "It's $9,000 under market with a clean Carfax.", cites: ["price"] }], changeMind: [] };
    expect(await later()).toBeNull();
    const asked = ai.asked;
    for (const bad of [null, [], "x", [{ id: "x" }]]) expect(await later({ facts: bad })).toBeNull();
    expect(ai.asked).toBe(asked);
  });
  it("never asked for a check that's too old, against the car, or another one's report", async () => {
    ai.says = { decision: "strong", headline: "A strong candidate.", reasons: [{ text: "It's $1,200 under its fair range.", cites: ["price"] }], changeMind: [] };
    expect(await later({ result: { ...waiting, decision: "skip" } })).toBeNull();
    expect(await later({ report: { ...report, key: "other" } })).toBeNull();
    const old = "2026-12-10T12:00:00.000Z";
    expect(await later({ result: { ...waiting, at: old }, report: { ...report, at: old } })).toBeNull();
    expect(ai.asked).toBe(0);
  });
  it("can make the report's call more careful, never less", () => {
    const say = (decision: "skip" | "closer-look" | "strong") => ({ decision, headline: "h", reasons: [{ text: "a reason" }], changeMind: [], by: "ai" as const });
    expect(withVerdict({ ...report, call: "buy" }, [], say("closer-look")).call).toBe("buy-if");
    expect(withVerdict({ ...report, call: "buy-if" }, [], say("strong")).call).toBe("buy-if");
    expect(withVerdict({ ...report, call: "not-as-listed" }, [], say("strong")).call).toBe("not-as-listed");
    expect(withVerdict({ ...report, call: "buy-if" }, [], say("skip")).call).toBe("skip");
  });
  it("the Deep checks page shows the reviewed copy of one check, not the one before it", () => {
    const [before, after] = [{ ...report, by: "code" as const, call: "skip" as const }, { ...report, by: "ai" as const, call: "buy-if" as const }];
    for (const order of [[before, after], [after, before]]) expect(latestReports(order).map((x) => [x.report.by, x.earlier])).toEqual([["ai", null]]);
  });
  it("is never paid for again: the plan skips a car the PC can finish for free, and only then", () => {
    const d = byCode({ at: YESTERDAY });
    const plan = (resumable?: Set<string>, a: DeepResult = d) => deepPlan({ board: [r], run: [], done: new Map([[d.key, d.price]]), answers: [a], resumable, paid: true, now: NOW }).length;
    expect(plan(new Set([d.key]))).toBe(0);
    expect(plan()).toBe(1); // its facts weren't kept: the check has to be made again, inside the day's share
    expect(plan(new Set([d.key]), byCode({ at: YESTERDAY, done: { ...ALL_DONE, ai: false, photos: false } }))).toBe(1);
    expect(readyForDeep(of(d))).toBe(true);
  });
});

describe("an earlier check's bad news isn't cleared by a newer one that didn't mention it", () => {
  const skip = deepOk(r, YESTERDAY, { decision: "skip", reasons: ["The page says rebuilt title"], fit: { ...deepOk(r, at).fit, title: { status: "branded", from: "its page" } } });
  it("the same listing, or the same VIN at another seller", () => {
    expect(of(deepLookup([deepOk(r, at), skip])(r))).toMatchObject({ outcome: "checking", code: "deep-open" });
    const elsewhere = { ...skip, key: "other.example/9", url: "https://other.example/9" };
    expect(of(deepLookup([deepOk(r, at), elsewhere])(r)).reason).toMatch(/earlier deep check .* found: The page says rebuilt title/);
    expect(newestAnswers([skip, deepOk(r, at)]).get(skip.key)!.earlier?.text).toMatch(/rebuilt/);
  });
  it("but a Skip for a price that has since come down is settled, and another seller's own terms stay his", () => {
    const pricey = deepOk(r, YESTERDAY, { decision: "skip", price: 16_000, reasons: ['It breaks your rule "Asking $15,000 or less"'] });
    expect(of(deepLookup([deepOk(r, at), pricey])(r)).outcome).toBe("best");
    const terms = deepOk(r, YESTERDAY, { key: "other.example/9", url: "https://other.example/9", decision: "skip", reasons: ["The seller wants a deposit by wire"] });
    expect(of(deepLookup([deepOk(r, at), terms])(r)).outcome).toBe("best");
  });
  it("one check in two run reports: its AI copy, and kept if that copy's report was", () => {
    const copies = [byCode({ report: { call: "buy-if", saved: true } }), deepOk(r, at, { report: { call: "buy-if" } })];
    expect(deepState(newestAnswers(copies).get(copies[0].key), r.price, NOW)).toMatchObject({ state: "partial", free: "report" });
    expect(deepState(newestAnswers([...copies, deepOk(r, at)]).get(copies[0].key), r.price, NOW).state).toBe("complete");
  });
});
