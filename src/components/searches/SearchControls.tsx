"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { createSearchAction, deleteSearchAction, editSearchAction, newCollectorKeyAction, setSearchActiveAction, type SearchFormState } from "@/app/actions/searches";
import type { SavedSearch } from "@/lib/searches/match";
import { CopyButton } from "@/components/CopyButton";
import { LocalTime } from "@/components/LocalTime";

const thisYear = new Date().getFullYear();

/** What to shop for: make and model, years, and optional limits (price, miles, miles a year, seller, title). */
export function NewSearchForm({ initial }: { initial?: SavedSearch } = {}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<SearchFormState, FormData>(initial ? editSearchAction : createSearchAction, { status: "idle" });
  useEffect(() => {
    if (state.status !== "done") return;
    if (initial) router.refresh();
    else router.push(`/searches/${state.id}`);
  }, [state, router, initial]);
  const v = (x: number | string | null | undefined) => (x == null ? undefined : String(x));
  return (
    <form action={action} key={initial ? JSON.stringify(initial) : "new"} className="card grid max-w-3xl gap-3 sm:grid-cols-2">
      {initial && <input type="hidden" name="id" value={initial.id} />}
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Make</span>
        <input name="make" className="field" placeholder="Toyota" required autoComplete="off" defaultValue={initial?.make} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Model (add &quot;Hybrid&quot; for hybrids only)</span>
        <input name="model" className="field" placeholder="Camry Hybrid" required autoComplete="off" defaultValue={initial ? `${initial.model}${initial.hybrid ? " Hybrid" : ""}` : undefined} />
      </label>
      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-sm text-muted">From year</span>
          <input name="minYear" inputMode="numeric" className="field" placeholder={String(thisYear - 6)} defaultValue={v(initial?.minYear)} />
        </label>
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-sm text-muted">To year</span>
          <input name="maxYear" inputMode="numeric" className="field" placeholder={String(thisYear - 2)} defaultValue={v(initial?.maxYear)} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Highest listing price</span>
        <input name="maxPrice" inputMode="numeric" className="field" placeholder="$15,000" defaultValue={v(initial?.maxPrice)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Miles a year at most (over 15,000 is heavy use)</span>
        <select name="maxPerYear" className="field" defaultValue={initial ? v(initial.maxPerYear) ?? "" : "15000"}>
          <option value="">Any</option>
          {[20_000, 15_000, 12_000, 10_000].map((n) => <option key={n} value={n}>{n.toLocaleString("en-US")}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Most miles (optional)</span>
        <input name="maxMiles" inputMode="numeric" className="field" placeholder="80,000" defaultValue={v(initial?.maxMiles)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Seller</span>
        <select name="seller" className="field" defaultValue={initial?.seller ?? "all"}>
          <option value="all">Dealers and private sellers</option>
          <option value="dealer">Dealers only</option>
          <option value="private">Private sellers only</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-muted">Your ZIP (for distances and out-the-door tax)</span>
        <input name="zip" inputMode="numeric" className="field" placeholder="08540" maxLength={5} defaultValue={v(initial?.zip)} />
      </label>
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="cleanTitle" defaultChecked={initial?.cleanTitle} /> Only cars whose listing states a clean title (most don&apos;t say, so this finds far fewer)
      </label>
      <label className="flex flex-col gap-1 sm:col-span-2">
        <span className="text-sm text-muted">Name (optional)</span>
        <input name="name" className="field" placeholder="Camry Hybrid under $15k" maxLength={80} defaultValue={initial?.name} />
      </label>
      <div className="sm:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : initial ? "Save changes and search again" : "Save and search the whole US"}</button>
        {state.status === "error" && <p role="alert" className="mt-2 text-bad">{state.message}</p>}
      </div>
    </form>
  );
}

export function SearchRowActions({ id, active }: { id: number; active: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <div className="flex gap-2">
      <button type="button" className="btn btn-secondary py-1 text-sm" disabled={busy} onClick={() => start(async () => { await setSearchActiveAction(id, !active); router.refresh(); })}>
        {active ? "Pause" : "Resume"}
      </button>
      <button
        type="button"
        className="btn btn-secondary py-1 text-sm"
        disabled={busy}
        onClick={() => {
          if (window.confirm("Delete this search and everything it found?")) start(async () => { await deleteSearchAction(id); router.refresh(); });
        }}
      >
        Delete
      </button>
    </div>
  );
}

/** The private key for the PC collector, and how to set it up (numbered steps). */
export function CollectorSetup({ hasKey, lastUsed }: { hasKey: boolean; lastUsed: string | null }) {
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <div className="card max-w-3xl space-y-3">
      <p>
        Facebook and Craigslist can&apos;t be searched from VinVerdict&apos;s server (Facebook needs your login, and both block servers), so a small free program on your PC
        searches them for each search above, nationwide, about every 6 hours, and sends what it finds here. It only reads search results and listings, slowly; it never
        messages or posts. Facebook&apos;s rules don&apos;t allow automated searching, so there is some risk to the Facebook account you log in with.
      </p>
      <p className="text-sm text-muted">
        {hasKey ? <>Your collector key is set{lastUsed ? <>, last used <LocalTime iso={lastUsed} /></> : ", not used yet"}.</> : "No collector key yet."}
      </p>
      {key ? (
        <div className="space-y-2">
          <p className="font-semibold">Your new collector key (shown once; it replaces any old one):</p>
          <pre className="card text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{key}</pre>
          <CopyButton text={key} label="Copy the key" className="btn btn-secondary" />
          <ol className="list-decimal space-y-1 pl-5 text-[0.95rem]">
            <li>Open a terminal in the VinVerdict folder (in VS Code: Terminal, New Terminal).</li>
            <li>
              Run once: <code>python -m pip install playwright</code> then <code>python -m playwright install chromium</code>.
            </li>
            <li>
              Save the key: <code>python tools/auto_collect.py --setup {key.slice(0, 8)}…</code> (paste the whole key).
            </li>
            <li>
              Nothing to do for Facebook: it is read without logging in, so no Facebook account is at risk (each page shows its first 24 listings).
            </li>
            <li>
              Run it every 6 hours: <code>python tools/auto_collect.py --schedule</code> (adds a Windows Task Scheduler task; <code>--unschedule</code> removes it).
            </li>
            <li>Run it now to try: <code>python tools/auto_collect.py</code>. New finds appear on each search&apos;s page.</li>
            <li>
              Optional, alerts on your phone: <code>python tools/auto_collect.py --phone</code>, then follow what it prints (install the free ntfy app and
              subscribe to the private topic it gives you). You get only Great or Good deals whose VIN matches NHTSA&apos;s record, with a clean title on record and no accident or title question; tap
              one to open the listing. <code>--phone off</code> stops them.
            </li>
          </ol>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await newCollectorKeyAction();
              if (r.ok) setKey(r.key);
              else setError(r.message);
            })
          }
        >
          {hasKey ? "Make a new collector key" : "Make a collector key"}
        </button>
      )}
      {error && <p role="alert" className="text-bad">{error}</p>}
    </div>
  );
}
