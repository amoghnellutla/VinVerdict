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
import { cappedUnder, cleanDeep, rulesUnder, withRules } from "@/lib/searches/deep-result";
import { storedReport } from "@/lib/buyer-report/clean";
import { reportAnchor } from "@/lib/buyer-report/report";
import { placeSold, linkedDeep, sharedDeep, type DeepOption } from "@/lib/searches/car-options";
import { alertState, recordFor, type AlertState } from "@/lib/push/alert-state";
import { notedPrice, recommends } from "@/lib/push/policy";
import { noteKind, noteNow } from "@/lib/profile/alerts";
import { rowFor } from "@/lib/profile/view";
import { listingKey } from "@/lib/searches/run-view";
import { listingKeys, vinOfCar } from "@/lib/searches/deep-lookup";
import { twinsByVin } from "@/lib/searches/eligibility";
import { placeOf } from "@/lib/searches/place";
import { cleanRecoverRows } from "@/lib/searches/recover";
import { BOARD_UNREAD, badNewsAt, heldAt, rowAt, standingAt } from "@/lib/searches/standing";
import { listSearches } from "@/lib/searches/store";
import { deepLinks, policyOnce, runsOnce } from "../searches/board-data";
import { boardOrNull, loadProfile } from "../searches/load";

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
        Nothing yet. When a car passes every check, it lands here and on your phone.{" "}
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
  const [rules, withdrawn, links, board] = await Promise.all([shared.length ? myRulesAction().then((x) => x?.rules ?? null) : null, inboxWithdrawn(r.value), deepLinks(), listSearches().then((s) => boardOrNull(s.ok ? s.value : null), () => null)]);
  // A note that recommends its car keeps its good word only while the board's own decision clears it. A listing he
  // shared himself is held only when the board knows the car and holds it: its answer is the check he asked for. A "To
  // check" note stands until the board knows bad news ("accident history unavailable" once 4 accidents are on record).
  const held: Record<number, string> = {};
  // The nationwide rules' notes are read against their own board, and only when there are any.
  const own = r.value.some((n) => noteKind(n.title)) ? await listSearches().then((s) => (s.ok ? loadProfile(s.value) : undefined)).catch(() => undefined) : null;
  for (const n of r.value) {
    if (!n.url || withdrawn[n.id]) continue;
    if (n.kind !== "shared" && noteKind(n.title)) {
      const key = listingKey(n.url);
      const row = own ? rowFor(own.input, (x) => [x.url, ...x.alsoOn.map((a) => a.url)].some((u) => listingKey(u) === key))?.row ?? null : null;
      const why = own === undefined && noteKind(n.title) !== "fix" ? BOARD_UNREAD : noteNow(n.title, row, !!own);
      if (why) held[n.id] = why;
      continue;
    }
    const s = n.kind === "shared" ? (board ? standingAt(board, n.url) : null) : null;
    const why = n.kind === "shared" ? (s && !s.best ? s.reason : null) : recommends(n.title) ? heldAt(board, n.url) : n.title.startsWith("To check: ") ? badNewsAt(board, n.url) : null;
    if (why) held[n.id] = why;
  }
  // What became of each car since: the board's decision now, and the PC's record of what it's doing about it.
  const states: Record<number, AlertState> = {};
  // Where each one is sold, from its stored listing.
  const places: Record<number, string> = {};
  for (const n of board ? r.value : []) { const x = n.url ? rowAt(board!, n.url) : null; const at = x && placeSold(x.r.car); if (at) places[n.id] = at; }
  const now = new Date();
  if (board) {
    const runs = await runsOnce().catch(() => null);
    const [newest = [], ...earlier] = (runs?.ok ? runs.value : []).filter((x) => Array.isArray(x.report.recover)).map((x) => cleanRecoverRows(x.report.recover));
    const twins = twinsByVin(board.items);
    for (const n of r.value) {
      if (!n.url || n.kind === "shared" || noteKind(n.title)) continue;
      const x = rowAt(board, n.url);
      const at = x ? placeOf({ r: x.r, decision: x.decision, deep: board.deepOf(x.r), others: twins.get(vinOfCar(x.r)) }, now) : null;
      const s = alertState({ why: withdrawn[n.id] ?? held[n.id] ?? null, x, section: at?.section ?? null, group: at?.group, row: recordFor(newest, x ? listingKeys(x.r) : [listingKey(n.url)], earlier.flat()), was: notedPrice(n), made: n.created_at, now });
      if (s) states[n.id] = s;
    }
  }
  const answers: Record<number, ReactNode> = {};
  const policy = shared.length ? await policyOnce() : null;
  for (const { id, d } of shared) answers[id] = <DeepAnswer d={cappedUnder(policy, withRules(d, rulesUnder(policy, rules)))} asking={d.price} held={held[id]} />;
  // A deep check's buyer's report is read on the Deep checks page: the note links to its place there.
  const reports: Record<number, string> = {};
  for (const n of r.value) {
    const report = storedReport(n.detail);
    if (report) reports[n.id] = `/reports#${reportAnchor(report.key)}`;
  }
  // Each note's deep check: the answer drawn in the note itself, the one kept for its listing, or its full report.
  const deep: Record<number, DeepOption> = {};
  for (const n of r.value) {
    const own = shared.find((x) => x.id === n.id);
    const o = own ? sharedDeep(own.d, `#deep-n${n.id}`, now) : linkedDeep(links, n.url) ?? (reports[n.id] ? { href: reports[n.id], note: "earlier check" } : null);
    if (o) deep[n.id] = o;
  }
  // The browser gets the notes without their stored detail (drawn above on the server, or on /reports).
  const items = r.value.map((n) => ({ ...n, detail: undefined }));
  return <AlertsInbox items={items} now={now.toISOString()} answers={answers} withdrawn={withdrawn} held={held} states={states} reports={reports} deep={deep} places={places} />;
}
