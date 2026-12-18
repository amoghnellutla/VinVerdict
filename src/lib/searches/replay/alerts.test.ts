/**
 * AS-03 / AS-08: a queued phone note is checked again when it's due, and the quiet-hours schedule at its edges, with a
 * fake outbox (the inbox rows `toInbox` makes) and the replay's fixed clock. Run: npx vitest run src/lib/searches/replay
 */
import { describe, expect, it } from "vitest";
import { nextAt, quietHours, toInbox, withdrawnIds, withdrawnWhy, type DueRow } from "@/lib/push/policy";
import { phoneNotes } from "../phone";
import { withdrawn } from "../run-view";
import { A1, A2, obs, URL_ } from "./fixtures";
import { apply, arrival, at, SEARCHES, surfaces, VIN, type Ev } from "./harness";

const NY = "America/New_York";
const REBUILT: Ev = { kind: "research", vin: VIN.A, arrives: at("08:14"), note: { verdict: "problem", headline: "Rebuilt title record for this VIN (synthetic state record)", at: at("08:14"), seen: 2 } };

/** The run at 08:10 (03:10 in New York): its notes go in the outbox, due later. */
function queued() {
  const x = surfaces(apply(arrival([obs(A1), obs(A2)])), { now: new Date(at("08:10")), since: at("08:00") });
  const items = toInbox(phoneNotes([], x.view, at("08:00")), new Date(at("08:10")), NY);
  // The outbox gives each note an id; collector_push_due returns them once due.
  const due: DueRow[] = items.map((it, i) => ({ id: i + 1, kind: it.kind, title: it.title, lines: it.lines, url: it.url, created_at: at("08:10") }));
  return { items, due };
}
/** Every search's rows reviewed at `t` (what the route's `reviewRun` gives `withdrawn`). */
const reviewedAt = (evs: Ev[], t: string) => {
  const x = surfaces(apply(arrival(evs)), { now: new Date(t) });
  return [...x.reviewed.A, ...x.reviewed.B];
};
const stale = (due: DueRow[], evs: Ev[], t: string) => {
  const why = withdrawn(due.flatMap((d) => (d.url ? [d.url] : [])), reviewedAt(evs, t));
  return withdrawnIds(due, (u) => why.get(u));
};

describe("AS-03 a queued note is checked again when it's due", () => {
  it("the run queues one note for the car, due at 12 PM in New York (it's 3:10 AM there)", () => {
    const { items } = queued();
    expect(items.map((i) => [i.kind, i.url, i.due_at])).toEqual([["digest", URL_.A1, "2026-12-17T17:00:00.000Z"]]);
  });

  it("a rebuilt record at 08:14 withdraws it at 12 PM; with nothing new it still goes (negative control)", () => {
    const { due } = queued();
    expect(stale(due, [obs(A1), obs(A2), REBUILT], at("17:00"))).toEqual([1]);
    expect(stale(due, [obs(A1), obs(A2)], at("17:00"))).toEqual([]);
  });

  it("Not interested before noon withdraws it; Undo before noon lets it go", () => {
    const { due } = queued();
    const pass: Ev = { kind: "track", search: "A", url: URL_.A1, arrives: at("09:00"), track: { status: "passed" } };
    const undo: Ev = { kind: "track", search: "A", url: URL_.A1, arrives: at("09:30"), track: { status: null } };
    expect(stale(due, [obs(A1), obs(A2), pass], at("17:00"))).toEqual([1]);
    expect(stale(due, [obs(A1), obs(A2), pass, undo], at("17:00"))).toEqual([]);
  });

  it("a price now past every search's limit withdraws it (the car is just outside)", () => {
    const { due } = queued();
    const up: Ev[] = [obs({ ...A1, price: 16_400, observed: at("10:00") }), obs({ ...A2, price: 16_400, observed: at("10:00") })];
    expect(stale(due, [obs(A1), obs(A2), ...up], at("17:00"))).toEqual([1]);
  });

  it("a listing he shared is always answered; a note whose car can't be found isn't withdrawn on a guess", () => {
    const shared: DueRow = { id: 9, kind: "shared", title: "Verify: 2020 Camry", lines: [], url: URL_.A1, created_at: at("08:10") };
    const unknown: DueRow = { id: 10, kind: "digest", title: "Worth a look", lines: [], url: "https://www.facebook.com/marketplace/item/1/", created_at: at("08:10") };
    expect(stale([shared, unknown], [obs(A1), obs(A2), REBUILT], at("17:00"))).toEqual([]);
  });

  it("a note withdrawn at send time is stored as sent (no withdrawn state in SQL): the inbox reads it again and gets the reason", () => {
    const { due } = queued();
    // flushDue closes it through collector_push_done's p_sent, so the row has a sent_at like a delivered note.
    const row = { ...due[0], sent_at: at("17:00") };
    const why = withdrawn([row.url!], reviewedAt([obs(A1), obs(A2), REBUILT], at("17:05")));
    const now = withdrawnWhy([row], (u) => why.get(u));
    expect([...now.keys()]).toEqual([row.id]);
    expect(now.get(row.id)).toMatch(/rebuilt|title/i);
    // Nothing new: no reason, so a really sent note still reads as sent.
    const none = withdrawn([row.url!], reviewedAt([obs(A1), obs(A2)], at("17:05")));
    expect(withdrawnWhy([row], (u) => none.get(u)).size).toBe(0);
  });

  it("the paused search's rows never reach the run review (collector_searches lists active searches only)", () => {
    expect(SEARCHES.C.active).toBe(false);
  });
});

describe("AS-08 quiet hours at their edges, in the phone's own time zone", () => {
  // 17 December 2026 is EST (UTC-5).
  const ny = (hhmm: string, day = "2026-12-17") => new Date(`${day}T${hhmm}:00-05:00`);
  it("22:59 is day, 23:00 is quiet, 06:59 is quiet, 07:00 is day", () => {
    expect(quietHours(ny("22:59"), NY)).toBe(false);
    expect(quietHours(ny("23:00"), NY)).toBe(true);
    expect(quietHours(ny("06:59"), NY)).toBe(true);
    expect(quietHours(ny("07:00"), NY)).toBe(false);
  });
  it("an urgent note made at 23:00 waits for 07:00 the next morning; one at 22:59 is due at once", () => {
    const note = { urgent: [{ title: "Great deal: 2020 Camry Hybrid LE", lines: [], url: URL_.A1 }], digest: [] };
    expect(toInbox(note, ny("22:59"), NY)[0].due_at).toBe(ny("22:59").toISOString());
    expect(toInbox(note, ny("23:00"), NY)[0].due_at).toBe(ny("07:00", "2026-12-18").toISOString());
    expect(toInbox(note, ny("06:59"), NY)[0].due_at).toBe(ny("07:00").toISOString());
  });
  it("7 AM across a daylight-saving change is 7 AM on the phone's clock", () => {
    // 8 March 2026: clocks go forward at 2 AM in New York (EST -5 to EDT -4).
    expect(nextAt(new Date("2026-03-08T04:00:00Z"), NY, 7).toISOString()).toBe("2026-03-08T11:00:00.000Z");
    // 1 November 2026: clocks go back at 2 AM (EDT -4 to EST -5).
    expect(nextAt(new Date("2026-11-01T04:30:00Z"), NY, 7).toISOString()).toBe("2026-11-01T12:00:00.000Z");
  });
});
