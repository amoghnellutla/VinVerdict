"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setProfileAction, type ProfileState } from "@/app/actions/profile";
import { readBuyerZip } from "@/lib/buyer-zip";

/** The change from the server; a dropped connection is a message here, not a broken page. */
export async function changeProfile(on: boolean, zip: string, call: typeof setProfileAction = setProfileAction): Promise<ProfileState> {
  try {
    return await call(on, zip);
  } catch {
    return { ok: false, message: "Couldn't reach VinVerdict. Check your connection and try again." };
  }
}

export type NationwideState = { state: "on" | "paused" | "off"; requires: string[]; readings: { term: string; text: string }[]; schedule: string; /** Whether its phone notes can be kept on record; null when that couldn't be read. */ notes: boolean | null };

/** Settings, My rules: what the nationwide sedan search requires, how the open points are read, and its one switch. */
export function NationwideSetting({ s }: { s: NationwideState }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const on = s.state === "on";
  const change = () =>
    start(async () => {
      const r = await changeProfile(!on, readBuyerZip().zip);
      setMsg(r.ok ? (r.on ? "On. These rules now decide every car on Auto search." : "Paused. Your other searches and rules work as before.") : r.message);
      if (r.ok) router.refresh();
    });
  return (
    <section className="mt-10 max-w-3xl border-t border-border pt-6" aria-labelledby="nationwide">
      <h3 id="nationwide" className="text-lg font-semibold">Nationwide sedans</h3>
      <p className="mt-1 max-w-[68ch] text-muted">
        One search of the whole country with its own strict rules. While it&apos;s on, these rules decide every car on Auto search, in its reports and in your alerts.
        It searches at {s.schedule} New York time.
      </p>
      <h4 className="mt-4 font-semibold">What a car must be</h4>
      <ul className="nums mt-1 list-disc space-y-0.5 pl-5">
        {s.requires.map((x) => <li key={x}>{x}</li>)}
      </ul>
      <details className="mt-4">
        <summary className="cursor-pointer py-1 font-semibold">How these are read</summary>
        <dl className="nums mt-1 grid gap-x-6 gap-y-2 sm:grid-cols-[7rem_1fr]">
          {s.readings.map((x) => (
            <div key={x.term} className="contents">
              <dt className="text-muted">{x.term}</dt>
              <dd className="max-w-[62ch]">{x.text}</dd>
            </div>
          ))}
        </dl>
      </details>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className={`btn ${on ? "btn-secondary" : "btn-primary"}`} disabled={pending} onClick={change}>
          {pending ? "Saving…" : on ? "Pause nationwide sedans" : s.state === "paused" ? "Resume nationwide sedans" : "Turn on nationwide sedans"}
        </button>
        {on && <Link href="/searches" className="link">Open Auto search</Link>}
        {on && s.notes === false && <p className="w-full max-w-[68ch] text-sm text-muted">It sends nothing to your phone until <code className="[overflow-wrap:anywhere]">supabase/migrations/20261228b_outbox.sql</code> has been run in the Supabase SQL editor once.</p>}
        <p role="status" className="text-sm text-muted">{msg ?? (s.state === "paused" ? "Paused now." : "")}</p>
      </div>
    </section>
  );
}
