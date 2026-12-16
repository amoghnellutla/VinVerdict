import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Analyzer } from "@/components/analyzer/Analyzer";
import { cookies } from "next/headers";
import { account, privileged } from "@/lib/plan/entitlements";
import { OWNER_HINT_COOKIE } from "@/lib/supabase/config";
import { playData } from "@/lib/demo/play";

// The page's Server Actions (check, price & history lookup) may take up to ~25 s when listing sites are slow.
export const maxDuration = 30;

export default function CheckListingPage() {
  return (
    <Suspense fallback={<Analyzer guest intro={<GuestIntro />} outro={<Points />} play={playData()} />}>
      <ForViewer />
    </Suspense>
  );
}

// What a search engine or chatbot can't give you (the full comparison is on /why).
const POINTS = [
  { title: "Looks up this exact car.", text: "NHTSA decodes the VIN and checks it against the ad, and the past listings of it that MarketCheck recorded are pulled with their price and miles." },
  { title: "Shows where every fact came from.", text: "Each recall, owner complaint, price and warning links to the public record or listing behind it." },
  { title: "Reads the ad for scams.", text: "More than 50 checks on the seller's own words, each tied to FBI, FTC or NICB guidance, and measured for false alarms on honest ads." },
];

function Headline() {
  return (
    <>
      <h1 className="rise text-[2.6rem] leading-[1.02] sm:text-[4.25rem]">Is this used car worth it?</h1>
      <p className="rise d1 mt-4 max-w-xl text-xl text-muted">
        Paste the listing, a few screenshots or just the VIN. See the scam warning signs, an estimated price and what to check next, with the public record behind each.
      </p>
    </>
  );
}

/** The demo's opening: the question, then three ways to play with it (components/play). */
function GuestIntro() {
  return (
    <div className="mb-8 print:hidden">
      <Headline />
      <p className="rise d2 mt-4 text-sm text-muted">
        Free, no sign-up. Nothing you paste is saved. <Link href="/security" className="link">How it&apos;s secured</Link> ·{" "}
        <Link href="/accuracy" className="link">How accurate it is</Link>
      </p>
    </div>
  );
}

function Points() {
  return (
    <section className="mt-14 border-t border-border pt-8 print:hidden">
      <ul className="grid gap-6 sm:grid-cols-3">
        {POINTS.map((p) => (
          <li key={p.title}>
            <p className="font-bold">{p.title}</p>
            <p className="mt-1 text-[0.95rem] text-muted">{p.text}</p>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm">
        Already at the dealer? <Link href="/deal" className="link font-semibold">Check their numbers before you sign</Link>: add-ons to refuse, fees, tax
        and the loan payment, line by line.
      </p>
      <p className="mt-2 text-sm">
        <Link href="/why" className="link">How this compares with Google and AI chatbots</Link>
      </p>
    </section>
  );
}

function OwnerIntro() {
  return (
    <div className="mb-8 print:hidden">
      <Headline />
    </div>
  );
}

/** A login gets the full app (its live lookups rationed unless it's the owner's or a Hunt Pass); anyone else the demo. */
async function ForViewer() {
  // Request-time only: the login check reads the clock (Cache Components flags it while prerendering).
  await connection();
  const owner = await account();
  if (owner) return <Analyzer guest={!privileged(owner)} intro={<OwnerIntro />} play={playData()} />;
  // This browser was the owner's, but the login has ended: say so, instead of quietly showing the visitor version.
  const wasOwner = (await cookies()).has(OWNER_HINT_COOKIE);
  return (
    <>
      {wasOwner && (
        <p role="status" className="mb-6 rounded-lg border border-warn bg-warn-soft px-4 py-3 text-foreground print:hidden">
          <strong>Your owner login has ended</strong>, so this is the visitor version, with its daily limits.{" "}
          <Link href="/login" className="link font-semibold">Log in again</Link>
        </p>
      )}
      <Analyzer guest intro={<GuestIntro />} outro={<Points />} play={playData()} />
    </>
  );
}
