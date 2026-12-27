import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_KEYS, beforeSignOut, clearAccountStorage, isAccountKey, stopPushHere } from "./sign-out-local";
import { markSignedOut, SIGNED_OUT_KEY } from "./signout-sync";

/** A Map-backed Storage (localStorage's own interface). */
function memoryStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

function fakePush(sub: { endpoint: string } | null, opts: { failUnsubscribe?: boolean; throws?: boolean } = {}) {
  const unsubscribe = vi.fn(async () => {
    if (opts.failUnsubscribe) throw new Error("push service down");
    return true;
  });
  return {
    unsubscribe,
    sw: {
      getRegistration: async () => {
        if (opts.throws) throw new Error("no service worker");
        return { pushManager: { getSubscription: async () => (sub ? { ...sub, unsubscribe } : null) } };
      },
    },
  };
}

const ENDPOINT = "https://web.push.apple.com/QExample-endpoint";

// Device notes (anyone's, with or without a login): kept on sign-out.
const DEVICE = {
  "vv-workspace-v1": JSON.stringify({ version: 1, cars: [] }),
  "vv-dealer-fee:4T1BD1FK1GU000000": "799",
  "car:abc:atcar": "{}",
  "car:abc:walk": "{}",
  "car:abc:thread": "{}",
  "vv-offline-ready": "1766570000000",
};
// The account's own records, copied here by owner-only pages: removed on sign-out.
const ACCOUNT = {
  "vv-summary:12": JSON.stringify({ at: "2026-12-24T10:00:00Z", great: 1, good: 2, best: { title: "2017 Accord Hybrid", price: 14500, otd: false, url: "https://example.com/a", tier: "great" } }),
  "vv-stars:12": JSON.stringify(["https://example.com/a"]),
  "vv-visit:12": JSON.stringify({ previous: "2026-12-23T10:00:00Z" }),
  "vv-push-device": "6f1c1b7e-0000-4000-8000-000000000000",
};

afterEach(() => vi.restoreAllMocks());

