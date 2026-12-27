import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { SIGNUP_PATH, signupOpen } from "@/lib/auth/validate";
import { LoginForm, LoginFormWithNext } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

/** What a visitor sent here from an owner page reads: the checker itself is public, only the owner's tools aren't. */
const OWNER_ONLY_NOTE = "Auto Search is currently owner-only. You can still check a listing for free.";

export default function LoginPage() {
  const open = signupOpen(process.env.OPEN_SIGNUP);
  return (
    <div className="mx-auto max-w-sm">
      <PageHeader title="Log in" description={open ? "Your saved cars and rules, on any device." : OWNER_ONLY_NOTE} />
      <Suspense fallback={<LoginForm next={null} />}>
        <LoginFormWithNext />
      </Suspense>
      {open && (
        <p className="mt-4 text-sm text-muted">
          New here? <Link href={SIGNUP_PATH} className="link">Create a free account</Link>
        </p>
      )}
      <p className="mt-6">
        <Link href="/" className="btn btn-secondary w-full">Check a listing for free</Link>
      </p>
    </div>
  );
}
