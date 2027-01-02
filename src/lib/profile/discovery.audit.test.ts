/** What the nationwide search may say about its own reach: only what its runs report, nothing filled in. */
import { describe, expect, it } from "vitest";
import { cleanRun, PAGES_KEPT } from "@/lib/searches/collector-run";
import { carGone, classifyListingPage, goneKind, ledgerOf, nextEntry, strictLedger, type ListedEntry } from "@/lib/searches/listed";
import { steadyGroups } from "@/lib/searches/vin-info";
import { cleanCoverage, coverageOf } from "./coverage";
import { askKey, keepSome, middleAsks, roomFor } from "./intake";
import { SOURCES, sourceStates } from "./sources";

const now = new Date("2026-12-28T13:00:00Z");
const base = { rev: 1, by: "pc", slot: "2026-12-28T06Z", state: "done", states: { NJ: "2026-12-28T06:20:00Z", AK: "2026-12-20T06:20:00Z" }, round: { total: 300, read: 120, never: 10, oldest: "2026-12-26T00:00:00Z", next: "2026-12-29T06:00:00Z" }, jobs: { planned: 40, read: 30, failed: 2, refused: 3, left: 5 }, cars: { read: 900, saved: 300, noRoom: 20, ruledOut: 80, cut: 1 }, sources: [{ id: "autotempest", tried: 9, read: 8, listings: 400, lastAttempt: "2026-12-28T06:20:00Z", lastSuccess: "2026-12-28T06:19:00Z", nextRetry: null }] };
const clean = (o: object = {}) => cleanCoverage({ ...base, ...o }, now);

