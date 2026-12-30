import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { HeldBoard } from "@/components/searches/HeldBoard";
import { ScrollToHash } from "@/components/ScrollToHash";
import { ProfileGroups } from "@/components/searches/ProfileBoard";
import { RunFound } from "@/components/searches/RunFound";
import { listInbox } from "@/lib/push/store";
import { placeAndCost } from "@/lib/searches/board-view";
import { oneLimitPreview, type SavedSearch } from "@/lib/searches/match";
import { sellerMessage } from "@/lib/searches/review";
import { listSearches } from "@/lib/searches/store";
import { loadBoard, loadLastRun, loadProfile, LOOK_ON } from "../load";
import { heldLists } from "./lists";

export const metadata: Metadata = { title: "Why cars were held" };

/** Every car that isn't on Best so far, by what holds it, and what the last run found. The owner's own page. */
export default function HeldPage() {
  return (
    <>
      <OwnerHub active="/searches" description="The cars your searches found that aren't picks: what each one still needs, what is known against it, or which of your rules leaves it out." />
      <p className="mb-6"><Link href="/searches" className="link">Back to Best so far</Link></p>
      <Suspense fallback={<p className="text-muted">Loading the held cars…</p>}>
        <Held />
      </Suspense>
    </>
  );
}

async function Held() {
  // The decisions read the clock: render per request (Cache Components).
  await connection();
  const r = await listSearches();
  if (!r.ok) return <p className="text-bad">Couldn&apos;t load your searches just now, so nothing is known about their cars. Reload to try again.</p>;
  if (!r.value.some((s) => s.active)) return <p className="text-muted">No search is on. Add one, or resume one, on Auto search.</p>;
  return (
    <div className="space-y-10">
      <HeldCars searches={r.value} />
      <Suspense fallback={null}>
        <LastRunFound searches={r.value} />
      </Suspense>
    </div>
  );
}

async function HeldCars({ searches }: { searches: SavedSearch[] }) {
  const [board, inbox] = await Promise.all([loadBoard(searches), listInbox()]);
  const profile = LOOK_ON ? await loadProfile(searches, undefined, board) : null;
  const held = <HeldBoard view={board.view} lists={heldLists({ ...board, notes: inbox.ok ? inbox.value : [] })} anchors={!profile} />;
  return (
    <div className="space-y-10">
      {LOOK_ON && <p className="max-w-[70ch] text-sm text-muted">A car that only asks too much is counted as excluded here. If it&apos;s worth waiting for, Auto search lists it under &ldquo;Waiting for a better price&rdquo;.</p>}
      {profile && <ProfileGroups groups={profile.board.groups} />}
      {held}
      <ScrollToHash />
    </div>
  );
}

/** The cars of the collector's last run that aren't picks, each with why. */
async function LastRunFound({ searches }: { searches: SavedSearch[] }) {
  const run = await loadLastRun(searches);
  if (run.state !== "ok") return run.state === "none" ? null : <p className="text-sm text-muted">The collector&apos;s last run couldn&apos;t be read just now.</p>;
  const { view, reviewed, deep, zip } = run;
  // The message asking each seller for the VIN and the title, with out the door in the buyer's state.
  const messages = new Map(
    view.closest.map((c) => {
      const r = c.r!;
      const { otdAt } = placeAndCost(r, zip);
      return [r.url, sellerMessage(r, reviewed.filter((x) => x.searchId === r.searchId), (p) => {
        const o = otdAt(p);
        return o ? Math.round(o.total) : null;
      })];
    }),
  );
  // "Why didn't this match?": a just-outside car with the one limit of its own search that would let it in (a preview).
  const previews = new Map(
    (view.left.find((g) => g.reason === "outside")?.cars ?? []).flatMap((c) => {
      const s = c.r && searches.find((x) => x.id === c.r!.searchId);
      const p = s ? oneLimitPreview({ ...c.r!.car, price: c.r!.price }, s) : null;
      return p ? [[c.r!.url, p.text] as const] : [];
    }),
  );
  return <RunFound view={view} messages={messages} deep={deep} previews={previews} />;
}
