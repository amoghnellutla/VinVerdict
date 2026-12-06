import type { Metadata } from "next";
import { Suspense } from "react";
import { LabResearch } from "@/components/research/LabResearch";
import { researcher } from "@/lib/ai/researchers";
import { getUsage, MONTHLY_LIMIT } from "@/lib/usage";
import { allResearch } from "@/lib/ai/research-store";
import { scorecard } from "@/lib/ai/research-facts";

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
  const [used, all] = await Promise.all([getUsage(), allResearch()]);
  const card = all ? scorecard(all) : null;
  return (
    <>
      <p className="text-muted">
        One free web search (Tavily) for the exact VIN, read by fixed rules: only pages that show this VIN count, each finding is the page&apos;s own words, and
        finding nothing is never proof the car is clean. A VIN searched in the last 30 days shows its saved result without searching again (Search again spends one).
        {used ? ` This month: ${used.tavily} of ${MONTHLY_LIMIT.tavily} free searches used (VinVerdict stops at 95%).` : " The usage meter can't be read: searches are refused until it can."}
      </p>
      {card && card.total > 0 && (
        <div className="card">
          <h2 className="font-semibold">Scorecard: how often research found a record</h2>
          <p className="text-sm text-muted">{card.records} of {card.total} researched VINs had a salvage, total-loss, theft, flood or damage record online. If the rules work, flagged cars find records far more often than the random pick.</p>
          <table className="nums mt-2 w-full text-left text-sm">
            <thead><tr className="text-muted"><th className="py-1 pr-2">Why it was researched</th><th className="pr-2">Researched</th><th>Had a record</th></tr></thead>
            <tbody>
              {card.rows.map((r) => (
                <tr key={r.group} className="border-t border-border"><td className="py-1 pr-2">{r.group}</td><td className="pr-2">{r.researched}</td><td>{r.records} ({Math.round((r.records / r.researched) * 100)}%)</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <LabResearch />
    </>
  );
}
