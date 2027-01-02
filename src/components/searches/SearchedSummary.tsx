import Link from "next/link";
import type { LaneLine, SearchedView } from "@/lib/searches/run-lanes";
import { DownloadText } from "./DownloadText";

const TONE: Record<LaneLine["tone"], string> = { plain: "", warn: "text-warn", muted: "text-muted" };

/**
 * One closed line under Your PC: when a search last finished, or that none has since. Open, it says what each search
 * covered, what stands in the way, and when the next one is due (lib/searches/run-lanes). The full record stays on the PC.
 */
export function SearchedSummary({ view }: { view: SearchedView }) {
  return (
    <details id="searched" className="mt-4 scroll-mt-20 border-y border-border">
      <summary className="cursor-pointer py-2.5 pointer-coarse:py-3">
        <span className={`font-semibold ${view.tone === "warn" ? "text-warn" : ""}`}>{view.head}.</span>
        <span className="text-muted"> What each search covered</span>
      </summary>
      <div className="nums max-w-[76ch] space-y-4 pb-4 pt-1 text-[0.95rem] [overflow-wrap:anywhere]">
        {view.missed && <p className="rounded-md bg-warn-soft px-3 py-2 text-foreground">{view.missed}</p>}
        {view.lanes.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {view.lanes.map((x) => (
              <li key={x.lane} className="grid gap-x-6 py-2 sm:grid-cols-[11rem_1fr]">
                <p className="font-semibold">{x.name}</p>
                <div className="min-w-0">
                  <p><span className={TONE[x.tone]}>{x.state}.</span>{x.detail && ` ${x.detail}`}{x.lane === "nationwide" && x.state === "Switched off" && <> <Link href="/settings#nationwide" className="link">Nationwide rules in Settings</Link></>}</p>
                  {x.last && <p className="text-sm text-muted">{x.last}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {view.nation && (
          <div className="space-y-2">
            <p><span className="font-semibold">Nationwide, as a whole:</span> {view.nation.say} {view.nation.round}</p>
            {view.nation.waits.length > 0 && (
              <>
                <p className="font-semibold">When each site was last read for it</p>
                <ul className="space-y-1">
                  {view.nation.waits.map((w) => <li key={w.site}><span className={w.tone === "warn" ? "text-warn" : ""}>{w.site}:</span> {w.text}</li>)}
                </ul>
              </>
            )}
          </div>
        )}
        {view.note && <p className="text-muted">{view.note}</p>}
        {view.blocker && <p><span className="font-semibold">Main blocker:</span> {view.blocker}</p>}
        <p><span className="font-semibold">Next search:</span> {view.next}</p>
        <DownloadText text={view.audit} file={view.file} label="Download audit" />
      </div>
    </details>
  );
}
