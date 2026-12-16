import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { MFA_PATH, SIGNUP_PATH } from "@/lib/auth/validate";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Where a new account's confirmation email lands (sign-up, the Hunt Pass plan Phase 1). Supabase's link carries either
 * a one-time token (`token_hash` + `type`, the email template's own link) or a `code` (its default link, PKCE). Either
 * is checked with Supabase, which logs the account in with the password step done; the proxy then sends it to the
 * two-step page, where it sets up its authenticator. A link that fails goes back to sign-up, which says so.
 */
const TYPES: readonly EmailOtpType[] = ["signup", "email"];

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  const failed = NextResponse.redirect(new URL(`${SIGNUP_PATH}?link=failed`, request.url));
  try {
    const supabase = await createSupabase();
    if (tokenHash && /^[A-Za-z0-9_-]{10,200}$/.test(tokenHash) && type && TYPES.includes(type)) {
      const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
      if (error) return failed;
    } else if (code && /^[A-Za-z0-9_-]{10,200}$/.test(code)) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) return failed;
    } else {
      return failed;
    }
  } catch (err) {
    console.error("confirm failed", err instanceof Error ? err.message : "unknown error");
    return failed;
  }
  return NextResponse.redirect(new URL(MFA_PATH, request.url));
}
