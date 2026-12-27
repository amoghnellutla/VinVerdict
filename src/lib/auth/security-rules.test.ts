import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * CLAUDE.md's security rules, checked over the source so a new file can't quietly break one:
 *  - every Server Action and route handler checks who is asking (a login, a key, or a "public" reason written here)
 *    before anything else, and rate-limits or allowance-limits what a visitor can reach;
 *  - only public-by-design NEXT_PUBLIC_* values reach the browser, and client files read no other env var;
 *  - no HTML injection sinks (dangerouslySetInnerHTML, innerHTML, insertAdjacentHTML, document.write);
 *  - a raw target="_blank" link only in ExternalLink, or where the file itself allows only http(s) links.
 */

const ROOT = process.cwd();
function files(dir: string, ext = /\.(ts|tsx|js|mjs)$/): string[] {
  const abs = join(ROOT, dir);
  if (statSync(abs).isFile()) return [dir];
  return readdirSync(abs).flatMap((f) => {
    const p = join(dir, f);
    if (p.includes("node_modules") || /[\\/]dist$/.test(p)) return [];
    return statSync(join(ROOT, p)).isDirectory() ? files(p, ext) : ext.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const SRC = files("src");

/** Each exported async function of a file, with its body (up to the next export). */
function exportedFunctions(src: string): { name: string; body: string }[] {
  const at = [...src.matchAll(/export\s+async\s+function\s+(\w+)/g)].map((m) => ({ name: m[1], i: m.index! }));
  return at.map((e, k) => ({ name: e.name, body: src.slice(e.i, k + 1 < at.length ? at[k + 1].i : src.length) }));
}

// Who's asking: a login (two-step), an account with its plan, the AI gate (login or Turnstile + allowance), a private key.
const LOGIN = /\b(currentUser|currentLogin|ownerAccount|account|researcher|gate)\(\)?/;
// Public on purpose, each with its own limit.
const PUBLIC: Record<string, string> = {
  "auth.ts:signInAction": "the login itself (rate-limited per address and per email)",
  "auth.ts:signUpAction": "sign-up (Turnstile + rate limit, only when OPEN_SIGNUP=1)",
  "auth.ts:signOutAction": "ending a session needs no login",
  "mfa.ts:cancelMfaAction": "ending a half-finished login needs no login",
  "decode.ts:decodeVinAction": "NHTSA's free VIN decode for visitors (rate-limited per visitor and per day)",
};

describe("Server Actions check who is asking", () => {
  const actionFiles = files("src/app/actions").filter((f) => /^["']use server["']/m.test(read(f)));

  it("finds the action files", () => {
    expect(actionFiles.length).toBeGreaterThanOrEqual(15);
  });

  for (const f of actionFiles) {
    const base = f.split(/[\\/]/).pop()!;
    for (const fn of exportedFunctions(read(f))) {
      it(`${base}: ${fn.name}`, () => {
        const key = `${base}:${fn.name}`;
        if (PUBLIC[key]) {
          // Public, but limited.
          expect(fn.body, key).toMatch(/rateLimit\(|verifyTurnstile\(|signOut\(/);
          return;
        }
        expect(fn.body, `${key} has no login or gate check`).toMatch(LOGIN);
        // A visitor-reachable action (no owner-only check) is limited too.
        if (!/ownerAccount\(|currentLogin\(/.test(fn.body) && /\baccount\(\)|\bgate\(/.test(fn.body)) expect(fn.body, key).toMatch(/rateLimit\(|gate\(|verifyTurnstile\(|takeGuestAllowance\(/);
      });
    }
  }

  it("the public list names only actions that exist (opposite control)", () => {
    const all = new Set(actionFiles.flatMap((f) => exportedFunctions(read(f)).map((fn) => `${f.split(/[\\/]/).pop()}:${fn.name}`)));
    for (const k of Object.keys(PUBLIC)) expect(all.has(k), k).toBe(true);
  });
});

describe("route handlers check who is asking", () => {
  const routes = SRC.filter((f) => /^src[\\/]app[\\/].*[\\/]route\.ts$/.test(f));
  // Each with how it checks: the PC collector's private key, the Shortcut's bearer key, a login, or the email link's one-time token.
  const CHECK: Record<string, RegExp> = {
    "api/collector": /KEY\.test\(body\.key\)[\s\S]*collectorHash/,
    "api/share": /Bearer[\s\S]*SHARE_KEY\.test\(key\)/,
    "api/lens": /await account\(\)[\s\S]*privileged\(user\)/,
    "auth/confirm": /verifyOtp|exchangeCodeForSession/,
  };

  it("every route is known, and checks before it reads the body", () => {
    expect(routes.length).toBe(Object.keys(CHECK).length);
    for (const r of routes) {
      const name = Object.keys(CHECK).find((k) => r.replace(/\\/g, "/").includes(`app/${k}/route.ts`));
      expect(name, `${r}: a new route needs its check listed here`).toBeTruthy();
      const src = read(r);
      expect(src, r).toMatch(CHECK[name!]);
    }
  });
});

describe("what reaches the browser", () => {
  // Public by design: the Supabase URL and publishable key (RLS protects the data), Turnstile's site key, the VAPID
  // public key and the AI mode switch. A secret must never get the NEXT_PUBLIC_ prefix.
  const ALLOWED = ["NEXT_PUBLIC_AI_MODE", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_TURNSTILE_SITE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY"];

  it("only public-by-design NEXT_PUBLIC_ names are used", () => {
    const used = new Set(SRC.concat(files("extension/src")).flatMap((f) => [...read(f).matchAll(/NEXT_PUBLIC_\w+/g)].map((m) => m[0])));
    for (const n of used) expect(ALLOWED, n).toContain(n);
    expect(used.has("NEXT_PUBLIC_SUPABASE_URL")).toBe(true);
  });

  it("client files read no server env var", () => {
    for (const f of SRC.filter((p) => /^["']use client["']/m.test(read(p)))) {
      for (const m of read(f).matchAll(/process\.env\.(\w+)/g)) expect(m[1], f).toMatch(/^NEXT_PUBLIC_/);
    }
  });
});

describe("no HTML injection sinks; outbound links", () => {
  it("no dangerouslySetInnerHTML, innerHTML, insertAdjacentHTML or document.write in the app, the extension or the service worker", () => {
    for (const f of SRC.concat(files("extension/src"), files("public/sw.js"))) {
      expect(read(f), f).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(/);
    }
  });

  it('a raw target="_blank" only in ExternalLink, or in a file that allows only http(s) links', () => {
    const raw = SRC.filter((f) => /target=["']_blank["']/.test(read(f)));
    expect(raw.some((f) => f.endsWith("ExternalLink.tsx"))).toBe(true);
    for (const f of raw) {
      expect(read(f), f).toMatch(/rel=["']noopener noreferrer["']/);
      expect(read(f), `${f}: guard the href to http(s) or use ExternalLink`).toMatch(/\^https\?:/);
    }
  });
});
