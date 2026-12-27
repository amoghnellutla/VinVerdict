/**
 * Pure checks for the login form (no network). Used by the sign-in Server
 * Action and by the proxy, and unit-tested on their own.
 */

export const LOGIN_PATH = "/login";
/** Second login step (authenticator code). Open to a password-only session, nothing else is. */
export const MFA_PATH = "/mfa";

/** Making an account (only once OPEN_SIGNUP=1), and where its confirmation email lands. */
export const SIGNUP_PATH = "/signup";
export const CONFIRM_PATH = "/auth/confirm";

/** The login and sign-up pages: open to everyone, and a logged-in user is sent on from them. */
export function isPublicPath(pathname: string): boolean {
  return pathname === LOGIN_PATH || pathname === SIGNUP_PATH || pathname === CONFIRM_PATH;
}

/** Sign-up is open only when OPEN_SIGNUP is exactly "1" (Vercel and .env.local); anything else is closed. */
export const signupOpen = (v: string | undefined): boolean => v?.trim() === "1";

export const MIN_PASSWORD = 10;

/** The sign-up form: a real email and a password of 10 to 128 characters that isn't the email. */
export function parseSignup(form: FormData): Credentials | { error: string } {
  const email = form.get("email");
  const password = form.get("password");
  if (typeof email !== "string" || typeof password !== "string") return { error: "Enter your email and a password." };
  const e = email.trim().toLowerCase();
  if (!e || !password) return { error: "Enter your email and a password." };
  if (e.length > 254 || !EMAIL.test(e)) return { error: "That email doesn't look right." };
  if (password.length < MIN_PASSWORD) return { error: `Use a password of at least ${MIN_PASSWORD} characters.` };
  if (password.length > 128) return { error: "Use a password of at most 128 characters." };
  if (password.trim().toLowerCase() === e) return { error: "Use a password that isn't your email." };
  return { email: e, password };
}

/**
 * The public demo: pages a visitor can use without an account (nothing they
 * do is saved, paid lookups are rationed in the Server Actions). Everything
 * else (My cars, Compare, Search, Settings, car pages) needs the owner's
 * two-step login.
 */
export const DEMO_PATHS = ["/", "/mine", "/shortlist", "/security", "/share", "/why", "/accuracy", "/scam-signs", "/examples", "/deal", "/collect", "/api/collector", "/api/share", "/offline"] as const;
// /api/collector is the owner's PC collector (no browser login): it refuses anything without the owner's collector key.
// /api/share is the iPhone Shortcut (no browser login): it refuses anything without the owner's share key, which can
// only ask his PC to check a listing.

/**
 * The owner's own tools: Auto search (and its PC collector), Alerts, Deep checks (the buyer's reports), Settings (collector, agent and share keys), the
 * research lab and the hidden Search. Other logins are sent to My cars (the proxy); every action there checks again.
 */
const OWNER_ONLY = /^\/(?:searches|alerts|reports|settings|lab|search)(?:\/|$)/;

export function isOwnerOnlyPath(pathname: string): boolean {
  return OWNER_ONLY.test(pathname);
}

/** The Car guide is public too: /cars, /cars/<make> and /cars/<make>/<model> (not the owner's /car/[id]). */
const CAR_GUIDE = /^\/cars(?:\/[a-z0-9-]+){0,2}\/?$/;

export function isDemoPath(pathname: string): boolean {
  return (DEMO_PATHS as readonly string[]).includes(pathname) || CAR_GUIDE.test(pathname);
}

/**
 * Where to send someone after they log in. Only a path on this site is
 * allowed, so `/login?next=https://evil.example` (an "open redirect") can't
 * bounce a user to another site. Anything odd falls back to "/".
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return "/";
  // Must be a plain path: "/x", not "//host", "/\\host" or "http://host".
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  // No control characters or whitespace tricks.
  if (/[\u0000-\u001f\u007f\s\\]/.test(raw)) return "/";
  const base = "http://vinverdict.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return "/";
  }
  if (url.origin !== base) return "/";
  // Dot segments can rebuild "//host" after the first check: "/.//evil.example" and "/a/..//evil.example" both
  // normalise to the path "//evil.example", which a browser reads as another site.
  if (url.pathname.startsWith("//")) return "/";
  if (isPublicPath(url.pathname) || url.pathname === MFA_PATH) return "/";
  return url.pathname + url.search;
}

/** A 6-digit authenticator code, with spaces or dashes removed. */
export function parseTotpCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 20) return null;
  const code = raw.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}

/** Supabase factor ids are UUIDs. */
export function parseFactorId(raw: unknown): string | null {
  return typeof raw === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw) ? raw.toLowerCase() : null;
}

export type Credentials = { email: string; password: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Checks the login form fields. Returns a short message on bad input. */
export function parseCredentials(form: FormData): Credentials | { error: string } {
  const email = form.get("email");
  const password = form.get("password");
  if (typeof email !== "string" || typeof password !== "string") return { error: "Enter your email and password." };
  const e = email.trim().toLowerCase();
  if (!e || !password) return { error: "Enter your email and password." };
  if (e.length > 254 || !EMAIL.test(e)) return { error: "That email doesn't look right." };
  if (password.length > 128) return { error: "Email or password is wrong." };
  return { email: e, password };
}
