import { describe, expect, it } from "vitest";
import { cleanRun, type CollectorRun } from "./collector-run";
import { cleanLanes, heartbeat, searchedView } from "./run-lanes";

const page = { search: "Camry", searchId: 14, where: "Web truecar", url: null, read: 30, fit: 3, added: 1 };
const lane = (o: object = {}) => ({ lane: "camry", state: "partial", searches: { complete: 1, blocked: 2 }, pages: 4, distinct: 54, sent: 54, fit: 20, new: 3, failed: 0, waiting: 0, compared: 16, comparable: 20, deep: 1, last: "2027-01-02T00:20:00Z", slot: "2027-01-02T00Z", next: "2027-01-02T06:00:00Z", ...o });
const sent = (o: object = {}) => ({
  rev: 1, run: "2027-01-01_1900", slot: "2027-01-02T00Z", version: "81221d8", late: null, nationwide: "off", pagesRecorded: true, lanes: [lane(), lane({ lane: "nationwide", state: "switched-off", distinct: null, sent: null, fit: null, last: null, slot: null })],
  blocker: { lane: "camry", source: "truecar", stop: "blocked", searches: 2, of: 3, pages: 2, pagesExpected: 4, next: "2027-01-02T06:00:00Z" }, missed: null, unseen: { offers: 37, searches: 1 }, unknown: 2, waiting: { ofThisRun: 1, ofEarlierRuns: 5, oldest: "2026-12-30T00:00:00Z" }, defects: [{ cause: "page-sum", severity: "high", n: 3 }], ...o,
});
const NOW = new Date("2027-01-02T01:00:00Z");
const run = (ranAt: string, o: Partial<CollectorRun> = {}) => ({ ranAt, report: { at: ranAt, pages: [page], fits: [], deals: 0, ...o } as CollectorRun });

describe("what the PC sends about each search", () => {
  it("is kept as sent when it's right, and only known words, whole numbers and real times get in", () => {
    expect(cleanLanes(sent(), NOW)).toMatchObject({ slot: "2027-01-02T00Z", lanes: [{ lane: "camry", distinct: 54 }, { lane: "nationwide", state: "switched-off", sent: null }] });
    const odd = cleanLanes(sent({ version: "<b>x</b>", lanes: [lane({ distinct: -1, sent: "54", last: "2030-01-01T00:00:00Z", searches: { "<i>": 2, ok: 1 } }), lane(), { lane: "evil", state: "partial" }], blocker: { lane: "camry", source: "https://x.example", stop: "blocked" }, defects: [{ cause: "Call 555", severity: "high", n: 1 }] }), NOW)!;
    expect(odd).toMatchObject({ version: "unknown", blocker: null, defects: [], lanes: [{ distinct: null, sent: null, last: null, searches: { ok: 1 } }] });
    expect(odd.lanes).toHaveLength(1);
    for (const bad of [null, "x", {}, sent({ rev: 2 }), sent({ slot: "2027-01-02T01Z" }), sent({ lanes: [] })]) expect(cleanLanes(bad, NOW)).toBeNull();
  });
  it("rides in the run report and never in a deep-check run's", () => {
    const raw = { pages: [{ ...page, new: 1 }], fits: [], deals: 0, lanes: sent() };
    expect(cleanRun(raw, NOW)!.lanes!.slot).toBe("2027-01-02T00Z");
    expect(cleanRun({ ...raw, kind: "work" }, NOW)).not.toHaveProperty("lanes");
    expect(cleanRun({ ...raw, lanes: undefined }, NOW)).not.toHaveProperty("lanes");
  });
});

