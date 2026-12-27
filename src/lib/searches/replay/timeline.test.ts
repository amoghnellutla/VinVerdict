/**
 * AS-02: one car over a morning (the brief's event table), then a clean branch with filter edits. Each step states what
 * must be visible and what must not happen. Run: npx vitest run src/lib/searches/replay
 */
import { decide } from "../eligibility";
import { describe, expect, it } from "vitest";
import { listingKey } from "../run-view";
import { A1, A2, A2_NO_FEE, A3, obs, URL_ } from "./fixtures";
import { apply, arrival, at, keyOf, recommended, replay, rowFor, SEARCHES, surfaces, VIN, type Ev } from "./harness";

const A1_RETRY: Ev = obs({ ...A1, observed: at("08:00"), arrives: at("08:11") });
const A2_RETRY: Ev = obs({ ...A2, arrives: at("08:11") });
const REBUILT: Ev = { kind: "research", vin: VIN.A, arrives: at("08:14"), note: { verdict: "problem", headline: "Rebuilt title record for this VIN (synthetic state record)", at: at("08:14"), seen: 2 } };
/** The 08:05 clean snapshot of A1's dealer feed, delayed: it reaches the server at 08:15. */
const DELAYED_CLEAN: Ev = obs({ ...A1, observed: at("08:05"), arrives: at("08:15") });
const PASS = (url: string, t: string, search: "A" | "B" = "A"): Ev => ({ kind: "track", search, url, arrives: t, track: { status: "passed" } });
const UNDO = (url: string, t: string, search: "A" | "B" = "A"): Ev => ({ kind: "track", search, url, arrives: t, track: { status: null } });

const STEPS: { t: string; ev: Ev }[] = [
  { t: "08:00", ev: obs(A1) },
  { t: "08:10", ev: obs(A2) },
  { t: "08:11", ev: A2_RETRY },
  { t: "08:12", ev: obs(A3) },
  { t: "08:14", ev: REBUILT },
  { t: "08:15", ev: DELAYED_CLEAN },
];
const upTo = (t: string) => STEPS.filter((s) => s.t <= t).map((s) => s.ev);
const at_ = (t: string, extra: Ev[] = []) => replay([...upTo(t), ...extra], { now: at(t), since: at("08:00") });
const fitting = (x: ReturnType<typeof at_>, k: "A" | "B") => x.reviewed[k].filter((r) => keyOf(r) === VIN.A && !r.car.miss);

