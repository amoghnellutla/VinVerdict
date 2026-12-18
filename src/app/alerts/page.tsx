import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { AlertsInbox } from "@/components/push/AlertsInbox";
import { YourPc } from "@/components/agent/YourPc";
import { inboxWithdrawn } from "@/lib/push/recheck";
import { listInbox } from "@/lib/push/store";
import type { ReactNode } from "react";
import { myRulesAction } from "@/app/actions/rules";
import { DeepAnswer } from "@/components/searches/DeepAnswer";
import { cleanDeep, withRules } from "@/lib/searches/deep-result";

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
  // A listing he shared from his phone carries VinVerdict's whole answer; his saved rules are applied again (they win).
  const shared = r.value.flatMap((n) => {
    const d = n.kind === "shared" ? cleanDeep(n.detail) : null;
    return d ? [{ id: n.id, d }] : [];
  });
  // Car notes checked again now, as the collector does when they're due: one withdrawn then is stored as "sent".
  const [rules, withdrawn] = await Promise.all([shared.length ? myRulesAction().then((x) => x?.rules ?? null) : null, inboxWithdrawn(r.value)]);
  const answers: Record<number, ReactNode> = {};
  for (const { id, d } of shared) answers[id] = <DeepAnswer d={withRules(d, rules)} asking={d.price} />;
  return <AlertsInbox items={r.value} now={new Date().toISOString()} answers={answers} withdrawn={withdrawn} />;
}
