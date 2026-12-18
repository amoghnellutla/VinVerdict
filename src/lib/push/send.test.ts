/**
 * flushDue's recheck at send time fails closed: a queued car note is never sent unchecked (overnight brief AS-03,
 * release blocker "the due-time recheck sends the alert if the recheck itself errors").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DueRow } from "./policy";

const sent: string[] = [];
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (_sub: unknown, body: string) => {
      sent.push(JSON.parse(body).title);
    },
  },
}));

const DEVICE = { id: "d1", endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "p", auth: "a" };
const row = (id: number, kind: DueRow["kind"], title: string, url: string | null): DueRow => ({ id, kind, title, lines: ["Price: $13,500"], url, created_at: "2026-12-17T13:10:00Z" });
const QUEUED = [row(1, "urgent", "Strong candidate: 2015 Camry Hybrid", "https://example.com/car-1"), row(2, "shared", "Your shared listing: checked", "https://example.com/shared")];

function rpcLog() {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args });
    return { data: fn === "collector_push_due" ? QUEUED : fn === "collector_push_unread" ? 0 : null, error: null };
  };
  return { calls, rpc };
}

describe("flushDue: the recheck before sending", () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  });

  it("the recheck fails: the car note waits (not sent, not closed); the shared listing's answer still goes", async () => {
    const { flushDue } = await import("./send");
    const { calls, rpc } = rpcLog();
    const r = await flushDue(rpc, "h", [DEVICE], async () => {
      throw new Error("couldn't read every search");
    });
    expect(sent).toEqual(["Your shared listing: checked"]);
    expect(r.notes).toBe(1);
    const done = calls.find((c) => c.fn === "collector_push_done")!;
    expect(done.args.p_sent).toEqual([2]);
  });

  it("the recheck withdraws the car: closed without sending", async () => {
    const { flushDue } = await import("./send");
    const { calls, rpc } = rpcLog();
    await flushDue(rpc, "h", [DEVICE], async () => [1]);
    expect(sent).toEqual(["Your shared listing: checked"]);
    expect(calls.find((c) => c.fn === "collector_push_done")!.args.p_sent).toEqual([2, 1]);
  });

  it("the recheck finds nothing new: both go (negative control)", async () => {
    const { flushDue } = await import("./send");
    const { rpc } = rpcLog();
    await flushDue(rpc, "h", [DEVICE], async () => []);
    expect(sent.sort()).toEqual(["Strong candidate: 2015 Camry Hybrid", "Your shared listing: checked"].sort());
  });
});
