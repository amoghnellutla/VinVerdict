import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/**
 * The real public/sw.js, run in a sandbox with a fake network and fake caches (G13: sign out in one tab, resume a
 * second tab offline). Rules checked: owner pages and API answers are never cached or served from a cache; with no
 * signal a page opens only the saved /offline notes page; that copy is saved without the login cookie.
 */
const ORIGIN = "https://vv.test";
const SOURCE = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");

type FakeRes = { ok: boolean; status: number; redirected: boolean; url: string; body: string; headers: Headers; type: string; clone(): FakeRes; text(): Promise<string> };
const res = (url: string, body: string, o: Partial<FakeRes> = {}): FakeRes => {
  const r: FakeRes = {
    ok: true, status: 200, redirected: false, url, body, headers: new Headers(), type: "basic",
    clone: () => ({ ...r }),
    text: async () => body,
    ...o,
  };
  return r;
};

function load(opts: { online: boolean; pages?: Record<string, FakeRes> }) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const fetches: { url: string; init?: RequestInit }[] = [];
  const store = new Map<string, Map<string, FakeRes>>();
  const key = (r: unknown) => new URL(typeof r === "string" ? r : (r as { url: string }).url, ORIGIN).href;
  const net = async (r: unknown, init?: RequestInit): Promise<FakeRes> => {
    const url = key(r);
    fetches.push({ url, init });
    if (!opts.online) throw new TypeError("Failed to fetch");
    const path = new URL(url).pathname;
    return opts.pages?.[path] ?? res(url, `network ${path}`);
  };
  const cacheOf = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name)!;
    return {
      put: async (r: unknown, v: FakeRes) => void m.set(key(r), v),
      add: async (r: unknown) => void m.set(key(r), await net(r)),
      match: async (r: unknown) => m.get(key(r)),
      keys: async () => [...m.keys()],
    };
  };
  const caches = {
    open: async (n: string) => cacheOf(n),
    keys: async () => [...store.keys()],
    delete: async (n: string) => store.delete(n),
    match: async (r: unknown, o?: { cacheName?: string }) => {
      for (const [n, m] of store) if (!o?.cacheName || o.cacheName === n) { const hit = m.get(key(r)); if (hit) return hit; }
      return undefined;
    },
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, f: (e: unknown) => void) => void (handlers[t] = f),
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => [], openWindow: async () => {} },
    registration: { showNotification: async () => {} },
    navigator: {},
  };
  vm.runInNewContext(SOURCE, { self, caches, fetch: net, URL, Response, Headers, Promise, MessageChannel, console });

  /** Dispatch a fetch; undefined = the worker left it to the browser (no cache involved). */
  const request = async (path: string, init: { mode?: string; method?: string; headers?: Record<string, string> } = {}) => {
    let answer: Promise<unknown> | undefined;
    const waits: Promise<unknown>[] = [];
    handlers.fetch({
      request: { url: new URL(path, ORIGIN).href, method: init.method ?? "GET", mode: init.mode ?? "cors", headers: new Headers(init.headers) },
      respondWith: (p: Promise<unknown>) => void (answer = p),
      waitUntil: (p: Promise<unknown>) => void waits.push(p),
    });
    const out = answer ? await answer : undefined;
    await Promise.all(waits);
    return out as FakeRes | Response | undefined;
  };
  const saveOffline = async () => {
    let ok: unknown;
    const waits: Promise<unknown>[] = [];
    handlers.message({ data: { type: "cache-offline" }, ports: [{ postMessage: (m: { ok: boolean }) => (ok = m.ok) }], waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
    return ok;
  };
  const activate = async () => {
    const waits: Promise<unknown>[] = [];
    handlers.activate({ waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
  };
  const cached = () => [...store.entries()].flatMap(([n, m]) => [...m.keys()].map((k) => `${n} ${new URL(k).pathname}`));
  return { request, saveOffline, activate, cached, fetches, store, setOnline: (v: boolean) => (opts.online = v) };
}

const OWNER = ["/searches/12", "/searches", "/alerts", "/settings", "/car/3", "/checked", "/compare"];

describe("service worker: owner pages and the offline fallback (G13)", () => {
  it("online, owner pages come from the network and nothing is cached", async () => {
    const sw = load({ online: true });
    for (const p of OWNER) {
      const r = (await sw.request(p, { mode: "navigate" })) as FakeRes;
      expect(r.body).toBe(`network ${p}`);
    }
    expect(sw.cached()).toEqual([]);
  });

  it("owner data requests (RSC, API, Server Actions) are never answered by the worker", async () => {
    const sw = load({ online: false });
    expect(await sw.request("/searches/12?_rsc=abc", { headers: { RSC: "1" } })).toBeUndefined();
    expect(await sw.request("/api/share")).toBeUndefined();
    expect(await sw.request("/api/collector/runs")).toBeUndefined();
    expect(await sw.request("/searches/12", { method: "POST", mode: "navigate", headers: { "next-action": "x" } })).toBeUndefined();
    expect(await sw.request("https://evil.example/x", { mode: "navigate" })).toBeUndefined();
    expect(sw.cached()).toEqual([]);
  });

  it("the saved /offline page is fetched without the login cookie and stored alone with its built files", async () => {
    const html = '<html><script src="/_next/static/chunks/app.js"></script><link href="/_next/static/css/a.css"></html>';
    const sw = load({ online: true, pages: { "/offline": res(`${ORIGIN}/offline`, html) } });
    expect(await sw.saveOffline()).toBe(true);
    const page = sw.fetches.find((f) => new URL(f.url).pathname === "/offline")!;
    expect(page.init).toMatchObject({ credentials: "omit", cache: "no-store" });
    expect(sw.cached().sort()).toEqual(["vv-offline-v2 /_next/static/chunks/app.js", "vv-offline-v2 /_next/static/css/a.css", "vv-offline-v2 /offline"]);
  });

  it("a /offline that answered with a redirect (e.g. to /login) is not saved", async () => {
    const sw = load({ online: true, pages: { "/offline": res(`${ORIGIN}/login`, "login", { redirected: true }) } });
    expect(await sw.saveOffline()).toBe(false);
    expect(sw.cached()).toEqual([]);
  });

  it("offline, any page (owner or not) opens only the saved /offline notes page, never a saved owner page", async () => {
    const html = "<html>notes</html>";
    const sw = load({ online: true, pages: { "/offline": res(`${ORIGIN}/offline`, html) } });
    await sw.saveOffline();
    // The owner browses (online): nothing of theirs is kept.
    for (const p of OWNER) await sw.request(p, { mode: "navigate" });
    sw.setOnline(false);
    for (const p of [...OWNER, "/", "/mine"]) {
      const r = (await sw.request(p, { mode: "navigate" })) as FakeRes;
      expect(r.body).toBe(html);
    }
    expect(sw.cached().filter((c) => !c.includes("/_next/static/") && !c.endsWith("/offline"))).toEqual([]);
  });

  it("offline with nothing saved, a page fails like the browser's own offline error (no stale copy)", async () => {
    const sw = load({ online: false });
    const r = (await sw.request("/searches/12", { mode: "navigate" })) as Response;
    expect(r.type).toBe("error");
  });

  it("built files: network first, a saved copy only when offline", async () => {
    const html = '<script src="/_next/static/chunks/app.js"></script>';
    const sw = load({ online: true, pages: { "/offline": res(`${ORIGIN}/offline`, html) } });
    await sw.saveOffline();
    const online = (await sw.request("/_next/static/chunks/app.js")) as FakeRes;
    expect(online.body).toBe("network /_next/static/chunks/app.js");
    sw.setOnline(false);
    expect(((await sw.request("/_next/static/chunks/app.js")) as FakeRes).body).toBe("network /_next/static/chunks/app.js");
    expect(((await sw.request("/_next/static/chunks/other.js")) as Response).type).toBe("error");
  });

  it("an update deletes the older offline copy (which could hold the owner's menu)", async () => {
    const sw = load({ online: true });
    sw.store.set("vv-offline-v1", new Map([[`${ORIGIN}/offline`, res(`${ORIGIN}/offline`, "old owner menu")]]));
    sw.store.set("vv-ocr-v1", new Map());
    await sw.activate();
    expect([...sw.store.keys()]).toEqual(["vv-ocr-v1"]);
  });
});
