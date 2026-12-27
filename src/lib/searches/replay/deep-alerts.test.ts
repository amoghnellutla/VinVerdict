/**
 * R13 and audit Deep Check risk 3 at notification time: a deep check's report note and the run's car notes, queued in a
 * fake outbox on the replay's fixed clock, then checked again when due (a Pass, a price rise, a title record, a take-
 * down), sent through a fake Web Push, and retried. Synthetic cars only (lib/searches/replay/fixtures).
 * Run: npx vitest run src/lib/searches/replay/deep-alerts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import { reportNote, reportUrgent } from "@/lib/buyer-report/note";
import { buildReport, type BuyerReport } from "@/lib/buyer-report/report";
import { notedPrice, notedPrices, toInbox, withdrawnIds, type DueRow, type InboxItem } from "@/lib/push/policy";
import { phoneNotes } from "../phone";
import type { Reviewed } from "../review";
import { withdrawn } from "../run-view";
import { A1, A2, obs, URL_ } from "./fixtures";
import { apply, arrival, at, surfaces, type Ev } from "./harness";

const sent: string[] = [];
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (_sub: unknown, body: string) => {
      sent.push(JSON.parse(body).title);
    },
  },
}));

const NY = "America/New_York";
const REPORTS = "https://vinverdict.example/reports#r-x";
const EVIDENCE = { priced: true, titleOnRecord: true, rulesMet: true, pageRead: true, feesKnown: true, vinDecoded: true, pageAgrees: true, milesAgree: true };
/** A report on car A1 (its listing, its price) with the given call and evidence. */
const reportOn = (over: Partial<BuyerReport> = {}): BuyerReport => ({ ...buildReport(accordInput({ alternatives: [] })), key: "dealer-a1.example/inventory/a1", url: URL_.A1, name: "2020 Toyota Camry Hybrid LE", price: A1.price, at: at("08:10"), ...over });

describe("a deep check's report note: when it's due (risk 3 at notification time)", () => {
  // 17 December 2026, New York is UTC-5: 15:00Z is 10 AM, 04:30Z is 11:30 PM the night before.
  it("a Buy on all of its evidence goes now by day, at 7 AM at night", () => {
    const buy = reportOn({ call: "buy", evidence: EVIDENCE });
    expect(reportUrgent(buy)).toBe(true);
    expect(reportNote(buy, REPORTS, new Date("2026-12-17T15:00:00Z"), NY).due_at).toBe("2026-12-17T15:00:00.000Z");
    expect(reportNote(buy, REPORTS, new Date("2026-12-17T04:30:00Z"), NY).due_at).toBe("2026-12-17T12:00:00.000Z");
  });
  it("a Buy missing any evidence (or with none: a report from before) waits for the 12 PM digest", () => {
    for (const evidence of [undefined, { ...EVIDENCE, priced: false }, { ...EVIDENCE, feesKnown: false }]) {
      expect(reportNote(reportOn({ call: "buy", evidence }), REPORTS, new Date("2026-12-17T15:00:00Z"), NY).due_at).toBe("2026-12-17T17:00:00.000Z");
    }
  });
  it("a Buy with the page asking another price waits, and the note shows both prices", () => {
    const n = reportNote(reportOn({ call: "buy", evidence: EVIDENCE, price: 10_298, pagePrice: 12_298 }), REPORTS, new Date("2026-12-17T15:00:00Z"), NY);
    expect(n.due_at).toBe("2026-12-17T17:00:00.000Z");
    expect(n.lines[0]).toMatch(/^\$10,298 on the search card, \$12,298 on its page/);
  });
  it("Buy only if is never urgent (control)", () => {
    expect(reportUrgent(reportOn({ call: "buy-if", evidence: EVIDENCE }))).toBe(false);
  });
  it("points at the listing (so the send-time recheck can judge the car); an http listing falls back to the report", () => {
    expect(reportNote(reportOn(), REPORTS, new Date(at("08:10")), NY).url).toBe(URL_.A1);
    expect(reportNote(reportOn({ url: "" }), REPORTS, new Date(at("08:10")), NY).url).toBe(REPORTS);
  });
  it("a retried request is the same note (same key); a check at a new price is a new one", () => {
    const a = reportNote(reportOn(), REPORTS, new Date(at("08:10")), NY);
    const b = reportNote(reportOn(), REPORTS, new Date(at("08:11")), NY);
    expect(b.car_key).toBe(a.car_key);
    expect(reportNote(reportOn({ price: 14_300 }), REPORTS, new Date(at("08:11")), NY).car_key).not.toBe(a.car_key);
  });
  it("the told price is read back from every kind of note", () => {
    expect(notedPrice({ title: "Deep check: 2020 Camry: Buy it", lines: ["$14,800 · 90,000 mi"] })).toBe(14_800);
    expect(notedPrice({ title: "Strong candidate: 2020 Camry", lines: ["Title: Clean (verified)", "Price: $14,800 (fair $14.2k–15.8k)"] })).toBe(14_800);
    expect(notedPrice({ title: "Closer look: 2020 Camry, $13,300 (fair $12.1k–13.9k), 90k mi", lines: [] })).toBe(13_300);
    expect(notedPrice({ title: "Worth a look", lines: [] })).toBeNull();
  });
});

