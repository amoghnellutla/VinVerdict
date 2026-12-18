import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { ExamplesPlayground } from "@/components/examples/ExamplesPlayground";
import { ReplayDemo } from "@/components/examples/ReplayDemo";

export const metadata: Metadata = {
  title: "Try the rules on five examples",
  description: "Change a fictional listing or a seller's message and watch VinVerdict's real rules respond: a dealer package, a second mileage claim, a split payment request, a withdrawn inspection, a fuel-data outage. Then a two-car replay: a dealer fee, a history record, another car's quote and a failed source.",
};

export default function ExamplesPage() {
  return (
    <>
      <PageHeader
        title="Try the rules on five examples"
        description="Each example runs VinVerdict's real parser and rules in your browser on a made-up listing. Nothing is looked up, saved or counted toward any limit, and nothing here mixes with a car you check."
      />
      <p className="-mt-2 mb-6 text-sm text-muted">
        Further down: <a href="#replay" className="link">a two-car replay</a> where a dealer fee, a history record, another car&apos;s quote and a site that can&apos;t be read each change, or don&apos;t change, which car leads.
      </p>
      <ExamplesPlayground />
      <ReplayDemo />
      <p className="mt-12 text-sm text-muted">
        The listings, dealers, quotes, records and messages are fictional. Price estimates and the EPA figure are fixed example values, not lookups.{" "}
        <Link href="/" className="link">Check a real listing</Link>
      </p>
    </>
  );
}
