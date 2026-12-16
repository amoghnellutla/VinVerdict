"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { CONFIRM_PATH, LOGIN_PATH, MFA_PATH, parseCredentials, parseSignup, safeNext, signupOpen } from "@/lib/auth/validate";
import { verifyTurnstile } from "@/lib/guest/turnstile";
import { clientIp } from "@/lib/client-ip";
import { rateLimit } from "@/lib/rate-limit";
import { OWNER_HINT_COOKIE } from "@/lib/supabase/config";
import { createSupabase } from "@/lib/supabase/server";

/** `email` refills the field after a failed try (React resets the form). */
export type SignInState = { error: string | null; email?: string };

const TRIES_PER_MINUTE = 5;
const WRONG = "Email or password is wrong.";
const UNREACHABLE = "Couldn't reach the login service. Try again in a moment.";
const TOO_MANY = "Too many tries. Wait a minute and try again.";

/**
 * Email + password login. Accounts come from the sign-up page once it's open
 * (OPEN_SIGNUP=1), else only from the Supabase dashboard.
 *
 * Every failure that could reveal whether an account exists gives the same
 * message. The password is never logged.
 */
export async function signInAction(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const creds = parseCredentials(formData);
  if ("error" in creds) return { error: creds.error };
  const fail = (error: string): SignInState => ({ error, email: creds.email });

  const ip = await clientIp();
  if (!rateLimit(`login:ip:${ip}`, TRIES_PER_MINUTE, 60_000) || !rateLimit(`login:email:${creds.email}`, TRIES_PER_MINUTE, 60_000)) {
    return fail(TOO_MANY);
  }

  try {
    const supabase = await createSupabase();
    const { error } = await supabase.auth.signInWithPassword(creds);
    if (error) {
      if (error.status === 429) return fail(TOO_MANY);
      if (!error.status || error.status >= 500) {
        console.error("signIn failed", error.status ?? "no status", error.code ?? "");
        return fail(UNREACHABLE);
      }
      return fail(WRONG);
    }
  } catch (err) {
    console.error("signIn failed", err instanceof Error ? err.message : "unknown error");
    return fail(UNREACHABLE);
  }

  // Straight to the two-step page, at its own address. Redirecting to the page asked for (and letting the proxy
  // send a password-only login on to /mfa) left the browser at "/" showing the code form: the code was then sent
  // to "/", the page moved on, but the finished login wasn't kept, so the owner got the visitor version until
  // they entered the code again on /mfa (found 2026-12-05 with the test owner account).
  // redirect() works by throwing, so it stays outside the try block.
  const next = safeNext(formData.get("next"));
  redirect(next === "/" ? MFA_PATH : `${MFA_PATH}?next=${encodeURIComponent(next)}`);
}

export type SignUpState = { status: "idle" | "sent" } | { status: "error"; message: string; email?: string };

const SENT_LIMIT = 3;

/**
 * A new free account (the Hunt Pass plan, Phase 1), only while OPEN_SIGNUP=1. Checks the fields, the rate limit and
 * the "I'm human" check, then asks Supabase to make the account and email a confirmation link (to CONFIRM_PATH).
 * The answer is the same whether or not the email already has an account, so the form can't be used to find out.
 * The password is never logged.
 */
export async function signUpAction(_prev: SignUpState, formData: FormData): Promise<SignUpState> {
  if (!signupOpen(process.env.OPEN_SIGNUP)) return { status: "error", message: "Sign-up isn't open yet." };
  const creds = parseSignup(formData);
  if ("error" in creds) return { status: "error", message: creds.error, email: typeof formData.get("email") === "string" ? String(formData.get("email")).slice(0, 254) : undefined };
  const fail = (message: string): SignUpState => ({ status: "error", message, email: creds.email });

  const ip = await clientIp();
  if (!rateLimit(`signup:ip:${ip}`, SENT_LIMIT, 10 * 60_000) || !rateLimit(`signup:email:${creds.email}`, SENT_LIMIT, 60 * 60_000)) {
    return fail("Too many sign-ups from here for now. Try again later.");
  }
  if (!(await verifyTurnstile(formData.get("cf-turnstile-response"), "signup"))) {
    return fail("Please complete the \"I'm human\" check, then press Create account again.");
  }

  const h = await headers();
  const host = h.get("host");
  const proto = h.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return fail(UNREACHABLE);
  try {
    const supabase = await createSupabase();
    const { error } = await supabase.auth.signUp({ ...creds, options: { emailRedirectTo: `${proto}://${host}${CONFIRM_PATH}` } });
    if (error) {
      if (error.status === 429) return fail(TOO_MANY);
      // A weak or leaked password (Supabase's own check): said, so they can pick another.
      if (error.code === "weak_password") return fail("Pick a stronger password: that one is too easy to guess or has appeared in a data leak.");
      if (!error.status || error.status >= 500) {
        console.error("signUp failed", error.status ?? "no status", error.code ?? "");
        return fail(UNREACHABLE);
      }
      // Anything else (e.g. sign-ups turned off in Supabase): said plainly, and logged without the email.
      console.error("signUp refused", error.status, error.code ?? "");
      return fail("Couldn't create the account just now. Try again later.");
    }
  } catch (err) {
    console.error("signUp failed", err instanceof Error ? err.message : "unknown error");
    return fail(UNREACHABLE);
  }
  return { status: "sent" };
}

export async function signOutAction(): Promise<void> {
  try {
    const supabase = await createSupabase();
    await supabase.auth.signOut({ scope: "local" });
  } catch (err) {
    console.error("signOut failed", err instanceof Error ? err.message : "unknown error");
  }
  // Logged out on purpose: no "your login has ended" notice afterwards.
  (await cookies()).delete(OWNER_HINT_COOKIE);
  redirect(LOGIN_PATH);
}