/** A fake outbox with push_inbox's rules: one row per (kind, car_key), due when due_at has passed, closed by done. */
function outbox() {
  const rows: (InboxItem & { id: number; sent_at: string | null })[] = [];
  let clock = at("08:10");
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    if (fn === "collector_push_add") {
      let n = 0;
      for (const it of args.p_items as InboxItem[]) {
        if (it.car_key && rows.some((r) => r.kind === it.kind && r.car_key === it.car_key)) continue;
        rows.push({ ...it, id: rows.length + 1, sent_at: null });
        n++;
      }
      return { data: n, error: null };
    }
    if (fn === "collector_push_due") return { data: rows.filter((r) => !r.sent_at && r.due_at <= clock).map((r): DueRow => ({ id: r.id, kind: r.kind, title: r.title, lines: r.lines, url: r.url, created_at: clock })), error: null };
    if (fn === "collector_push_done") {
      for (const id of args.p_sent as number[]) rows.find((r) => r.id === id)!.sent_at = clock;
      return { data: null, error: null };
    }
    if (fn === "collector_push_unread") return { data: 0, error: null };
    return { data: null, error: null };
  };
  return { rows, rpc, setClock: (t: string) => (clock = t) };
}

const DEVICE = { id: "d1", endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "p", auth: "a" };
const reviewedAt = (evs: Ev[], t: string, edit?: (r: Reviewed) => Reviewed) => {
  const x = surfaces(apply(arrival(evs)), { now: new Date(t) });
  return [...x.reviewed.A, ...x.reviewed.B].map((r) => (edit ? edit(r) : r));
};
/** The route's `withdrawStale`: the due car notes judged on today's rows, with the price each note told. */
const recheck = (evs: Ev[], t: string, edit?: (r: Reviewed) => Reviewed) => async (due: DueRow[]) => {
  const cars = due.filter((d) => d.kind !== "shared");
  const why = withdrawn([...new Set(cars.flatMap((d) => (d.url ? [d.url] : [])))], reviewedAt(evs, t, edit), notedPrices(cars));
  return withdrawnIds(due, (u) => why.get(u));
};

describe("R13: queued positive notes checked again when they're due, through a fake Web Push", () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  });

  /** The run at 08:10 (3:10 AM in New York) queues the digest note for A1 and A1's deep-check report, both due 12 PM. */
  async function queue() {
    const box = outbox();
    const x = surfaces(apply(arrival([obs(A1), obs(A2)])), { now: new Date(at("08:10")), since: at("08:00") });
    const items = [...toInbox(phoneNotes([], x.view, at("08:00")), new Date(at("08:10")), NY), reportNote(reportOn({ call: "buy-if" }), REPORTS, new Date(at("08:10")), NY)];
    await box.rpc("collector_push_add", { p_items: items });
    expect(box.rows.map((r) => [r.kind, r.url, r.due_at])).toEqual([
      ["digest", URL_.A1, "2026-12-17T17:00:00.000Z"],
      ["digest", URL_.A1, "2026-12-17T17:00:00.000Z"],
    ]);
    box.setClock(at("17:00"));
    return box;
  }

  it("nothing changed: both go, once; a retry sends nothing more (negative control)", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2)], at("17:00")));
    expect(sent).toEqual(["Today's cars: 2 to look at"]);
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2)], at("17:00")));
    expect(sent).toHaveLength(1);
    // The collector asks again after a timeout: the same report note isn't added twice.
    expect((await box.rpc("collector_push_add", { p_items: [reportNote(reportOn({ call: "buy-if" }), REPORTS, new Date(at("08:12")), NY)] })).data).toBe(0);
  });

  it("Not interested before noon: both suppressed (closed, never sent)", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    const pass: Ev = { kind: "track", search: "A", url: URL_.A1, arrives: at("09:00"), track: { status: "passed" } };
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2), pass], at("17:00")));
    expect(sent).toEqual([]);
    expect(box.rows.every((r) => r.sent_at)).toBe(true);
  });

  it("the price went up inside his limit: suppressed with the reason (before: sent at the old price)", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    const up: Ev[] = [obs(A1), obs(A2), obs({ ...A1, price: 14_990, observed: at("10:00") })];
    const due = (await box.rpc("collector_push_due", {})).data as DueRow[];
    const why = withdrawn([URL_.A1], reviewedAt(up, at("17:00")), notedPrices(due));
    expect(why.get(URL_.A1)).toBe("The price went up since this note: $14,800 then, $14,990 now");
    await flushDue(box.rpc, "h", [DEVICE], recheck(up, at("17:00")));
    expect(sent).toEqual([]);
  });

  it("a price cut is still good news: sent (control)", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2), obs({ ...A1, price: 14_500, observed: at("10:00") })], at("17:00")));
    expect(sent).toEqual(["Today's cars: 2 to look at"]);
  });

  it("a rebuilt-title record arrives: suppressed", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    const rebuilt: Ev = { kind: "research", vin: A1.car!.vin!, arrives: at("09:00"), note: { verdict: "problem", headline: "Rebuilt title record for this VIN (synthetic state record)", at: at("09:00"), seen: 2 } };
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2), rebuilt], at("17:00")));
    expect(sent).toEqual([]);
  });

  it("the listing is taken down: suppressed", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    const gone = (r: Reviewed): Reviewed => (r.url === URL_.A1 ? { ...r, gone: { url: URL_.A1, at: at("11:00"), signal: "the dealer's page says sold" } } : r);
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2)], at("17:00"), gone));
    expect(sent).toEqual([]);
  });

  it("the recheck can't run: the car notes wait, unsent and open, for the next try", async () => {
    const { flushDue } = await import("@/lib/push/send");
    const box = await queue();
    await flushDue(box.rpc, "h", [DEVICE], async () => {
      throw new Error("couldn't read every search");
    });
    expect(sent).toEqual([]);
    expect(box.rows.every((r) => !r.sent_at)).toBe(true);
    await flushDue(box.rpc, "h", [DEVICE], recheck([obs(A1), obs(A2)], at("17:00")));
    expect(sent).toEqual(["Today's cars: 2 to look at"]);
  });
});

