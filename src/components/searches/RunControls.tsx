"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { trackAction } from "@/app/actions/searches";
import { CarOptions } from "@/components/CarOptions";
import type { DeepOption } from "@/lib/searches/car-options";
import type { Track } from "@/lib/searches/match";

/**
 * "Not interested" on a car the collector found: saves the tracker's status as "passed" (keeping its quote, note and
 * history check), so the car never shows again in picks, closest calls, Best for you or phone alerts. Undo puts the
 * earlier status back.
 */
export function NotInterested({ id, track }: { id: number; track: Track | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const passed = track?.status === "passed";
  const save = (status: Track["status"]) =>
    start(async () => {
      setError(null);
      const r = await trackAction(id, { status, quote: track?.quote ?? null, note: track?.note ?? "", history: track?.history ?? null, nicb: track?.nicb ?? null });
      if (r.ok) router.refresh();
      else setError(r.message);
    });
  return (
    <>
      <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => save(passed ? null : "passed")}>
        {pending ? "Saving…" : passed ? "Undo not interested" : "Not interested"}
      </button>
      {error && <span role="alert" className="basis-full text-sm text-bad">{error}</span>}
    </>
  );
}

export type ChipCar = { key: string; text: string; why: string; url: string; where: string; id: number | null; track: Track | null; fill?: string; deepLink?: DeepOption | null; taken?: boolean; place?: string | null };
export type ChipGroup = { reason: string; label: string; short: string; cars: ChipCar[] };

/** The cars left out, as one chip per reason with its count; a chip opens its cars (one open at a time). */
export function LeftChips({ groups }: { groups: ChipGroup[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = groups.find((g) => g.reason === open) ?? null;
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Why cars were left out">
        {groups.map((g) => {
          const on = g.reason === open;
          return (
            <button
              key={g.reason}
              type="button"
              aria-expanded={on}
              aria-controls="left-cars"
              onClick={() => setOpen(on ? null : g.reason)}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors duration-150 ${on ? "border-foreground bg-foreground text-background" : "border-border-strong text-foreground hover:border-foreground"}`}
            >
              {g.short}
              <span className={`nums rounded-full px-1.5 text-xs font-semibold ${on ? "bg-background text-foreground" : "bg-surface-muted"}`}>{g.cars.length}</span>
            </button>
          );
        })}
      </div>
      {shown && (
        <div id="left-cars" className="mt-3">
          <p className="text-sm text-muted">{shown.label}</p>
          <ul className="mt-1 divide-y divide-border">
            {shown.cars.map((c) => (
              <li key={c.key} className="py-2">
                <div className="min-w-0">
                  <p className="nums text-[0.95rem] [overflow-wrap:anywhere]">{c.text}</p>
                  {c.why && <p className="text-sm text-muted [overflow-wrap:anywhere]">{c.why}</p>}
                </div>
                <CarOptions car={c.text} url={c.url} place={c.place ?? null} fill={c.fill} deep={c.deepLink ?? null} gone={c.taken} openLabel={`Open the listing on ${c.where}`} className="mt-0.5">
                  {shown.reason === "passed" && c.id != null && <NotInterested id={c.id} track={c.track} />}
                </CarOptions>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
