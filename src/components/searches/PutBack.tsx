"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { putBackAction } from "@/app/actions/searches";

/**
 * "Put it back" on a car Best so far took off as no longer listed, for when that was a mistake (the listing is still
 * there): it shows again until a later check of its page finds it gone again.
 */
export function PutBack({ urls }: { urls: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await putBackAction(urls);
            if (r.ok) router.refresh();
            else setError(r.message);
          })
        }
      >
        {pending ? "Saving…" : "Put it back"}
      </button>
      {error && <span role="alert" className="basis-full text-sm text-bad">{error}</span>}
    </>
  );
}