describe("which keys are the account's", () => {
  it("prefix keys match only with their colon; exact keys only exactly", () => {
    expect(isAccountKey("vv-summary:1")).toBe(true);
    expect(isAccountKey("vv-stars:999")).toBe(true);
    expect(isAccountKey("vv-push-device")).toBe(true);
    // Opposite polarity: look-alikes and device notes are not.
    for (const k of ["vv-summary", "xvv-summary:1", "vv-push-device-2", "vv-workspace-v1", "vv-dealer-fee:1", "vv-offline-ready", SIGNED_OUT_KEY]) expect(isAccountKey(k), k).toBe(false);
  });

  it("covers every localStorage key the owner-only pages write (a new key there must be added to ACCOUNT_KEYS)", () => {
    const roots = ["src/components/searches", "src/components/push", "src/app/searches", "src/app/alerts", "src/app/settings"];
    const walk = (p: string): string[] => {
      const abs = join(process.cwd(), p);
      try {
        if (statSync(abs).isFile()) return /\.tsx?$/.test(p) && !/\.test\./.test(p) ? [p] : [];
      } catch {
        return [];
      }
      return readdirSync(abs).flatMap((f) => walk(join(p, f)));
    };
    const files = roots.flatMap((r) => walk(r));
    expect(files.length).toBeGreaterThan(3);
    const found = new Set<string>();
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      if (!/localStorage/.test(src)) continue;
      for (const m of src.matchAll(/["'`](vv-[a-z-]+:?)/g)) found.add(m[1]);
    }
    expect([...found].sort()).toEqual(["vv-push-device", "vv-stars:", "vv-visit:"]);
    for (const k of found) expect(isAccountKey(k.endsWith(":") ? `${k}1` : k), k).toBe(true);
    // Nothing writes a search summary since 2026-12-26 (it named a "best" car), but one saved before then is still cleared.
    expect([...ACCOUNT_KEYS].sort()).toEqual([...found, "vv-summary:"].sort());
  });
});

describe("R17: sign out, then the next person on this browser", () => {
  it("the account's records are gone and the device notes are kept", () => {
    const store = memoryStorage({ ...DEVICE, ...ACCOUNT });
    expect(clearAccountStorage(store)).toBe(4);
    for (const k of Object.keys(ACCOUNT)) expect(store.getItem(k), k).toBeNull();
    for (const [k, v] of Object.entries(DEVICE)) expect(store.getItem(k), k).toBe(v);
  });

  it("nothing to clear, no storage, or storage that throws: no error", () => {
    expect(clearAccountStorage(memoryStorage(DEVICE))).toBe(0);
    expect(clearAccountStorage(null)).toBe(0);
    const broken = { get length(): number { throw new Error("SecurityError"); }, key: () => null, removeItem: () => {} };
    expect(clearAccountStorage(broken)).toBe(0);
  });

  it("turns this device's alerts off (browser and the account's record) and clears the account's keys", async () => {
    const store = memoryStorage({ ...DEVICE, ...ACCOUNT });
    const push = fakePush({ endpoint: ENDPOINT });
    const removeDevice = vi.fn(async () => ({ ok: true }));
    const r = await beforeSignOut({ sw: push.sw, store, removeDevice });
    expect(r).toEqual({ pushStopped: true, cleared: 4 });
    expect(push.unsubscribe).toHaveBeenCalledOnce();
    expect(removeDevice).toHaveBeenCalledWith({ endpoint: ENDPOINT });
    expect(store.getItem("vv-push-device")).toBeNull();
  });

  it("no subscription here: nothing is removed from the account, the rest still happens", async () => {
    const store = memoryStorage({ ...ACCOUNT });
    const removeDevice = vi.fn(async () => ({ ok: true }));
    expect(await beforeSignOut({ sw: fakePush(null).sw, store, removeDevice })).toEqual({ pushStopped: false, cleared: 4 });
    expect(removeDevice).not.toHaveBeenCalled();
  });

  it("a failing push service, server or service worker never blocks the sign-out", async () => {
    const store = memoryStorage({ ...ACCOUNT });
    const removeDevice = vi.fn(async () => {
      throw new Error("offline");
    });
    const r = await beforeSignOut({ sw: fakePush({ endpoint: ENDPOINT }, { failUnsubscribe: true }).sw, store, removeDevice });
    expect(r).toEqual({ pushStopped: true, cleared: 4 });
    expect(await stopPushHere(fakePush({ endpoint: ENDPOINT }, { throws: true }).sw)).toBeNull();
    expect(await stopPushHere(null)).toBeNull();
    expect(await beforeSignOut({ sw: null, store: null, removeDevice })).toEqual({ pushStopped: false, cleared: 0 });
  });

  it("the other tabs' sign-out marker (signout-sync) is not one of the account's keys, so clearing never removes it", () => {
    const store = memoryStorage({ ...ACCOUNT });
    markSignedOut(store, 2_000);
    clearAccountStorage(store);
    expect(store.getItem(SIGNED_OUT_KEY)).toBe("2000");
  });
});

describe("R17: with what earlier versions saved", () => {
  it("a search summary saved before 2026-12-26 is gone after sign-out; My list stays", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    vi.stubGlobal("window", { dispatchEvent: () => true });
    try {
      const { save, load } = await import("@/lib/workspace/local");
      store.setItem("vv-summary:7", JSON.stringify({ at: "2026-12-24T10:00:00Z", great: 1, good: 0, best: null }));
      expect(save({ version: 1, cars: [] })).toBe(true);
      expect(store.getItem("vv-summary:7")).not.toBeNull();
      await beforeSignOut({ sw: null, store, removeDevice: async () => null });
      expect(store.getItem("vv-summary:7")).toBeNull();
      expect(load()).toEqual({ version: 1, cars: [] });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
