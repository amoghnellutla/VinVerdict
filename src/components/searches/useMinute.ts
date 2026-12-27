"use client";

import { useSyncExternalStore } from "react";

/** Timers stop while a phone's tab sleeps, so the clock is read again whenever the page is looked at. */
function subscribe(tick: () => void) {
  const timer = setInterval(tick, 15_000);
  const events: [EventTarget, string][] = [[document, "visibilitychange"], [window, "pageshow"], [window, "focus"]];
  for (const [on, name] of events) on.addEventListener(name, tick);
  return () => {
    clearInterval(timer);
    for (const [on, name] of events) on.removeEventListener(name, tick);
  };
}

/** The time now, by the minute, on a page that may have been open for days; null while the server's page is taken over. */
export function useMinute(): Date | null {
  const minute = useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 60_000), () => null);
  return minute === null ? null : new Date(minute * 60_000);
}
