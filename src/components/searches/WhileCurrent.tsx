"use client";

import type { ReactNode } from "react";
import { useMinute } from "./useMinute";

/** A page's "best" answer, for as long as it holds (`holdsUntil`): after that, on a page left open, it says so instead. */
export function WhileCurrent({ until, children }: { until: string | null; children: ReactNode }) {
  const now = useMinute();
  if (!until || !now || now.getTime() < Date.parse(until)) return children;
  return (
    <div role="status" className="mt-3">
      <p className="text-xl font-semibold">This answer is out of date.</p>
      <p className="mt-1">This car met every check when the page loaded. Its last check is now too old to count.</p>
      <button type="button" className="btn btn-secondary mt-2 print:hidden" onClick={() => location.reload()}>Check again</button>
    </div>
  );
}