describe("coverage", () => {
  const got = coverageOf([{ at: "2026-12-28T07:00:00Z", coverage: clean() }], { now });
  it("names every state, and one never read or long ago is behind", () => {
    expect(got.states).toHaveLength(51);
    expect(got.states.find((s) => s.state === "NJ")).toMatchObject({ hours: 7, stale: false });
    expect(got.states.find((s) => s.state === "AK")!.stale).toBe(true);
    expect(got.states.find((s) => s.state === "HI")).toEqual({ state: "HI", at: null, hours: null, stale: true });
    expect(got.covered).toBe(1);
  });
  it("a slot nobody ran is missed, never done", () => {
    const late = coverageOf([{ at: "2026-12-28T07:00:00Z", coverage: clean() }], { now: new Date("2026-12-29T07:00:00Z") });
    expect(late.missed).toEqual(["2026-12-28T12Z", "2026-12-28T18Z", "2026-12-29T00Z"]);
    // Its worker may have got through the list, but ten of its forty pages weren't read: the slot isn't done.
    expect(late).toMatchObject({ lastDone: null, lastSlot: { slot: "2026-12-28T06Z", state: "partial", reach: "partial" } });
  });
  it("a worker that got through its list isn't coverage: one page read and 92 failed", () => {
    const jobs = { planned: 93, read: 1, failed: 92, refused: 0, left: 0 };
    // As a collector from before 2027-01-01 said it, and as reports already stored have it.
    expect(clean({ jobs })).toMatchObject({ state: "partial", worker: "finished", reach: "partial" });
    const got = coverageOf([{ at: now.toISOString(), coverage: clean({ jobs }) }], { now });
    expect(got).toMatchObject({ lastDone: null, lastWorked: "2026-12-28T06Z", lastSlot: { state: "partial", worker: "finished", reach: "partial" } });
    const all = { planned: 93, read: 93, failed: 0, refused: 0, left: 0 };
    expect(clean({ jobs: all })).toMatchObject({ state: "done", reach: "partial" });
    // Complete needs every list read to its end, whatever the sender says.
    expect(clean({ jobs: { ...all, toEnd: 92 }, worker: "finished", reach: "complete" })!.reach).toBe("partial");
    expect(clean({ jobs: { ...all, toEnd: 93 }, worker: "finished", reach: "complete" })!.reach).toBe("partial"); // one list was cut short
    expect(clean({ jobs: { ...all, toEnd: 93 }, cars: { ...base.cars, cut: 0 }, worker: "finished", reach: "complete" })!.reach).toBe("complete");
  });
  it("no page read is never a success", () => {
    const none = { planned: 0, read: 0, failed: 0, refused: 0, left: 0 };
    const c = clean({ jobs: none, worker: "finished", reach: "complete", budget: { max: 4000, state: "read", jobs: none, cars: {}, nextRetry: null } })!;
    expect(c).toMatchObject({ state: "partial", worker: "finished", reach: "none", budget: { state: "not-run" } });
    const cold = clean({ budget: { max: 4000, state: "cooling-down", jobs: none, cars: {}, nextRetry: "2026-12-28T18:00:00Z" } })!;
    expect(cold.budget).toMatchObject({ state: "cooling-down", nextRetry: "2026-12-28T18:00:00.000Z", lastSuccess: null });
    expect(clean()).not.toHaveProperty("budget");
  });
  it("a source's waits are kept as plain numbers of known sources", () => {
    const w = { id: "craigslist", jobs: 630, never: 40, typical: 30.04, worst: 66, next: "2026-12-29T06:00:00Z", retry: null, regions: { total: 63, never: 2, typical: 6, worst: 12, oldest: ["bham", "<b>"] }, models: { total: 315, asked: 400 } };
    expect(clean({ waits: [w, { ...w, id: "nowhere" }, 7] })!.waits).toEqual([{ ...w, typical: 30, next: "2026-12-29T06:00:00.000Z", regions: { ...w.regions, oldest: ["bham"] }, models: { total: 315, asked: 315 } }]);
  });
  it("no run, no claims", () => {
    const none = coverageOf([], { now });
    expect(none).toMatchObject({ lastSlot: null, lastDone: null, covered: 0, round: null, jobs: null, queue: null, missed: [] });
    expect(none.sources.every((s) => s.lastAttempt === null && s.lastSuccess === null && s.tried === 0)).toBe(true);
  });
  it("a job nothing accounts for keeps a slot from being done", () => {
    const c = clean({ jobs: { ...base.jobs, left: 4 } })!;
    expect(c).toMatchObject({ state: "partial", worker: "stopped" });
    expect(coverageOf([{ at: now.toISOString(), coverage: c }], { now }).jobs!.unaccounted).toBe(1);
  });
  it("the cloud is never done, and a date in the future is no reading", () => {
    expect(clean({ by: "cloud" })!.state).toBe("partial");
    expect(clean({ states: { NJ: "2027-01-05T00:00:00Z", ZZ: "2026-12-28T06:00:00Z" } })!.states).toEqual({});
  });
  it("rides in a run report the old page still reads, and never takes one without it", () => {
    const page = { search: "Nationwide", where: "AutoTempest", url: null, read: 1, fit: 0, new: 0 };
    expect(cleanRun({ pages: [page], fits: [], coverage: base }, now)!.coverage!.slot).toBe("2026-12-28T06Z");
    expect(cleanRun({ pages: [page], fits: [] }, now)).not.toHaveProperty("coverage");
    expect(cleanRun({ pages: Array(PAGES_KEPT + 10).fill(page), fits: [], coverage: base }, now)).toMatchObject({ pagesLeft: 10 });
    expect(JSON.stringify(cleanCoverage({ ...base, sources: Array(500).fill(base.sources[0]) }, now)).length).toBeLessThan(20_000);
  });
});

describe("sources", () => {
  it("one listed here but never read says so", () => {
    const s = sourceStates([{ at: now.toISOString(), sources: clean()!.sources }]);
    expect(s.find((x) => x.id === "autotempest")).toMatchObject({ read: 8, lastSuccess: "2026-12-28T06:19:00.000Z" });
    expect(s.find((x) => x.id === "autotrader")).toMatchObject({ access: "automated", lastSuccess: null, tried: 0 });
  });
  it("a refusal keeps the last real success and says when it's asked again", () => {
    const run = (at: string, o: object) => ({ at, sources: [{ id: "truecar", tried: 1, read: 0, listings: 0, lastAttempt: at, lastSuccess: null, nextRetry: null, ...o }] });
    const a = run("2026-12-28T00:00:00Z", { read: 1, listings: 30, lastSuccess: "2026-12-28T00:00:00Z" });
    const b = run("2026-12-28T06:00:00Z", { nextRetry: "2026-12-28T12:00:00Z", why: "a bot check" });
    for (const runs of [[a, b], [b, a]]) expect(sourceStates(runs).find((x) => x.id === "truecar")).toMatchObject({ lastSuccess: a.at, nextRetry: "2026-12-28T12:00:00Z", read: 0, why: "a bot check" });
  });
  it("names each source once, and KBB is never read", () => {
    expect(new Set(SOURCES.map((s) => s.id)).size).toBe(SOURCES.length);
    expect(SOURCES.find((s) => s.id === "kbb")!.access).toBe("not-built");
  });
  it("nothing paid is called automated", () => expect(SOURCES.filter((s) => s.cost === "paid" && s.access === "automated")).toEqual([]));
});

