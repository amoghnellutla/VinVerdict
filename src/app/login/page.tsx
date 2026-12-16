import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { SIGNUP_PATH, signupOpen } from "@/lib/auth/validate";
import { LoginForm, LoginFormWithNext } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <div className="mx-auto max-w-sm">
      <PageHeader title="Log in" description={signupOpen(process.env.OPEN_SIGNUP) ? "Your saved cars and rules, on any device." : "VinVerdict is private for now."} />
      <Suspense fallback={<LoginForm next={null} />}>
        <LoginFormWithNext />
      </Suspense>
      {signupOpen(process.env.OPEN_SIGNUP) && (
        <p className="mt-4 text-sm text-muted">
          New here? <Link href={SIGNUP_PATH} className="link">Create a free account</Link>
        </p>
      )}
    </div>
  );
}
