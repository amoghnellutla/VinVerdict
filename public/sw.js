/*
 * VinVerdict's service worker: shows the notifications VinVerdict sends to the installed app (Web Push), puts the
 * number of unread cars on the app's icon, and opens the car when a notification is tapped.
 *
 * It reads only what VinVerdict's server sent (src/lib/push/send.ts → wire), shows it as plain text, and only ever
 * opens a page of this site. It caches nothing.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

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
  const jobs = [self.registration.showNotification(title, options)];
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
