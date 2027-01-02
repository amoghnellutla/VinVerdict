"use client";

import { useState } from "react";
import { deepCheckAction } from "@/app/actions/deep-check";

/**
 * "Deep check" on a car of his (never drawn for a visitor: components/CarOptions). It takes up to a minute, says so, and opens
 * the answer. `paste`: a car his searches never stored goes to the checker instead, filled in, which does the same for any ad.
 */
export function DeepCheckButton({ url, car, paste, label = "Deep check", className = "" }: { url: string; car: string; paste?: string; label?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const press = async () => {
    // Not `disabled` while it runs: that would drop the keyboard's place.
    if (busy) return;
    setBusy(true);
    setSaid(null);
    const r = await deepCheckAction(url).catch(() => null);
    setBusy(false);
    if (r?.ok) return window.location.assign(r.href);
    if (r?.paste && paste) return window.location.assign(paste);
    setSaid(r?.message ?? "The check didn't finish just now. Try again in a minute.");
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <button type="button" aria-disabled={busy} onClick={press} className={`link ${className}`}>
        {busy ? "Checking…" : label}<span className="sr-only">: {car}</span>
      </button>
      <span role="status" className={busy ? "text-muted" : said ? "basis-full text-warn [overflow-wrap:anywhere]" : ""}>{busy ? "up to a minute" : said}</span>
    </span>
  );
}
