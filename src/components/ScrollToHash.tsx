"use client";

import { useEffect } from "react";

/** Brings the address's "#…" into view once this has drawn: a section that streams in isn't there when the page opens. */
export function ScrollToHash() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);
  return null;
}
