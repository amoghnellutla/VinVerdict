import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { AlertsInbox } from "@/components/push/AlertsInbox";
import { YourPc } from "@/components/agent/YourPc";
import { listInbox } from "@/lib/push/store";

export const metadata: Metadata = { title: "Alerts" };

export default function AlertsPage() {
  return (
    <>
      <OwnerHub
        active="/alerts"
        description="Every car Auto search sent to your phone, and the ones still waiting for 7 AM or 12 PM. A swiped-away notification is never lost: it's here."
      />
      <div className="mb-8">
        <YourPc compact />
      </div>
      <Suspense fallback={<p className="text-muted">Loading your alerts…</p>}>
        <Inbox />
      </Suspense>
    </>
  );
}

async function Inbox() {
  // Request-time only: the login check reads the clock (Cache Components flags it while prerendering).
  await connection();
  const r = await listInbox();
  if (!r.ok) {
    return r.error === "not-set-up" ? (
      <p className="text-muted">Run <code className="[overflow-wrap:anywhere]">supabase/migrations/20261213_push.sql</code> in the Supabase SQL editor once, then reload.</p>
    ) : (
      <p className="text-bad">Couldn&apos;t load your alerts just now. Reload to try again.</p>
    );
  }
  if (!r.value.length) {
    return (
      <p className="max-w-2xl text-lg">
        Nothing yet. When Auto search finds a car worth your time, it lands here and on your phone.{" "}
        <Link href="/settings#notifications" className="link">Turn on phone notifications</Link>.
      </p>
    );
  }
  return <AlertsInbox items={r.value} now={new Date().toISOString()} />;
}
