/*
 * VinVerdict's service worker: shows the notifications VinVerdict sends to the installed app (Web Push), puts the
 * number of unread cars on the app's icon, and opens the car when a notification is tapped.
 *
 * It reads only what VinVerdict's server sent (src/lib/push/send.ts → wire), shows it as plain text, and only ever
 * opens a page of this site.
 *
 * With no signal (at a seller's driveway), it keeps VinVerdict usable:
 *  - a page that can't load opens /offline instead: the at-the-car notes kept on the phone (app/offline). That page
 *    and its own files are saved when the page asks ("cache-offline", lib/offline.ts);
 *  - the on-device readers' files (/ocr: the photo reader and the barcode reader) and the site's built files come from
 *    the network first, and from a saved copy only when the network fails.
 * It saves only this site's own files and the /offline page (which holds nothing personal: it reads the phone's own
 * storage when it opens). Nothing else is cached, and nothing is ever served from the cache while the network works.
 *
 * Each notification is shown once: the server may send a note again when it couldn't record that it went (a retry
 * after a crash), so the tags already shown are kept (just the tag, e.g. "vv-123": nothing personal) and a repeat
 * only refreshes the same notification quietly, with no sound or buzz.
 */

// v2: saved logged out (v1 copies could carry the owner's menu; activate deletes them).
const OFFLINE_CACHE = "vv-offline-v2";
const OCR_CACHE = "vv-ocr-v1";
const OFFLINE_URL = "/offline";
const SEEN_CACHE = "vv-push-seen-v1";
const SEEN_MAX = 200;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      // Caches from an older version of this file.
      for (const name of await caches.keys()) if (name.startsWith("vv-") && name !== OFFLINE_CACHE && name !== OCR_CACHE && name !== SEEN_CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);

/** Save /offline and the built files it loads, so it opens with no signal. */
async function cacheOffline() {
  // Fetched without the login cookie, so the saved copy is always the visitor version: it never carries the owner's
  // menu or anything else of a session, and stays safe to show after a sign-out or to another person on this phone.
  const res = await fetch(OFFLINE_URL, { cache: "no-store", credentials: "omit" });
  if (!res.ok || res.redirected || new URL(res.url).pathname !== OFFLINE_URL) return false;
  const html = await res.clone().text();
  const files = [...new Set([...html.matchAll(/\/_next\/static\/[A-Za-z0-9_\-./~%]+/g)].map((m) => m[0]))].slice(0, 300);
  const fresh = await caches.open(OFFLINE_CACHE + "-new");
  await fresh.put(OFFLINE_URL, res);
  const got = await Promise.all(files.map((f) => fresh.add(f).then(() => true, () => false)));
  if (got.includes(false)) {
    await caches.delete(OFFLINE_CACHE + "-new");
    return false;
  }
  // Swap in the complete copy (a half-saved page would open blank).
  await caches.delete(OFFLINE_CACHE);
  const done = await caches.open(OFFLINE_CACHE);
  const ready = await caches.open(OFFLINE_CACHE + "-new");
  for (const req of await ready.keys()) await done.put(req, await ready.match(req));
  await caches.delete(OFFLINE_CACHE + "-new");
  return true;
}

self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "cache-offline" || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil(cacheOffline().then((ok) => port.postMessage({ ok }), () => port.postMessage({ ok: false })));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE_URL, { cacheName: OFFLINE_CACHE })) || Response.error()));
    return;
  }
  const isOcr = url.pathname.startsWith("/ocr/");
  if (!isOcr && !url.pathname.startsWith("/_next/static/")) return;
  event.respondWith(
    fetch(req).then(
      (res) => {
        // A copy of the readers' files for when there's no signal (kept once; a new copy replaces it when it changes).
        if (isOcr && res.ok && res.type === "basic") {
          const copy = res.clone();
          event.waitUntil(
            (async () => {
              const c = await caches.open(OCR_CACHE);
              const had = await c.match(req);
              const same = had && had.headers.get("content-length") === copy.headers.get("content-length") && had.headers.get("etag") === copy.headers.get("etag");
              if (!same) await c.put(req, copy);
            })().catch(() => {}),
          );
        }
        return res;
      },
      async () => (await caches.match(req)) || Response.error(),
    ),
  );
});

/** A path on this site only ("/alerts#n12"); anything else opens the inbox. */
function samePath(url) {
  try {
    const u = new URL(url, self.location.origin);
    return u.origin === self.location.origin ? u.pathname + u.search + u.hash : "/alerts";
  } catch {
    return "/alerts";
  }
}

const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * Shows a car note once: the same note again (same tag and title: a retried send) replaces it silently instead of
 * alerting again; a digest that grew since (a new title) alerts as usual. Only the server's note tags count ("vv-123",
 * "vv-digest-123", "vv-more-123"; never the Settings test). Something is always shown (a push with no notification
 * can cost the app its push permission).
 */
async function showOnce(title, options) {
  const tag = options.tag;
  if (!tag || !/^vv-(?:digest-|more-)?\d+$/.test(tag)) return self.registration.showNotification(title, options);
  let seen = null;
  const key = `/__push-seen/${encodeURIComponent(tag)}/${encodeURIComponent(title)}`;
  try {
    seen = await caches.open(SEEN_CACHE);
  } catch {
    seen = null;
  }
  const again = seen ? !!(await seen.match(key).catch(() => undefined)) : false;
  await self.registration.showNotification(title, again ? { ...options, silent: true, renotify: false } : options);
  if (seen && !again) {
    try {
      await seen.put(key, new Response("1"));
      const keys = await seen.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - SEEN_MAX))) await seen.delete(old);
    } catch {
      // the next repeat just alerts again
    }
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "VinVerdict", body: event.data ? event.data.text() : "" };
  }
  const title = text(data.title, 120) || "VinVerdict";
  const options = {
    body: text(data.body, 600),
    tag: text(data.tag, 80) || undefined,
    data: { url: samePath(data.url || "/alerts") },
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    timestamp: Date.now(),
  };
  const jobs = [showOnce(title, options)];
  // The red number on the app's icon (iPhone 16.4+, Chrome): the cars he hasn't opened yet.
  const n = Number(data.badge);
  if (Number.isInteger(n) && n > 0 && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(n).catch(() => {}));
  event.waitUntil(Promise.all(jobs));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = samePath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).origin !== self.location.origin) continue;
        await w.focus();
        // An open VinVerdict window goes to the car (a real navigation, so the inbox loads fresh).
        if ("navigate" in w) return w.navigate(path).catch(() => self.clients.openWindow(path));
        return;
      }
      return self.clients.openWindow(path);
    })(),
  );
});
