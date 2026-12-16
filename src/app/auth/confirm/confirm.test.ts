import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The confirmation email's landing route: a good link logs the new account in (then the two-step page); anything else
// goes back to sign-up, which says the link didn't work. Odd values never reach Supabase.
const verifyOtp = vi.fn();
const exchangeCodeForSession = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createSupabase: async () => ({ auth: { verifyOtp, exchangeCodeForSession } }) }));

const { GET } = await import("./route");
const go = async (q: string) => (await GET(new NextRequest(`https://vinverdict.example/auth/confirm${q}`))).headers.get("location");

describe("/auth/confirm", () => {
  beforeEach(() => {
    verifyOtp.mockReset().mockResolvedValue({ error: null });
    exchangeCodeForSession.mockReset().mockResolvedValue({ error: null });
  });

  it("a good token or code: on to the two-step page", async () => {
    expect(await go("?token_hash=pkce_abcdef1234567890&type=signup")).toBe("https://vinverdict.example/mfa");
    expect(verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "pkce_abcdef1234567890" });
    expect(await go("?code=0b5e1c1e-7c1a-4c55-9d3a-2a7f0f6b9a11")).toBe("https://vinverdict.example/mfa");
  });

  it("a used, expired or odd link: back to sign-up, and odd values never reach Supabase", async () => {
    verifyOtp.mockResolvedValue({ error: { message: "expired" } });
    expect(await go("?token_hash=pkce_abcdef1234567890&type=signup")).toBe("https://vinverdict.example/signup?link=failed");
    verifyOtp.mockClear();
    for (const q of ["", "?type=signup", "?token_hash=abc&type=signup", "?token_hash=pkce_abcdef1234567890&type=recovery", "?code=<script>alert(1)</script>"]) {
      expect(await go(q)).toBe("https://vinverdict.example/signup?link=failed");
    }
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
  });
});
