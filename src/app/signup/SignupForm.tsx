"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState, useState } from "react";
import { signUpAction, type SignUpState } from "@/app/actions/auth";
import { Turnstile } from "@/components/Turnstile";
import { LOGIN_PATH, MIN_PASSWORD } from "@/lib/auth/validate";

const initial: SignUpState = { status: "idle" };

/** A confirmation link that didn't work lands back here (?link=failed, app/auth/confirm): said, with what to do. */
export function LinkFailed() {
  if (useSearchParams().get("link") !== "failed") return null;
  return (
    <p role="alert" className="mb-4 rounded-lg border border-warn bg-warn-soft px-4 py-3">
      That confirmation link didn&apos;t work: it may have been used already or expired. Sign up again with the same email
      for a new one, or <Link href={LOGIN_PATH} className="link">log in</Link> if you already confirmed.
    </p>
  );
}

/** A new free account: email, password, the "I'm human" check. The server checks everything again. */
export function SignupForm() {
  const [state, action, pending] = useActionState(signUpAction, initial);
  const [token, setToken] = useState<string | null>(null);
  // A fresh "I'm human" check after every try (each token works once).
  const [attempt, setAttempt] = useState(0);

  if (state.status === "sent") {
    return (
      <div role="status" className="card space-y-3">
        <p className="font-semibold">Check your email.</p>
        <p>
          We sent a link to confirm the address. Open it on this device; it brings you back here to set up the second
          login step (an authenticator app, like the one your bank uses).
        </p>
        <p className="text-sm text-muted">No email after a few minutes? Look in spam, or sign up again with the same address.</p>
      </div>
    );
  }

  return (
    <form
      action={(f) => {
        setAttempt((n) => n + 1);
        setToken(null);
        return action(f);
      }}
      className="card space-y-4"
    >
      <div>
        <label htmlFor="email" className="font-semibold">
          Email
        </label>
        <input
          key={state.status === "error" ? (state.email ?? "") : ""}
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          defaultValue={state.status === "error" ? state.email : undefined}
          className="field mt-1"
        />
      </div>
      <div>
        <label htmlFor="password" className="font-semibold">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD}
          maxLength={128}
          aria-describedby="password-help"
          className="field mt-1"
        />
        <p id="password-help" className="mt-1 text-sm text-muted">
          At least {MIN_PASSWORD} characters. A password manager&apos;s is best.
        </p>
      </div>
      <Turnstile key={attempt} action="signup" onToken={setToken} />
      {state.status === "error" && (
        <p role="alert" className="text-sm text-bad">
          {state.message}
        </p>
      )}
      <button type="submit" disabled={pending || !token} className="btn btn-primary w-full">
        {pending ? "Creating your account…" : "Create account"}
      </button>
      <p className="text-sm text-muted">
        Have an account? <Link href={LOGIN_PATH} className="link">Log in</Link>
      </p>
    </form>
  );
}
