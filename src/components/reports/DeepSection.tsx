import Link from "next/link";
import { ScrollToHash } from "@/components/ScrollToHash";
import { DeepAnswer } from "@/components/searches/DeepAnswer";
import { deepState, deepWords, type DeepState } from "@/lib/searches/deep-complete";
import type { DeepShown } from "@/lib/searches/deep-result";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/**
 * A car's deep check on its own report page, where every "Deep check results" link lands (id "deep"): how complete it
 * is, its answer, and the full buyer's report when one is kept. With no deep check it says so. Not printed: the printed
 * report has its own set of pages.
 */
export function DeepSection({ d, state, asking, miles, now, twin = false, full, held = null }: {
  d: DeepShown | null;
  /** What the car asks now. */
  asking: number;
  /** The miles it says now, when it does. */
  miles?: number | null;
  now: Date;
  /** What the board's decision makes of it, when there is one. */
  state?: DeepState;
  /** The check read another listing of the same VIN. */
  twin?: boolean;
  /** The full report on the Deep checks page, only when it's there. */
  full: { href: string; at: string } | null;
  /** What keeps the car off Best so far now; null when it's on it. */
  held?: string | null;
}) {
  return (
    <section id="deep" aria-labelledby="deep-title" className="mt-8 scroll-mt-24 border-t border-border pt-4 print-hidden">
      <h2 id="deep-title" className="text-lg font-semibold">Deep check results</h2>
      {d ? (
        <>
          <p className="mt-1 max-w-[68ch] text-sm text-muted">{deepWords(state ?? deepState(d, asking, now, miles))}.{twin ? " It read another listing of this same VIN, so that seller's price and terms can differ." : ""}</p>
          <DeepAnswer d={d} asking={asking} held={held} />
        </>
      ) : (
        <p className="mt-1 text-muted">{full ? "No deep check from the last few runs. An earlier one's full report is kept." : "Not deep-checked yet."}</p>
      )}
      {full && <p className="mt-3"><Link href={full.href} className="link font-semibold">Read the full buyer&apos;s report ({day(full.at)})</Link></p>}
      <ScrollToHash />
    </section>
  );
}
