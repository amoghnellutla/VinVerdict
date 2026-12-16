"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { STATUS_WORD, type AreaStatus } from "@/lib/decision";

// A word as well as a color and a mark, so the status never depends on color alone.
const STATUS: Record<AreaStatus, { word: string; text: string; mark: string }> = {
  stop: { word: STATUS_WORD.stop, text: "text-bad", mark: "!" },
  verify: { word: STATUS_WORD.verify, text: "text-warn", mark: "?" },
  ok: { word: STATUS_WORD.ok, text: "text-good", mark: "✓" },
  unchecked: { word: STATUS_WORD.unchecked, text: "text-muted", mark: "–" },
};

/**
 * One row of the report: a title, what it found in one line and its status, closed by default; the evidence and the
 * tools open beneath it. A native <details>, so it works with the keyboard and screen readers, prints open (see
 * PrintButton) and opens for links into it (reveal.ts). `alert` is the serious findings in the row: a new one opens
 * the row once, and after that it stays as the buyer leaves it (a background refresh never reopens it).
 */
export function ReportRow({
  id,
  title,
  line,
  status,
  unknown = [],
  alert = "",
  children,
}: {
  id: string;
  title: string;
  line: ReactNode;
  status: AreaStatus | null;
  unknown?: string[];
  alert?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!alert || seen.current.has(alert)) return;
    seen.current.add(alert);
    if (ref.current) ref.current.open = true;
  }, [alert]);
  const s = status ? STATUS[status] : null;
  return (
    <details ref={ref} id={id} className="report-row group scroll-mt-4 border-b border-border">
      <summary className="flex min-h-14 cursor-pointer list-none items-start gap-3 px-1 py-3.5 [&::-webkit-details-marker]:hidden sm:px-2">
        <span className="min-w-0 grow">
          <h2 className="text-[1.08rem] font-semibold leading-snug">{title}</h2>
          <span className="mt-0.5 block text-[0.93rem] text-muted [overflow-wrap:anywhere]">{line}</span>
        </span>
        {s && (
          <span className={`flex shrink-0 items-center gap-1.5 pt-0.5 text-sm font-semibold ${s.text}`}>
            <span aria-hidden className="nums">{s.mark}</span>
            {s.word}
          </span>
        )}
        <svg aria-hidden viewBox="0 0 20 20" className="mt-1 size-4 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none">
          <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <div className="report-row-body space-y-8 px-1 pb-8 pt-1 sm:px-2">
        {unknown.length > 0 && (
          <div className="rounded-md border border-border bg-surface-muted px-4 py-3 text-sm">
            <p className="font-semibold">Not checked yet</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
              {unknown.map((u) => <li key={u}>{u}</li>)}
            </ul>
          </div>
        )}
        {children}
      </div>
    </details>
  );
}
