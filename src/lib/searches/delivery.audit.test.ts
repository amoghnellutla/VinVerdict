/**
 * What may still be sent when a note is due: a recommendation goes only while the board names its car at that moment, with
 * the same deep check and the same rules of his as every other surface. Pure: made-up cars, no phone, no database.
 */
import { describe, expect, it } from "vitest";
import { HOLD_HOURS, reportsDeep, sortDue, type DueRow } from "@/lib/push/policy";
import { DEFAULT_RULES } from "@/lib/rules/rules";
import { vinCheckDigit } from "@/lib/vin";
import { rulesFrom, STRICT_RULES } from "./collector-rules";
import { deepLookup, type DeepOf } from "./deep-lookup";
import { withRules, type DeepShown } from "./deep-result";
import { digestCheck } from "./digest-check";
import { ALL_DONE, deepOk } from "./fixtures/deep-ok";
import type { Reviewed } from "./review";
import { backing, notBacked, withdrawn } from "./run-view";

const NOW = new Date("2026-12-26T18:00:00Z");
const at = "2026-12-26T12:00:00Z";
const raw = "4T1BD1FK0GU100001";
const VIN = raw.slice(0, 8) + vinCheckDigit(raw) + raw.slice(9);
const URL_ = "https://dealer1.example.com/car";
const car = (o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id: 1, searchId: 1, url: URL_, vin: VIN, price: 12_000, prices: [{ p: 12_000, at }], cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }], typical: 12_800, research: null, dealerReport: null, source: "cars.com", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(), track: null, budget: 15_000,
    ...o,
    car: { vin: VIN, year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", dealer: "Example Motors", history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section" }, ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const ok: DeepOf = (r) => deepOk(r, at);
const due = (title: string, hours = 5): DueRow => ({ id: 1, kind: "digest", title, lines: [], url: URL_, created_at: new Date(NOW.getTime() - hours * 3_600_000).toISOString() });
const send = (n: DueRow, r: Reviewed, deepOf?: DeepOf) => {
  const why = withdrawn([URL_], [r]);
  const no = backing([URL_], [r], deepOf, reportsDeep(n.title));
  const { close, hold } = sortDue([n], (u) => why.get(u), (u) => no.get(u), NOW);
  return close.length ? "closed" : hold.length ? "waits" : "sent";
};
const GOOD = "Good deal: 2016 Camry Hybrid XLE, $12,000";
const BUY = "Deep check: 2016 Toyota Camry Hybrid XLE: Buy it";

describe("a queued recommendation is checked again right before it's sent", () => {
  it("control: still a pick, it goes", () => {
    expect(send(due(GOOD), car(), ok)).toBe("sent");
    expect(send(due(BUY), car(), ok)).toBe("sent");
  });
  it("bad news since: never sent", () => {
    expect(send(due(GOOD), car({ car: { accident: "reported" } }), ok)).toBe("closed");
    expect(send(due(GOOD), car(), (r) => deepOk(r, at, { decision: "skip" }))).toBe("closed");
    expect(send(due(GOOD), car(), (r) => deepOk(r, "2026-12-19T12:00:00Z"))).toBe("closed"); // its deep check expired
    expect(send(due(GOOD), car(), () => undefined)).toBe("closed");
  });
  it("something that settles by itself: it waits, not for ever", () => {
    const stale = car({ lastSeen: "2026-12-25T12:00:00Z" });
    expect(send(due(GOOD), stale, ok)).toBe("waits");
    expect(send(due(GOOD, HOLD_HOURS), stale, ok)).toBe("closed");
    expect(send(due(GOOD), car(), (r) => deepOk(r, at, { by: "code", done: { ...ALL_DONE, ai: false } }))).toBe("waits");
  });
  it("the deep checks or his rules couldn't be read: it waits, and a car lacking anything else is still closed", () => {
    expect(send(due(GOOD), car(), undefined)).toBe("waits");
    expect(send(due(GOOD), car({ car: { history: undefined } }), undefined)).toBe("closed");
  });
  it("a deep check's own Buy it needs everything but its report's place on the page, which the note carries", () => {
    expect(send(due(BUY), car(), (r) => deepOk(r, at, { report: { call: "buy" } }))).toBe("sent");
    expect(send(due(BUY), car(), (r) => deepOk(r, at, { report: { call: "buy" }, done: { ...ALL_DONE, photos: false } }))).toBe("closed");
    expect(send(due(BUY), car(), (r) => deepOk(r, at, { report: { call: "buy" }, open: ["Its miles disagree"] }))).toBe("closed");
  });
  it("a note that only says what's missing isn't held to it", () => expect(send(due("To check: 2016 Camry, $12,000, fees not stated"), car(), undefined)).toBe("sent"));
});

describe("the PC's own digest is judged with the same deep checks and rules", () => {
  const ask = { url: URL_, price: 12_000, kind: "recommend" as const };
  it("control: a pick is backed, so a real one can get through", () => expect(digestCheck([ask], [car()], ok)[0]).toMatchObject({ state: "backed", line: expect.stringMatching(/^Good deal: /) }));
  it("without them nothing is recommended, and the note isn't thrown away", () => {
    expect(digestCheck([ask], [car()], null)[0]).toMatchObject({ state: "unconfirmed" });
    expect(digestCheck([ask], [car()])[0].state).toBe("unconfirmed");
    expect(digestCheck([ask], [car({ car: { history: undefined } })], null)[0].state).toBe("dropped");
  });
  it("a deep check that says no drops it", () => expect(digestCheck([ask], [car()], (r) => deepOk(r, at, { report: { call: "not-as-listed", saved: true } }))[0].state).toBe("dropped"));
});

describe("his saved rules reach the collector's notes", () => {
  const answer = (r: Reviewed): DeepShown => deepOk(r, at);
  const judged = (rules: Parameters<typeof withRules>[1]) => notBacked([URL_], [car()], deepLookup([withRules(answer(car()), rules)])).size === 0;
  it("a car over his own price limit, or not one he'd buy, isn't recommended", () => {
    expect(judged(STRICT_RULES)).toBe(true);
    expect(judged({ ...STRICT_RULES, maxAsking: 11_000 })).toBe(false);
    expect(judged({ ...STRICT_RULES, models: [{ make: "Honda", model: "Accord", hybrid: true, minYear: 2014, prefer: [] }] })).toBe(false);
  });
  it("what the database answers: his rules, the page's defaults when none are saved, the strict ones before the function exists, and nothing when the read failed", () => {
    expect(rulesFrom({ data: { known: true, rules: { ...DEFAULT_RULES, maxAsking: 9_000 } }, error: null })!.maxAsking).toBe(9_000);
    expect(rulesFrom({ data: { known: true, rules: null }, error: null })).toEqual(DEFAULT_RULES);
    expect(rulesFrom({ data: null, error: { code: "PGRST202" } })).toEqual(STRICT_RULES);
    for (const x of [{ data: null, error: { code: "57014" } }, { data: null, error: null }, { data: { known: false }, error: null }, { data: { known: true, rules: { maxAsking: "x" } }, error: null }]) expect(rulesFrom(x)).toBeNull();
  });
});
