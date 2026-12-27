"use client";

import { useActionState, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { signInAction, type SignInState } from "@/app/actions/auth";
import { OFFLINE_MESSAGE, reachOr } from "@/lib/auth/form-call";

const input = "field mt-1";

const initial: SignInState = { error: null };

/** Reads ?next= from the URL (needs a Suspense boundary on a static page). */
export function LoginFormWithNext() {
  return <LoginForm next={useSearchParams().get("next")} />;
}

/** The server checks `next` again (safeNext), so a crafted link can't redirect off-site. */
export function LoginForm({ next }: { next: string | null }) {
  // A dropped connection answers with a message and keeps the email (it would otherwise replace the page).
  const [state, action, pending] = useActionState(
    (prev: SignInState, form: FormData) => reachOr(() => signInAction(prev, form), { error: OFFLINE_MESSAGE, email: String(form.get("email") ?? "").slice(0, 254) }),
    initial,
  );
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  // After a failed try, the keyboard lands where the fix goes: the password (the email is refilled), else the email.
  useEffect(() => {
    if (state.error) (state.email ? password : email).current?.focus();
  }, [state]);
  return (
    <form action={action} className="card space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div>
        <label htmlFor="email" className="font-semibold">
          Email
        </label>
        <input
          key={state.email ?? ""}
          ref={email}
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          defaultValue={state.email}
          className={input}
        />
      </div>
      <div>
        <label htmlFor="password" className="font-semibold">
          Password
        </label>
        <input
          ref={password}
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          className={input}
        />
      </div>
      {state.error && (
        <p id="login-error" role="alert" className="text-sm text-bad">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="btn btn-primary w-full"
      >
        {pending ? "Logging in…" : "Log in"}
      </button>
    </form>
  );
}