describe("a deep check's note keeps his hours: his phone's time zone, across daylight-saving changes", () => {
  const buy = () => reportOn({ call: "buy", evidence: EVIDENCE });
  const LA = "America/Los_Angeles";

  it("New York's 7 AM and 12 PM hold on both sides of a change (spring forward 14 Mar 2027, fall back 1 Nov 2026)", () => {
    // 1:30 AM EST on the spring-forward night: 7 AM is then EDT (11:00Z), noon is 16:00Z.
    expect(reportNote(buy(), REPORTS, new Date("2027-03-14T06:30:00Z"), NY).due_at).toBe("2027-03-14T11:00:00.000Z");
    expect(reportNote(reportOn({ call: "buy-if" }), REPORTS, new Date("2027-03-14T06:30:00Z"), NY).due_at).toBe("2027-03-14T16:00:00.000Z");
    // 11:30 PM EST the night before: still the next morning's 7 AM EDT.
    expect(reportNote(buy(), REPORTS, new Date("2027-03-14T04:30:00Z"), NY).due_at).toBe("2027-03-14T11:00:00.000Z");
    // 1:30 AM EDT on the fall-back night (the first of the two): 7 AM is EST (12:00Z), noon is 17:00Z.
    expect(reportNote(buy(), REPORTS, new Date("2026-11-01T05:30:00Z"), NY).due_at).toBe("2026-11-01T12:00:00.000Z");
    expect(reportNote(reportOn({ call: "buy-if" }), REPORTS, new Date("2026-11-01T05:30:00Z"), NY).due_at).toBe("2026-11-01T17:00:00.000Z");
  });

  it("the route's note is made in his phone's zone: a Buy at 2:30 AM in Los Angeles waits for 7 AM there, not New York's (4 AM his time)", async () => {
    const { pushItems } = await import("@/lib/push/run");
    const box = outbox();
    const now = new Date("2026-12-17T10:30:00Z"); // 2:30 AM in Los Angeles, 5:30 AM in New York
    const db = { rpc: (fn: string, args: Record<string, unknown>) => (fn === "collector_push_devices" ? Promise.resolve({ data: [{ ...DEVICE, tz: LA }], error: null }) : box.rpc(fn, args)) };
    await pushItems(db as never, "h", (tz) => [reportNote(buy(), REPORTS, now, tz), reportNote(reportOn({ call: "buy-if", price: 14_300 }), REPORTS, now, tz)]);
    expect(box.rows.map((r) => r.due_at)).toEqual(["2026-12-17T15:00:00.000Z", "2026-12-17T20:00:00.000Z"]);
    // Control: no phone on record (or the device table unreadable): New York's hours.
    const box2 = outbox();
    const db2 = { rpc: (fn: string, args: Record<string, unknown>) => (fn === "collector_push_devices" ? Promise.resolve({ data: null, error: { message: "no table" } }) : box2.rpc(fn, args)) };
    await pushItems(db2 as never, "h", (tz) => [reportNote(buy(), REPORTS, now, tz)]);
    expect(box2.rows.map((r) => r.due_at)).toEqual(["2026-12-17T12:00:00.000Z"]);
  });
});
