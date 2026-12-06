import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { CollectorSetup, NewSearchForm, SearchRowActions } from "@/components/searches/SearchControls";
import { LastLook } from "@/components/searches/LastLook";
import { mi, usd } from "@/lib/format";
import { collectorKeyInfo, listSearches } from "@/lib/searches/store";

export const metadata: Metadata = { title: "Auto search" };

export default function SearchesPage() {
  return (
    <>
      <OwnerHub
        active="/searches"
        description="Say what you're shopping for. Every day VinVerdict searches the whole US (dealers and private sellers) and your PC adds Facebook Marketplace and Craigslist; every car found is checked (VIN, scam signs, price) and ranked out the door."
      />
      <Suspense fallback={<p className="text-muted">Loading your searches…</p>}>
        <Searches />
      </Suspense>
    </>
  );
}

const ago = (iso: string | null) => {
  if (!iso) return "not yet";
  const h = Math.round((Date.now() - Date.parse(iso)) / 3_600_000);
  return h < 1 ? "just now" : h < 48 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
};

async function Searches() {
  // "How long ago" reads the clock: render per request (Cache Components).
  await connection();
  const [r, key] = await Promise.all([listSearches(), collectorKeyInfo()]);
  if (!r.ok && r.reason === "not-set-up") return <SetupSteps />;
  if (!r.ok) return <p className="text-bad">Couldn&apos;t load your searches just now. Reload to try again.</p>;
  return (
    <div className="space-y-10">
      <section>
        <h2 className="section-title">New search</h2>
        <NewSearchForm />
      </section>
      <section>
        <h2 className="section-title">Your searches</h2>
        {r.value.length === 0 ? (
          <p className="text-muted">None yet. Add one above, for example a Camry Hybrid, 2020 to 2024, up to $15,000, 15,000 miles a year or less.</p>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {r.value.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
                <div className="min-w-0">
                  <Link href={`/searches/${s.id}`} className="link text-lg font-semibold">{s.name}</Link>
                  {!s.active && <span className="tag ml-2 bg-surface-muted text-muted">Paused</span>}
                  <p className="text-sm text-muted">
                    {s.minYear}–{s.maxYear} {s.make} {s.model}{s.hybrid ? " Hybrid" : ""}
                    {s.maxPrice ? ` · up to ${usd(s.maxPrice)}` : ""}{s.maxMiles ? ` · up to ${mi(s.maxMiles)}` : ""}
                    {s.maxPerYear ? ` · ${s.maxPerYear.toLocaleString("en-US")} miles a year or less` : ""}
                    {s.seller !== "all" ? ` · ${s.seller === "dealer" ? "dealers" : "private sellers"} only` : ""}{s.cleanTitle ? " · clean title" : ""}
                  </p>
                  <p className="text-sm text-muted">Dealers and private sellers: {ago(s.lastDealerRun)}. Facebook and Craigslist (your PC): {ago(s.lastCollectorRun)}.</p>
                  <LastLook id={s.id} />
                </div>
                <SearchRowActions id={s.id} active={s.active} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="section-title">Facebook Marketplace and Craigslist, automatically</h2>
        <CollectorSetup hasKey={key.ok && !!key.value} lastUsed={key.ok && key.value ? key.value.lastUsed : null} />
      </section>
    </div>
  );
}

function SetupSteps() {
  return (
    <div className="card max-w-2xl">
      <p className="font-semibold">One step before the first search: create its tables in Supabase.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>Open supabase.com, sign in, and open the VinVerdict project.</li>
        <li>In the left menu click <strong>SQL Editor</strong>, then <strong>New query</strong>.</li>
        <li>Open <code>supabase/migrations/20261206_saved_searches.sql</code> from the project, copy all of it, and paste it in.</li>
        <li>Click <strong>Run</strong> (bottom right). It should say &quot;Success. No rows returned&quot;.</li>
        <li>Come back here and reload this page.</li>
      </ol>
    </div>
  );
}
