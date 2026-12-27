/**
 * R13: a note that went out, but whose "sent" record failed (the server crashed after delivering), is sent again on
 * the next try (the table has no claim to stop it). The phone must still alert once: the retry carries the same Web
 * Push topic (the push service keeps one waiting copy) and public/sw.js shows a tag it has already shown silently.
 * Fake outbox, fake web-push, the real service worker in a sandbox.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DueRow } from "./policy";

const wire: { body: string; topic?: string }[] = [];
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (_sub: unknown, body: string, o: { topic?: string }) => {
      wire.push({ body, topic: o.topic });
    },
  },
}));

const DEVICE = { id: "d1", endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "p", auth: "a" };
const ROW: DueRow = { id: 41, kind: "urgent", title: "Deep check: 2020 Toyota Camry: Buy it", lines: ["$14,800 · 90,000 mi"], url: "https://dealer-a1.example/inventory/a1", created_at: "2026-12-17T13:10:00Z" };

/** One owner's outbox: the note stays due until "done" records it; `crash` makes the first "done" fail. */
function outbox(crash: boolean) {
  let sent = false;
  let fail = crash;
  const rpc = async (fn: string) => {
    if (fn === "collector_push_due") return { data: sent ? [] : [ROW], error: null };
    if (fn === "collector_push_done") {
      if (fail) {
        fail = false;
        throw new Error("crashed before recording");
      }
      sent = true;
    }
    return { data: fn === "collector_push_unread" ? 0 : null, error: null };
  };
  return rpc;
}

/** The real service worker with fake caches; returns what it showed. */
function phone(source = readFileSync(join(process.cwd(), "public/sw.js"), "utf8")) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const shown: { title: string; options: { tag?: string; silent?: boolean } }[] = [];
  const store = new Map<string, Map<string, unknown>>();
  const cacheOf = (n: string) => {
    if (!store.has(n)) store.set(n, new Map());
    const m = store.get(n)!;
    return { match: async (k: string) => m.get(k), put: async (k: string, v: unknown) => void m.set(k, v), keys: async () => [...m.keys()], delete: async (k: string) => m.delete(k) };
  };
  const self = {
    location: { origin: "https://vv.test" },
    addEventListener: (t: string, f: (e: unknown) => void) => void (handlers[t] = f),
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => [], openWindow: async () => {} },
    registration: { showNotification: async (title: string, options: never) => void shown.push({ title, options }) },
    navigator: {},
  };
  const caches = { open: async (n: string) => cacheOf(n), keys: async () => [...store.keys()], delete: async (n: string) => store.delete(n), match: async () => undefined };
  vm.runInNewContext(source, { self, caches, fetch: async () => { throw new TypeError("offline"); }, URL, Response, Headers, Promise, MessageChannel, console });
  const push = async (body: string) => {
    const waits: Promise<unknown>[] = [];
    handlers.push({ data: { json: () => JSON.parse(body), text: () => body }, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
  };
  return { shown, push, alerts: () => shown.filter((s) => !s.options.silent).length };
}

describe("R13: one alert across a crash and a retry", () => {
  beforeEach(() => {
    wire.length = 0;
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  });

  it("delivered, the record fails, retried: two sends with one topic, the phone alerts once", async () => {
    const { flushDue } = await import("./send");
    const rpc = outbox(true);
    await expect(flushDue(rpc, "h", [DEVICE])).rejects.toThrow(/crashed/);
    await flushDue(rpc, "h", [DEVICE]);
    await flushDue(rpc, "h", [DEVICE]); // recorded now: nothing more goes
    expect(wire).toHaveLength(2);
    expect(wire[0].topic).toBe("vv-41");
    expect(wire[1].topic).toBe(wire[0].topic);
    const p = phone();
    for (const w of wire) await p.push(w.body);
    expect(p.shown).toHaveLength(2); // always something shown for each push
    expect(p.shown.map((s) => s.options.tag)).toEqual(["vv-41", "vv-41"]);
    expect(p.alerts()).toBe(1);
  });

  it("controls: another note, a digest that grew, and the Settings test each alert", async () => {
    const p = phone();
    const n = (tag: string, title: string) => JSON.stringify({ title, body: "b", url: "/alerts", tag });
    await p.push(n("vv-41", "Deep check: Buy it"));
    await p.push(n("vv-42", "Deep check: Buy it"));
    await p.push(n("vv-digest-50", "Today's cars: 2 to look at"));
    await p.push(n("vv-digest-50", "Today's cars: 3 to look at"));
    await p.push(n("vv-test", "VinVerdict is on this phone"));
    await p.push(n("vv-test", "VinVerdict is on this phone"));
    expect(p.alerts()).toBe(6);
  });

  it("no crash: one send, one alert (control)", async () => {
    const { flushDue } = await import("./send");
    const rpc = outbox(false);
    await flushDue(rpc, "h", [DEVICE]);
    await flushDue(rpc, "h", [DEVICE]);
    expect(wire).toHaveLength(1);
  });
});