describe("AS-02 one car over time", () => {
  it("08:00 A1 arrives: one vehicle fits A, with its source and time; no search B match", () => {
    const x = at_("08:00");
    expect(fitting(x, "A").map((r) => [r.url, r.source, r.firstSeen])).toEqual([[URL_.A1, "dealer", at("08:00")]]);
    expect(fitting(x, "B")).toEqual([]);
  });

  it("08:10 A2 arrives: both active searches match one vehicle, with the current ask and the earlier source; one alert, not two", () => {
    const x = at_("08:10");
    expect(fitting(x, "A")).toHaveLength(1);
    expect(fitting(x, "B")).toHaveLength(1);
    const b = fitting(x, "B")[0];
    expect(b.price).toBe(13_900);
    expect([b.url, ...b.alsoOn.map((o) => o.url)].sort()).toEqual([URL_.A1, URL_.A2].sort());
    const notes = [...x.alerts.urgent, ...x.alerts.digest].filter((u) => u === URL_.A1 || u === URL_.A2);
    expect(notes.length).toBeLessThanOrEqual(1);
    expect(recommended(x).top).toEqual([VIN.A]);
  });

  it("08:11 the same payload again: the same projection, no new row, no new price point", () => {
    const before = at_("08:10");
    const after = at_("08:11");
    expect(recommended(after)).toEqual(recommended(before));
    for (const id of [SEARCHES.A.id, SEARCHES.B.id]) {
      const rows = (s: typeof before) => [...s.store.rows.get(id)!.values()].map((r) => [r.url, r.prices.length, r.first_seen]);
      expect(rows(after)).toEqual(rows(before));
    }
    // A retry of the first card too.
    const x = replay([...upTo("08:11"), A1_RETRY], { now: at("08:11") });
    expect([...x.store.rows.get(SEARCHES.A.id)!.values()].find((r) => r.url === URL_.A1)!.prices).toHaveLength(1);
  });

  it("08:12 A3 arrives: a new conflicting offer under the vehicle; the dealer stays identifiable, and nothing calls $11,900 a $2,000 cut", () => {
    const x = at_("08:12");
    const dealer = x.reviewed.A.find((r) => r.url === URL_.A1)!;
    const suspect = x.reviewed.A.find((r) => r.url === URL_.A3)!;
    expect(dealer.car.dealer).toBe("Synthetic Motors A1");
    expect(suspect.stop).toBe(true);
    for (const r of [...x.reviewed.A, ...x.reviewed.B].filter((r) => keyOf(r) === VIN.A)) {
      expect(r.drop).toBeNull();
      expect(r.flags.some((f) => /Price down|ask for the lower price/.test(f.text) && /11,900/.test(f.text))).toBe(false);
    }
    expect(x.top.map((t) => t.r.url)).not.toContain(URL_.A3);
  });

  const GONE = { top: [], workbookPick: [], positiveAlerts: [], worth: [] };
  it("08:14 a record says rebuilt: off every surface, its queued positive alert dropped, the reason kept under Left out", () => {
    const x = at_("08:14");
    expect(recommended(x)).toEqual(GONE);
    const left = x.view.left.flatMap((g) => g.cars).filter((c) => c.r && keyOf(c.r) === VIN.A);
    expect(left.length).toBeGreaterThan(0);
    expect(left.some((c) => /Rebuilt title record/.test(c.why))).toBe(true);
  });

  it("08:15 the delayed 08:05 clean snapshot doesn't undo the correction, and the history keeps both", () => {
    const x = at_("08:15");
    expect(recommended(x)).toEqual(GONE);
    expect(x.store.research[VIN.A].verdict).toBe("problem");
    const a1 = [...x.store.rows.get(SEARCHES.A.id)!.values()].find((r) => r.url === URL_.A1)!;
    expect(a1.first_seen).toBe(at("08:00"));
    expect(a1.last_seen).toBe(at("08:15"));
  });

  it("the owner's own 'problem' history check on one listing removes the car everywhere, whatever arrives later", () => {
    const problem: Ev = { kind: "track", search: "A", url: URL_.A1, arrives: at("08:14"), track: { history: "problem" } };
    const x = replay([obs(A1), obs(A2), problem, DELAYED_CLEAN], { now: at("08:15"), since: at("08:00") });
    expect(recommended(x)).toEqual(GONE);
  });

  it("08:16 Pass, then the car shows up through another listing: it stays passed; 08:17 Undo brings it back on current facts", () => {
    // Clean branch: no A3, no record.
    const base = [obs(A1), obs(A2)];
    const passed = replay([...base, PASS(URL_.A1, at("08:16")), obs({ ...A2, observed: at("08:16"), arrives: at("08:16") })], { now: at("08:16"), since: at("08:00") });
    expect(recommended(passed)).toEqual(GONE);
    // The run card lists it under "You marked it not interested", with that listing (so Undo reaches the row passed).
    const shown = passed.view.left.find((g) => g.reason === "passed")?.cars ?? [];
    expect(shown.map((c) => c.r!.url)).toContain(URL_.A1);
    const undone = replay([...base, PASS(URL_.A1, at("08:16")), UNDO(URL_.A1, at("08:17"))], { now: at("08:17"), since: at("08:00") });
    expect(recommended(undone).top).toEqual([VIN.A]);
    // Undo doesn't clear a record: with the rebuilt record, Undo leaves it out.
    const withRecord = replay([...base, REBUILT, PASS(URL_.A1, at("08:16")), UNDO(URL_.A1, at("08:17"))], { now: at("08:17"), since: at("08:00") });
    expect(recommended(withRecord)).toEqual(GONE);
  });

  it("next day a source is blocked: the last observation stays dated, never 'sold' or 'no deals'", () => {
    const evs: Ev[] = [obs(A1), obs(A2), { kind: "blocked", where: "cars.com", arrives: at("08:00", 1) }];
    const x = replay(evs, { now: at("09:00", 1), since: at("08:00", 1) });
    const a = fitting(x, "A")[0];
    expect(a.maybeSold).toBe(false);
    expect(a.lastSeen).toBe(at("08:00"));
    // Past 24 hours unconfirmed it can't stay a pick (release review, freshness): held with when it was last read.
    expect(recommended(x).top).toEqual([]);
    const d = decide(a, { now: new Date(at("09:00", 1)) });
    expect(d).toMatchObject({ outcome: "checking", code: "offer-stale" });
    expect(d.reason).toMatch(/^Last confirmed .*, over 24 hours ago$/);
    // An hour earlier it was still a pick.
    expect(recommended(replay(evs, { now: at("07:59", 1), since: at("08:00") })).top).toEqual([VIN.A]);
  });

  it("the second site's $900 lower price with no fee said: held until one cash price is settled, never a price cut", () => {
    const x = replay([obs(A1), obs(A2_NO_FEE)], { now: at("08:10"), since: at("08:00") });
    expect(recommended(x).top).toEqual([]);
    const d = decide(fitting(x, "A")[0], { now: new Date(at("08:10")) });
    expect(d).toMatchObject({ outcome: "checking", code: "price-unsettled", reason: "Listed at $13,900 to $14,800 on different sites ($900 apart), fees unclear" });
  });
});

describe("AS-02 clean branch: filter edits follow the current rules and never invent listings", () => {
  const base = [obs(A1), obs(A2)];
  const st = () => apply(arrival(base));
  const now = new Date(at("09:00"));

  it("pausing B drops B's rows from the run card's sources, keeps the car through A", () => {
    const x = surfaces(st(), { now, state: { B: { active: false } } });
    expect(recommended(x).top).toEqual([VIN.A]);
  });

  it("editing A below the current price leaves the car just outside A (said), restoring the cap brings it back; no new rows or prices", () => {
    const s = st();
    const rows = () => [...s.rows.values()].flatMap((m) => [...m.values()].map((r) => [r.url, r.prices.length]));
    const before = rows();
    const tight = surfaces(s, { now, state: { A: { maxPrice: 13_000 }, B: { active: false } } });
    expect(recommended(tight).top).toEqual([]);
    expect(rowFor(tight, "A", VIN.A)?.car.miss).toBe("price");
    expect(rowFor(tight, "A", VIN.A)?.flags.some((f) => /Just outside your search: up to 10% over your price/.test(f.text))).toBe(true);
    const back = surfaces(s, { now, state: { B: { active: false } } });
    expect(recommended(back).top).toEqual([VIN.A]);
    expect(rows()).toEqual(before);
    expect([...s.rows.values()].flatMap((m) => [...m.values()]).every((r) => listingKey(r.url))).toBe(true);
  });
});
