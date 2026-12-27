import { beforeEach, describe, expect, it, vi } from "vitest";
import { A1, A2, obs, URL_ } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, fakeDecode, SEARCHES, type Ev } from "@/lib/searches/replay/harness";
import type { FoundListing } from "@/lib/searches/store";
import type { InboxRow } from "./store";

// His searches and their stored listings, faked at the store (no Supabase); NHTSA faked at vinInfo (no network).
const db = vi.hoisted(() => ({ searches: null as unknown, found: new Map<number, unknown>(), searchesFail: false, runs: [] as unknown[] | null }));
vi.mock("@/lib/searches/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/searches/store")>()),
  listSearches: async () => (db.searchesFail ? { ok: false, reason: "error" } : { ok: true, value: db.searches }),
  listFound: async (id: number) => ({ ok: true, value: db.found.get(id) ?? [] }),
  listCollectorRuns: async () => (db.runs ? { ok: true, value: db.runs } : { ok: false, reason: "error" }),
}));
vi.mock("@/app/actions/rules", () => ({ myRulesAction: async () => ({ rules: { maxAsking: null, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, saved: false }) }));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => fakeDecode(vins) }));

const { inboxWithdrawn } = await import("./recheck");
const { foundFrom } = await import("@/lib/searches/store");

/** Search A's stored rows after these events, as listFound gives them. */
function stored(evs: Ev[]) {
  const st = apply(arrival(evs));
  db.searches = [SEARCHES.A, SEARCHES.B, SEARCHES.C];
  db.found = new Map([SEARCHES.A, SEARCHES.B].map((s) => [s.id, [...st.rows.get(s.id)!.values()].map((r) => foundFrom(r)) as FoundListing[]]));
}
const note = (o: Partial<InboxRow>): InboxRow => ({
  id: 1, kind: "digest", title: "Worth a closer look: 2020 Toyota Camry Hybrid", lines: [], url: URL_.A1, message: null,
  created_at: at("08:10"), due_at: at("17:00"), sent_at: at("17:00"), read_at: null, ...o,
});
const PASS: Ev = { kind: "track", search: "A", url: URL_.A1, arrives: at("09:00"), track: { status: "passed" } };

beforeEach(() => {
  db.searchesFail = false;
  db.runs = [];
});

describe("the inbox checks a car note again when it's opened (a note withdrawn at send time is stored as sent)", () => {
  it("a car he has passed on since: the note gets the run card's reason", async () => {
    stored([obs(A1), obs(A2), PASS]);
    const got = await inboxWithdrawn([note({})]);
    expect(Object.keys(got)).toEqual(["1"]);
    expect(got[1]).toBe("You marked it not interested");
    // The run reports (the take-down ledger) can't be read: no gone evidence, the Pass still withdraws it.
    db.runs = null;
    expect((await inboxWithdrawn([note({})]))[1]).toBe("You marked it not interested");
  });

  it("nothing new: no reason (negative control); a shared listing's answer is never withdrawn", async () => {
    stored([obs(A1), obs(A2)]);
    expect(await inboxWithdrawn([note({})])).toEqual({});
    stored([obs(A1), obs(A2), PASS]);
    expect(await inboxWithdrawn([note({ kind: "shared" })])).toEqual({});
  });

  it("searches that can't be read: nothing is called withdrawn on a guess", async () => {
    stored([obs(A1), obs(A2), PASS]);
    db.searchesFail = true;
    expect(await inboxWithdrawn([note({})])).toEqual({});
  });
});

describe("the inbox uses the collector's take-down ledger (Best so far: still listed?)", () => {
  it("a car whose own listing page said it's gone: withdrawn as sold; a 'couldn't check' entry withdraws nothing", async () => {
    stored([obs(A1), obs(A2)]);
    const report = (state: "gone" | "unknown") => ({ ranAt: at("10:00"), report: { listed: [{ url: URL_.A1, state, at: at("10:00"), ...(state === "gone" ? { goneAt: at("10:00"), signal: "This listing isn't available anymore" } : { why: "a bot check" }) }] } });
    db.runs = [report("unknown")];
    expect(await inboxWithdrawn([note({})])).toEqual({});
    db.runs = [report("gone")];
    const got = await inboxWithdrawn([note({})]);
    expect(Object.keys(got)).toEqual(["1"]);
  });
});
