/**
 * A browser's Web Push subscription, checked before it's saved or sent to. Pure.
 *
 * The server POSTs to the subscription's address, so an address is accepted only on a real push service (Apple's for
 * an iPhone, Google's for Chrome, Mozilla's, Microsoft's for Edge), over https: a made-up address can't make the server
 * call anything else.
 */

export type Subscription = { endpoint: string; p256dh: string; auth: string };

const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
const B64URL = /^[A-Za-z0-9_-]+=*$/;

export function pushHostAllowed(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

/** The subscription from `JSON.parse(JSON.stringify(pushSubscription))`, or null when anything is off. */
export function parseSubscription(raw: unknown): Subscription | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof r.endpoint === "string" ? r.endpoint : "";
  const p256dh = typeof r.keys?.p256dh === "string" ? r.keys.p256dh : "";
  const auth = typeof r.keys?.auth === "string" ? r.keys.auth : "";
  if (endpoint.length > 1000 || !pushHostAllowed(endpoint)) return null;
  if (p256dh.length < 40 || p256dh.length > 200 || !B64URL.test(p256dh)) return null;
  if (auth.length < 16 || auth.length > 60 || !B64URL.test(auth)) return null;
  return { endpoint, p256dh, auth };
}

/** What the device is, from its browser's description, for the list in Settings ("iPhone", "Chrome on Windows"). */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? "";
  if (/iPhone/.test(s)) return "iPhone";
  if (/iPad/.test(s)) return "iPad";
  if (/Android/.test(s)) return "Android phone";
  const browser = /Edg\//.test(s) ? "Edge" : /Firefox\//.test(s) ? "Firefox" : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : "Browser";
  const os = /Windows/.test(s) ? "Windows" : /Mac OS X/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}
