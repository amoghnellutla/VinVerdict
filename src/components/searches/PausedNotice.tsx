"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { goOnAction } from "@/app/actions/guard";

/** "Paused: ..." above the nationwide board (lib/profile/guard), what was found, and the owner's way to go on. */
export function PausedNotice({ id, words, found }: { id: string; words: string; found: string[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div role="status" className="mb-6 border-b border-border pb-5">
      <p className="max-w-[70ch] font-semibold text-warn">{words}</p>
      <ul className="mt-2 max-w-[72ch] list-disc space-y-1 pl-5 [overflow-wrap:anywhere]">{found.map((f) => <li key={f}>{f}</li>)}</ul>
      <p className="mt-2 max-w-[72ch] text-[0.95rem] text-muted">It ends by itself when the night check of a new version of VinVerdict finds nothing. Until then no good news goes to your phone. Bad news and corrections still do.</p>
      <button
        type="button"
        className="btn btn-secondary mt-3"
        disabled={busy}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await goOnAction(id);
            if (r.ok) router.refresh();
            else setError(r.message);
          })
        }
      >
        {busy ? "Saving…" : "I've looked, go on"}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
    </div>
  );
}
