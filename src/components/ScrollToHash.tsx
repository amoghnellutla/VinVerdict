"use client";

import { useEffect } from "react";

/** Brings the address's "#…" into view once this has drawn: a section that streams in isn't there when the page opens. A folded one is opened. */
export function ScrollToHash() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    const el = id ? document.getElementById(id) : null;
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ block: "start" });
  }, []);
  return null;
}