describe("access isn't sale", () => {
  const url = "https://lot.example/used/2016-camry-1";
  const page = (o: object) => classifyListingPage({ url, status: 200, title: "x", h1: "x", main: "word ".repeat(500), n: 2_500, expect: { year: 2016, model: "Camry", vin: "4T1BF1FK5GU123456" }, ...o }, { strict: true });
  it.each([
    ["403", { status: 403 }], ["429", { status: 429 }], ["503", { status: 503 }], ["a timeout", { error: "timed out" }], ["an empty page", { main: "", n: 0, title: "", h1: "" }],
    ["a bot check", { main: "Verify you are human", n: 20 }], ["the dealer's home page", { final: "https://lot.example/" }], ["its inventory page", { final: "https://lot.example/used-inventory" }],
  ])("%s is couldn't check", (_n, o) => expect(page(o).state).toBe("unknown"));
  it("a 404 is removed, not sold; the page's own words are sold", () => {
    expect(goneKind(page({ status: 404 }).signal!)).toBe("removed");
    expect(goneKind(page({ main: `This vehicle has been sold. ${"word ".repeat(500)}` }).signal!)).toBe("sold");
  });
  it("an old mark that rested on a redirect is opened again, a real one stays", () => {
    const at = "2026-12-20T00:00:00Z";
    const e = (o: Partial<ListedEntry>): ListedEntry => ({ key: "k", url, state: "gone", at, goneAt: at, signal: "lot.example: sent to its inventory search, the car isn't there", ...o });
    const l = strictLedger(ledgerOf([[e({}), e({ key: "sold", signal: "Facebook: marked Sold" })]]));
    expect(l.get("k")).toMatchObject({ state: "unknown" });
    expect(l.get("k")).not.toHaveProperty("goneAt");
    expect(l.get("sold")!.state).toBe("gone");
    expect(coverageOf([], { now, ledger: [e({}), e({ key: "sold", signal: "Facebook: marked Sold" })] }).blockedAsSold).toBe(1);
    expect(nextEntry(l.get("k"), url, { state: "listed" }, now.toISOString()).state).toBe("listed");
    expect(carGone([{ url, vin: null, firstSeen: at }], new Map([["lot.example/used/2016-camry-1", l.get("k")!]]))).toBeNull();
  });
});

describe("what's kept, and what isn't", () => {
  const car = (model: string, year: number, price: number) => ({ price, car: { make: "Toyota", model, year, hybrid: null } });
  it("room shrinks as the store fills and never reaches zero", () => {
    expect([roomFor(0, false), roomFor(5_600, false), roomFor(9_000, false), roomFor(500, true)]).toEqual([1_200, 100, 40, 60]);
  });
  it("every car is kept or counted", () => {
    const rows = [...Array.from({ length: 9 }, (_, i) => car("Camry", 2015, 9_000 + i)), car("Corolla", 2016, 20_000)];
    const { kept, over } = keepSome(rows, 4);
    expect(kept.length + over.length).toBe(10);
    expect(kept.map((r) => r.price)).toEqual([9_000, 9_001, 9_002, 20_000]);
  });
  it("a middle asking price needs five cars", () => {
    const rows = [9, 10, 11, 12, 30].map((k) => car("Camry", 2015, k * 1_000));
    expect(middleAsks(rows)[askKey(rows[0].car)!]).toBe(11_000);
    expect(middleAsks(rows.slice(1))).toEqual({});
  });
  it("one more VIN changes one group of NHTSA requests", () => {
    const vins = Array.from({ length: 900 }, (_, i) => `1HGCV1F3XLA${String(i).padStart(6, "0")}`);
    const a = steadyGroups(vins).map(String), b = steadyGroups([...vins, "4T1BF1FK5GU123456"]).map(String);
    expect(steadyGroups(vins).flat()).toHaveLength(900);
    expect(b.filter((g) => !a.includes(g))).toHaveLength(1);
  });
});
