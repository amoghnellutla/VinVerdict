/**
 * The public replay on /examples: the four moments, pinned through the real functions it feeds (identity, the deal
 * sheet parser, reviewFound, runView, runSentence, outTheDoor). Offline: fetch is made to throw.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paperIdentity, relate } from "@/lib/dealsheet/identity";
import { changeOf, LISTING_TEXT, otdNJ, QUOTE_A, QUOTE_OTHER, replayView, type ReplayView } from "./replay";

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("the replay must not touch the network");
  });
});
afterEach(() => vi.unstubAllGlobals());

/** What the buyer sees, without the list of switches and papers: the cars, the leader and the two sentences. */
const shown = (v: ReplayView) => ({ cars: v.cars, leader: v.leader, headline: v.headline, run: v.run });

describe("moment 1: a dealer fee reverses which car looks cheaper", () => {
  it("before the quote, car A leads by asking price and its fee is said to be unknown", () => {
    const v = replayView([]);
    expect(v.leader).toBe("A");
    expect(v.cars.A).toMatchObject({ price: 14_200, fee: null, feeKnown: false, cost: 14_200 });
    expect(v.cars.B).toMatchObject({ price: 14_800, fee: 0, feeKnown: true, cost: 14_800 });
    expect(v.headline).toBe("Car A leads by asking price: $600 less than car B. Its dealer fee isn't known yet, so this can still change.");
  });

  it("car A's own quote adds $895: price plus fee $15,095 against $14,800, and car B leads out the door", () => {
    const v = replayView(["fee"]);
    expect(v.quotes[0]).toMatchObject({ kind: "revision", applied: true });
    expect(v.cars.A).toMatchObject({ fee: 895, cost: 15_095, feeKnown: true });
    expect(v.leader).toBe("B");
    // The out-the-door gap is outTheDoor's, not a number typed here: $295 plus New Jersey's 6.625% on it.
    const gap = otdNJ(14_200, 895).total - otdNJ(14_800, 0).total;
    expect(gap).toBeCloseTo(314.54, 2);
    expect(v.cars.A.otd - v.cars.B.otd).toBeCloseTo(gap, 2);
    expect(v.headline).toBe("Car B leads: about $315 less out the door than car A. That's even though it asks $600 more.");
  });

  it("the change says so in one sentence, with the evidence and one next action", () => {
    const c = changeOf(replayView([]), replayView(["fee"]), "fee");
    expect(c.sentence).toMatch(/^The leader changes from car A to car B\./);
    expect(c.evidence).toContain("Car A: $14,200 + $895 fee = $15,095. Car B: $14,800, fees included.");
    expect(c.next).toMatch(/itemized out-the-door price/);
  });
});

describe("moment 2: an adverse record removes the leader", () => {
  it("a rebuilt record for car B leaves it out, although it's still the cheaper car out the door", () => {
    const v = replayView(["fee", "record"]);
    expect(v.leader).toBe("A");
    expect(v.cars.B.status).toBe("left");
    expect(v.cars.B.why).toMatch(/Rebuilt title record/);
    expect(v.cars.B.otd).toBeLessThan(v.cars.A.otd);
    expect(v.headline).toMatch(/^Car A leads: car B is left out, even though it's about \$315 less out the door\. Why: Rebuilt title record/);
    expect(v.run).toBe("2 different cars checked. 1 fit.");
  });

  it("the order the events arrive in doesn't matter, and undoing the record brings car B back", () => {
    expect(shown(replayView(["record", "fee"]))).toEqual(shown(replayView(["fee", "record"])));
    const c = changeOf(replayView(["fee", "record"]), replayView(["fee"]), "record");
    expect(c.undone).toBe(true);
    expect(c.sentence).toMatch(/The leader changes from car A to car B\./);
  });
});

describe("moment 3: an unrelated quote changes nothing", () => {
  it("the identity check calls the other quote a different car, so it never reaches car A", () => {
    const listing = paperIdentity(LISTING_TEXT.A);
    const other = paperIdentity(QUOTE_OTHER);
    expect(relate({ id: "a", ...listing }, { id: "q", ...other }).kind).toBe("different");
    expect(relate({ id: "a", ...listing }, { id: "q", ...paperIdentity(QUOTE_A) }).kind).toBe("revision");
    const v = replayView(["other"]);
    expect(v.quotes[0]).toMatchObject({ kind: "different", applied: false });
    expect(v.quotes[0].why).toBe("It's for a 2019 Honda Fit; car A is a 2020 Toyota Camry. A different car's quote is never read as a price change for car A.");
  });

  it("with or without car A's own quote, everything shown stays exactly as it was", () => {
    expect(shown(replayView(["other"]))).toEqual(shown(replayView([])));
    expect(shown(replayView(["fee", "other"]))).toEqual(shown(replayView(["fee"])));
    expect(shown(replayView(["fee", "record", "other"]))).toEqual(shown(replayView(["fee", "record"])));
    const c = changeOf(replayView(["fee"]), replayView(["fee", "other"]), "other");
    expect(c.sentence).toMatch(/^Nothing changes for the leader \(car B\)\./);
  });
});

describe("moment 4: a failed source limits coverage, never reads as clean or none found", () => {
  it("car B's site can't be read: car B is unchecked (not left out, not clean), and the run says a page failed", () => {
    const v = replayView(["fee", "downB"]);
    expect(v.cars.B.status).toBe("unread");
    expect(v.leader).toBe("A");
    expect(v.headline).toBe("Car A leads only because it's the one car this run could read: car B is unchecked, not ruled out.");
    expect(v.run).toBe("1 different car checked. 1 fit. 1 page of 2 couldn't be read.");
  });

  it("an unread car keeps what its last check said: a record doesn't vanish when its site fails", () => {
    const v = replayView(["fee", "record", "downB"]);
    expect(v.cars.B.status).toBe("unread");
    expect(v.cars.B.why).toMatch(/^Its last check: Rebuilt title record/);
    // Never "not ruled out" for a car whose record already rules it out.
    expect(v.cars.B.stillOut).toBe(true);
    expect(v.leader).toBe("A");
    expect(v.headline).toMatch(/^Car A leads: car B's site couldn't be read this run, and its last check still rules it out\. Why: Rebuilt title record/);
    expect(v.headline).not.toMatch(/not ruled out/);
    expect(changeOf(replayView(["fee", "record"]), v, "downB").next).toBe("Nothing to do for car B: its last check already rules it out.");
    const both = replayView(["record", "downB", "downA"]);
    expect(both.leader).toBeNull();
    expect(both.headline).toBe("No leader: neither dealer site could be read this run. Car B is still out from its last check.");
  });

  it("neither site can be read: no leader and 'Search incomplete', never zero cars or a clean result", () => {
    const v = replayView(["downB", "downA"]);
    expect(v.leader).toBeNull();
    expect(v.run).toBe("Search incomplete: none of the 2 pages could be read, so this run says nothing about what's for sale.");
    expect(v.headline).toBe("No leader: neither dealer site could be read, so this run says nothing about either car.");
    for (const s of [v.run, v.headline]) expect(s).not.toMatch(/\b0 (different )?cars?\b|\bclean\b|none found|no cars/i);
    expect(v.cars.A.status).toBe("unread");
    expect(v.cars.B.status).toBe("unread");
  });
});
