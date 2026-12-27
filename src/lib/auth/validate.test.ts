import { describe, expect, it } from "vitest";
import { isOwnerOnlyPath, isPublicPath, parseCredentials, parseSignup, signupOpen, parseFactorId, parseTotpCode, safeNext } from "./validate";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/compare")).toBe("/compare");
    expect(safeNext("/car/abc123?tab=price")).toBe("/car/abc123?tab=price");
  });

  it("blocks redirects to other sites and odd input", () => {
    for (const bad of [
      "https://evil.example", "//evil.example", "/\\evil.example", "\\\\evil.example", "javascript:alert(1)",
      "/ok\n", "/a b", "evil.example", "", null, undefined, 42, "/" + "a".repeat(600),
    ]) {
      expect(safeNext(bad)).toBe("/");
    }
  });

  it("blocks dot segments that rebuild a //host path after normalising (found 2026-12-18: /mfa?next=/.//evil.example)", () => {
    for (const bad of ["/.//evil.example", "/..//evil.example", "/a/..//evil.example", "/%2e//evil.example", "/./%2e//evil.example?x=1"]) {
      expect(safeNext(bad)).toBe("/");
    }
    // Encoded slashes stay a single path on this site.
    expect(safeNext("/%2F%2Fevil.example")).toBe("/%2F%2Fevil.example");
    // Every answer is a same-site path a browser can't read as another host.
    for (const raw of ["/.//x", "/./\\x", "/searches/12?next=//evil", "/a/../b", "/\t/evil", "/%5C%5Cevil"]) {
      const out = safeNext(raw);
      expect(out.startsWith("/")).toBe(true);
      expect(out.startsWith("//") || out.startsWith("/\\")).toBe(false);
      expect(new URL(out, "https://vinverdict.example").origin).toBe("https://vinverdict.example");
    }
  });

  it("returns the owner to the page they asked for", () => {
    expect(safeNext("/searches/12")).toBe("/searches/12");
    expect(safeNext("/searches/12?sort=price")).toBe("/searches/12?sort=price");
  });

  it("never sends you back to the login page", () => {
    expect(safeNext("/login")).toBe("/");
    expect(safeNext("/login?next=/x")).toBe("/");
  });
});

describe("isPublicPath", () => {
  it("only the login page is public", () => {
    expect(isPublicPath("/login")).toBe(true);
    for (const p of ["/", "/search", "/login/x", "/LOGIN", "/car/1"]) expect(isPublicPath(p)).toBe(false);
  });
});

describe("parseCredentials", () => {
  it("accepts a normal email and password, lower-casing the email", () => {
    expect(parseCredentials(form({ email: " Amogh@Example.com ", password: "pw 1" }))).toEqual({ email: "amogh@example.com", password: "pw 1" });
  });

  it("rejects missing or malformed fields", () => {
    expect(parseCredentials(form({ email: "", password: "x" }))).toHaveProperty("error");
    expect(parseCredentials(form({ email: "a@b.co" }))).toHaveProperty("error");
    expect(parseCredentials(form({ email: "not-an-email", password: "x" }))).toEqual({ error: "That email doesn't look right." });
    expect(parseCredentials(form({ email: "a@b.co", password: "x".repeat(129) }))).toEqual({ error: "Email or password is wrong." });
  });
});

describe("two-step login input", () => {
  it("accepts only 6-digit codes", () => {
    expect(parseTotpCode("123456")).toBe("123456");
    expect(parseTotpCode("123 456")).toBe("123456");
    expect(parseTotpCode("123-456")).toBe("123456");
    for (const bad of ["12345", "1234567", "abcdef", "", null, 123456, "1".repeat(50), "12345６"]) expect(parseTotpCode(bad)).toBeNull();
  });

  it("accepts only UUID factor ids", () => {
    expect(parseFactorId("3F2504E0-4F89-11D3-9A0C-0305E82C3301")).toBe("3f2504e0-4f89-11d3-9a0c-0305e82c3301");
    for (const bad of ["", "abc", "3f2504e0-4f89-11d3-9a0c-0305e82c3301' or 1=1", null]) expect(parseFactorId(bad)).toBeNull();
  });

  it("never redirects back to the two-step page", () => {
    expect(safeNext("/mfa")).toBe("/");
    expect(safeNext("/mfa?next=/x")).toBe("/");
  });
});

describe("isOwnerOnlyPath (the owner's own tools; other logins go to My cars)", () => {
  it("covers Auto search, Alerts, Settings, the lab and Search, and nothing else", () => {
    for (const p of ["/searches", "/searches/12", "/searches/market", "/alerts", "/reports", "/reports/car", "/settings", "/lab/research", "/search"]) expect(isOwnerOnlyPath(p)).toBe(true);
    for (const p of ["/", "/checked", "/car/3", "/shortlist", "/compare", "/deal", "/searchesx", "/reportsx", "/mine"]) expect(isOwnerOnlyPath(p)).toBe(false);
  });
});

describe("sign-up (accounts for everyone)", () => {
  const f = (email: string, password: string) => {
    const d = new FormData();
    d.set("email", email);
    d.set("password", password);
    return d;
  };
  it("is open only when OPEN_SIGNUP is exactly 1", () => {
    expect(signupOpen("1")).toBe(true);
    expect(signupOpen(" 1 ")).toBe(true);
    for (const v of [undefined, "", "0", "true", "yes"]) expect(signupOpen(v)).toBe(false);
  });
  it("the sign-up and confirm pages are open to everyone", () => {
    expect(isPublicPath("/signup")).toBe(true);
    expect(isPublicPath("/auth/confirm")).toBe(true);
    expect(isPublicPath("/auth/other")).toBe(false);
  });
  it("asks for a real email and a password of 10+ characters that isn't the email", () => {
    expect(parseSignup(f(" Buyer@Example.com ", "correct horse battery"))).toEqual({ email: "buyer@example.com", password: "correct horse battery" });
    expect(parseSignup(f("buyer@example", "correct horse battery"))).toEqual({ error: "That email doesn't look right." });
    expect(parseSignup(f("buyer@example.com", "short"))).toEqual({ error: "Use a password of at least 10 characters." });
    expect(parseSignup(f("buyer@example.com", "x".repeat(129)))).toEqual({ error: "Use a password of at most 128 characters." });
    expect(parseSignup(f("buyer@example.com", "Buyer@Example.com"))).toEqual({ error: "Use a password that isn't your email." });
    expect(parseSignup(new FormData())).toEqual({ error: "Enter your email and a password." });
  });
});
