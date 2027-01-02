"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { accidentAction } from "@/app/actions/deep-check";

/** For the accident he finds where VinVerdict can't look (a Carfax he opened): one press takes the car off every list for good. */
export function AccidentButton({ id, car, className = "" }: { id: number; car: string; className?: string }) {
  const router = useRouter();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await accidentAction(id, !on).catch(() => null);
    setBusy(false);
    if (!r?.ok) return setError(r?.message ?? "That didn't save. Try again.");
    setOn(!on);
    router.refresh();
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <button type="button" aria-disabled={busy} onClick={press} className={`link ${className}`}>{busy ? "Saving…" : on ? "Undo" : "I found an accident"}<span className="sr-only">: {car}</span></button>
      <span role="status" className={error ? "text-bad" : "text-muted"}>{error ?? (on ? "It's off every list from now on." : "")}</span>
    </span>
  );
}
