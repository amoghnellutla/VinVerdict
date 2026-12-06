"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * A date and time in the viewer's own time zone. The server doesn't know that zone (Vercel runs in UTC), so the
 * server and the browser's first render show nothing and the time appears once the page is live: no hydration
 * mismatch, and never a date or time from the wrong zone.
 */
export function LocalTime({ iso, options = { dateStyle: "medium", timeStyle: "short" } }: { iso: string; options?: Intl.DateTimeFormatOptions }) {
  const live = useSyncExternalStore(noop, () => true, () => false);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return <time dateTime={iso}>{live ? d.toLocaleString("en-US", options) : ""}</time>;
}
