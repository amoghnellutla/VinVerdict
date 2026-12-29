import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { PushSetup } from "@/components/push/PushSetup";
import { ShareSetup } from "@/components/share/ShareSetup";
import { NationwideSetting } from "@/components/settings/NationwideSetting";
import { PatientSetting } from "@/components/settings/PatientSetting";
import { RulesSetting } from "@/components/settings/RulesSetting";
import { SearchesFromRules } from "@/components/settings/SearchesFromRules";
import { ZipSetting } from "@/components/settings/ZipSetting";
import { listCars } from "@/lib/cars/store";
import { ownerAccount } from "@/lib/plan/entitlements";
import { isProfileSearch, NATIONWIDE_SEDAN } from "@/lib/profile/policy";
import { policyReadings, policyRequires, scheduleWords } from "@/lib/profile/words";
import { outboxReady } from "@/lib/push/store";
import { listSearches } from "@/lib/searches/store";
import { getUsage, MONTHLY_LIMIT } from "@/lib/usage";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <>
      <OwnerHub active="/settings" description="Your home ZIP, notifications on your phone, your rules for a car to buy, and the status of VinVerdict's data sources." />
      <section>
        <h2 className="section-title">Location</h2>
        <ZipSetting />
      </section>
      <section className="mt-10 border-t border-border pt-8" id="notifications">
        <h2 className="section-title">Phone notifications</h2>
        <PushSetup />
      </section>
      <section className="mt-10 border-t border-border pt-8" id="share">
        <h2 className="section-title">Share from your iPhone</h2>
        <ShareSetup />
      </section>
      <section className="mt-10 border-t border-border pt-8" id="rules">
        <h2 className="section-title">My rules</h2>
        <RulesSetting />
        <SearchesFromRules />
        <PatientSetting />
        <Suspense fallback={null}>
          <Nationwide />
        </Suspense>
      </section>
      <section className="mt-10 border-t border-border pt-8">
        <h2 className="section-title">Setup status</h2>
        <Suspense fallback={<p className="text-muted">Checking…</p>}>
          <Status />
        </Suspense>
      </section>
    </>
  );
}

/** The nationwide sedan search, the owner's only: nobody else is shown it. */
async function Nationwide() {
  await connection();
  if (!(await ownerAccount())) return null;
  const all = await listSearches();
  // Unread searches can't say whether it's on, and a switch that may lie is worse than none.
  if (!all.ok) return all.reason === "not-set-up" ? null : <p className="mt-8 text-muted">Nationwide sedans couldn&apos;t load just now. Reload the page to try again.</p>;
  const mine = all.value.filter(isProfileSearch).sort((a, b) => a.id - b.id);
  const on = mine.find((s) => s.active);
  const own = on ?? mine[0] ?? null;
  const notes = on ? await outboxReady() : null;
  return (
    <NationwideSetting s={{
      state: on ? "on" : own ? "paused" : "off", requires: policyRequires(NATIONWIDE_SEDAN),
      readings: policyReadings(NATIONWIDE_SEDAN, own?.zip ?? null), schedule: scheduleWords(NATIONWIDE_SEDAN, new Date()), notes: notes?.ok ? true : notes?.error === "not-set-up" ? false : null,
    }} />
  );
}

async function Status() {
  // Request-time only: the login check reads the clock (Cache Components flags it while prerendering).
  await connection();
  const [cars, usage] = await Promise.all([listCars(), getUsage()]);
  const keys = { marketcheck: !!process.env.MARKETCHECK_API_KEY, autodev: !!process.env.AUTODEV_API_KEY };
  const rows: [string, boolean, string][] = [
    ["Saved cars (My cars, Compare, price drops)", cars.ok, cars.ok ? `${cars.value.length} saved` : "Run supabase/migrations/20261109_checked_cars.sql (docs/SETUP.md step 8)"],
    ["Usage meter", usage !== null, usage ? `${usage.marketcheck}/${MONTHLY_LIMIT.marketcheck} MarketCheck, ${usage.autodev}/${MONTHLY_LIMIT.autodev} Auto.dev this month` : "Run supabase/migrations/20261109_api_usage.sql"],
    ["MarketCheck key (price model, ended listings)", keys.marketcheck, keys.marketcheck ? "Set" : "Add MARKETCHECK_API_KEY"],
    ["Auto.dev key (live listing, cars for sale)", keys.autodev, keys.autodev ? "Set" : "Add AUTODEV_API_KEY"],
  ];
  return (
    <ul className="divide-y divide-border border-y border-border">
      {rows.map(([label, ok, note]) => (
        <li key={label} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3">
          <span>
            <span className={`mr-2 font-semibold ${ok ? "text-good" : "text-warn"}`}>{ok ? "✓" : "!"}</span>
            {label}
          </span>
          <span className="nums text-muted">{note}</span>
        </li>
      ))}
    </ul>
  );
}
