import type { Metadata } from "next";
import { Suspense } from "react";
import { LabResearch } from "@/components/research/LabResearch";
import { researcher } from "@/lib/ai/researchers";
import { getUsage, MONTHLY_LIMIT } from "@/lib/usage";

export const metadata: Metadata = { title: "VIN research (testing)", robots: { index: false } };

/** Owners only (RESEARCH_USER_IDS): try "Research this VIN online" on any VIN and see exactly what it found. */
export default function LabResearchPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">VIN research: testing</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  if (!(await researcher())) return <p>This page is for the site&apos;s owners only.</p>;
  const used = await getUsage();
  return (
    <>
      <p className="text-muted">
        One free web search (Tavily) for the exact VIN, read by fixed rules: only pages that show this VIN count, each finding is the page&apos;s own words, and
        finding nothing is never proof the car is clean. A VIN searched in the last 30 days shows its saved result without searching again (Search again spends one).
        {used ? ` This month: ${used.tavily} of ${MONTHLY_LIMIT.tavily} free searches used (VinVerdict stops at 95%).` : " The usage meter can't be read: searches are refused until it can."}
      </p>
      <LabResearch />
    </>
  );
}
