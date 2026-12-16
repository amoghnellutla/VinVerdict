import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/PageHeader";
import { signupOpen } from "@/lib/auth/validate";
import { LinkFailed, SignupForm } from "./SignupForm";

export const metadata: Metadata = { title: "Create a free account" };

/**
 * Sign-up (the Hunt Pass plan, Phase 1). Open only while OPEN_SIGNUP=1, read when the site is built: changing it in
 * Vercel takes a redeploy, like every other setting. The action checks it again on every try.
 */
export default function SignupPage() {
  const open = signupOpen(process.env.OPEN_SIGNUP);
  return (
    <div className="mx-auto max-w-sm">
      <PageHeader
        title="Create a free account"
        description={open ? "Save the cars you check, keep your own rules, and come back to them on any device. Free." : "Accounts aren't open yet."}
      />
      <Suspense fallback={null}>
        <LinkFailed />
      </Suspense>
      {open ? (
        <>
          <SignupForm />
          <p className="mt-4 text-sm text-muted">
            Every check stays free without an account. Your account keeps a two-step login, so your saved cars stay yours.
          </p>
        </>
      ) : (
        <p>
          Every check on VinVerdict works without one. <Link href="/" className="link">Check a car</Link>
        </p>
      )}
    </div>
  );
}
