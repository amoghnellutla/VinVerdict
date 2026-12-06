"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "@/components/ExternalLink";
import { usd } from "@/lib/format";

/**
 * A search's headline from the last time its page was opened on this device: how many Great and Good deals, and the
 * best pick with its link. Written by the results page, shown on the Auto search list. Device-only convenience: when
 * it's missing (another device, cleared storage) nothing shows.
 */
export type SearchSummary = { at: string; great: number; good: number; best: { title: string; price: number; otd: boolean; url: string; tier: string } | null };

export const summaryKey = (id: number) => `vv-summary:${id}`;

export function saveSummary(id: number, s: SearchSummary) {
  try {
    localStorage.setItem(summaryKey(id), JSON.stringify(s));
  } catch {}
}

function read(id: number): SearchSummary | null {
  try {
    const s = JSON.parse(localStorage.getItem(summaryKey(id)) ?? "null") as SearchSummary | null;
    return s && typeof s.at === "string" && typeof s.great === "number" && typeof s.good === "number" ? s : null;
  } catch {
    return null;
  }
}

export function LastLook({ id }: { id: number }) {
  const [s, setS] = useState<SearchSummary | null>(null);
  useEffect(() => {
    setS(read(id)); // eslint-disable-line react-hooks/set-state-in-effect
  }, [id]);
  if (!s) return null;
  const when = new Date(s.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <p className="nums text-sm">
      <span className="text-muted">When you last looked ({when}): </span>
      {s.great + s.good === 0 ? (
        "no good or great deals."
      ) : (
        <>
          <strong>{s.great} Great, {s.good} Good</strong>
          {s.best ? (
            <>
              ; best {s.best.title} at {usd(s.best.price)}
              {s.best.otd ? " out the door" : ""}: <ExternalLink href={s.best.url} className="link">open it</ExternalLink>
            </>
          ) : null}
          .
        </>
      )}
    </p>
  );
}