describe("a search that's missing, from the clock and the stored runs alone", () => {
  const at = (s: string) => new Date(s);
  it("nothing is missing while the next one still has time to run", () => {
    expect(heartbeat([run("2027-01-02T00:40:00Z")], at("2027-01-02T08:59:00Z"))).toEqual({ last: "2027-01-02T00:40:00Z", missed: [], next: "2027-01-02T12:00:00.000Z" });
  });
  it("three hours after its time it is, and each later one too, with the PC off the whole time", () => {
    expect(heartbeat([run("2027-01-02T00:40:00Z")], at("2027-01-02T09:00:00Z")).missed).toEqual(["2027-01-02T06Z"]);
    expect(heartbeat([run("2027-01-02T00:40:00Z")], at("2027-01-03T02:00:00Z")).missed).toEqual(["2027-01-02T06Z", "2027-01-02T12Z", "2027-01-02T18Z"]);
  });
  it("deep checks between searches and a search that read nothing don't count as one", () => {
    const none = run("2027-01-02T06:30:00Z", { pages: [{ ...page, read: 0, error: "blocked" }] });
    expect(heartbeat([run("2027-01-02T07:00:00Z", { kind: "work" }), none, run("2027-01-02T00:40:00Z")], at("2027-01-02T10:00:00Z"))).toMatchObject({ last: "2027-01-02T00:40:00Z", missed: ["2027-01-02T06Z"] });
  });
  it("a search that ran past the next one's time counts for its own", () => {
    const late = run("2027-01-02T06:10:00Z", { lanes: cleanLanes(sent(), at("2027-01-02T06:10:00Z"))! });
    expect(heartbeat([late], at("2027-01-02T09:30:00Z")).missed).toEqual(["2027-01-02T06Z"]);
  });
  it("holds its UTC hours through both clock changes", () => {
    expect(heartbeat([run("2027-03-14T00:40:00Z")], at("2027-03-14T21:00:00Z")).missed).toEqual(["2027-03-14T06Z", "2027-03-14T12Z", "2027-03-14T18Z"]);
    expect(heartbeat([run("2027-11-07T00:40:00Z")], at("2027-11-07T21:00:00Z")).missed).toEqual(["2027-11-07T06Z", "2027-11-07T12Z", "2027-11-07T18Z"]);
  });
});

describe("in words", () => {
  const good = run("2027-01-02T00:32:00Z", { lanes: cleanLanes(sent(), NOW)! });
  it("one line closed; each search, the blocker and the next time open", () => {
    const v = searchedView([good], NOW);
    expect(v).toMatchObject({ head: "Last search finished Fri, Jan 1, 7:32 PM", tone: "plain", missed: null, next: "Sat, Jan 2, 1:00 AM, if the PC is on", file: "vinverdict-search-audit-2027-01-02T00Z.md" });
    expect(v.lanes[0]).toEqual({ lane: "camry", name: "Camry", state: "Partly read", tone: "plain", detail: "54 different offers on 4 pages, 20 of 54 offers fit, 16 of 20 compared on price.", last: "Last worked Fri, Jan 1, 7:20 PM" });
    expect(v.lanes[1]).toMatchObject({ state: "Switched off", detail: "Nothing was searched for it. That isn't a result of no cars.", last: "" });
    expect(v.blocker).toBe("TrueCar showed a bot check (Camry, 2 of 3 searches not read to the end, 2 of 4 pages reached). It's asked again after Sat, Jan 2, 1:00 AM.");
  });
  it("a missing search is the first thing said", () => {
    const v = searchedView([good], new Date("2027-01-02T21:00:00Z"));
    expect(v.head).toBe("No search has finished since Fri, Jan 1, 7:32 PM");
    expect(v.tone).toBe("warn");
    expect(v.blocker).toMatch(/It's asked again at the next search\.$/);
    expect(v.missed).toMatch(/^3 searches were due since then \(Sat, Jan 2, 1:00 AM; Sat, Jan 2, 7:00 AM; Sat, Jan 2, 1:00 PM\)/);
  });
  it("an older collector's run says so, and no run at all claims nothing", () => {
    expect(searchedView([run("2027-01-02T00:32:00Z")], NOW)).toMatchObject({ lanes: [], blocker: null, note: expect.stringContaining("older collector") });
    expect(searchedView([], NOW)).toMatchObject({ head: "No finished search is on record yet", tone: "warn", missed: null, note: null });
  });
  it("the file has the counts, unknown for what nobody counted, and no car, link or address", () => {
    const { audit } = searchedView([run("2027-01-02T00:32:00Z", { lanes: cleanLanes(sent({ lanes: [lane({ distinct: null })] }), NOW)!, pages: [{ ...page, url: "https://www.truecar.com/x", search: "Camry near 08540" }] })], NOW);
    expect(audit).toContain("| Camry | Partly read | unknown | 54 | 20 | 3 | 16 of 20 | 1 |");
    expect(audit).toContain("37 offers known to be unseen, over 1 search");
    expect(audit).toContain("- high: page-sum (3)");
    expect(audit).not.toMatch(/https?:|08540|%/);
  });
});
