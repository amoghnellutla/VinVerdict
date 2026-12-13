"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { newShareKeyAction, removeShareKeyAction, shareStateAction, type ShareState } from "@/app/actions/share";
import { CopyButton } from "@/components/CopyButton";
import { LocalTime } from "@/components/LocalTime";

/**
 * Settings → Share from your iPhone (plan step 2c). A listing seen in the Facebook app, Craigslist or Safari goes to
 * VinVerdict from the share sheet, through two small Shortcuts he builds once (iOS has no other way for a web app to
 * be in the share sheet). The key is shown once, inside the steps where it goes.
 */

const noop = () => () => {};

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_1fr] gap-2">
      <span className="nums font-semibold text-muted">{n}.</span>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

/** A value to type into the Shortcut, with a copy button (long values wrap instead of widening the page). */
function Value({ text, label }: { text: string; label: string }) {
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <code className="rounded bg-surface-muted px-1.5 py-0.5 text-sm [overflow-wrap:anywhere]">{text}</code>
      <CopyButton text={text} label={label} className="btn btn-secondary px-2 py-1 text-sm" />
    </span>
  );
}

export function Recipes({ origin, keyText }: { origin: string; keyText: string }) {
  const url = `${origin}/api/share`;
  const header = `Bearer ${keyText}`;
  const common = (field: string, from: string) => (
    <>
      <Step n={3}>
        Tap <b>Add Action</b>, search <b>Get Contents of URL</b> and add it. Tap its <b>URL</b> and paste:
        <Value text={url} label="Copy address" />
      </Step>
      <Step n={4}>
        Tap the arrow on that action to show more. Set <b>Method</b> to <b>POST</b>. Under <b>Headers</b>, tap <b>Add new header</b>: key <b>Authorization</b>, value:
        <Value text={header} label="Copy header" />
      </Step>
      <Step n={5}>
        Set <b>Request Body</b> to <b>JSON</b>, tap <b>Add new field</b> → <b>Text</b>. Key: <b>{field}</b>. Value: tap it and pick <b>{from}</b> from the variables above the keyboard.
      </Step>
      <Step n={6}>
        Add <b>Get Dictionary Value</b>: get <b>Value</b> for key <b>say</b> in <b>Contents of URL</b>. Then add <b>Show Notification</b> and set its text to <b>Dictionary Value</b>.
      </Step>
    </>
  );
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section aria-label="Shortcut for links" className="min-w-0">
        <h3 className="font-semibold">Shortcut 1: Check with VinVerdict (links)</h3>
        <p className="mt-1 text-sm text-muted">For a listing open in the Facebook app, Craigslist or Safari.</p>
        <ol className="mt-3 space-y-3 text-[0.95rem]">
          <Step n={1}>
            Open the <b>Shortcuts</b> app, tap <b>+</b> (top right) and name it <b>Check with VinVerdict</b>.
          </Step>
          <Step n={2}>
            Tap the name at the top → <b>Details</b> (or the ⓘ) → turn on <b>Show in Share Sheet</b>. Back in the shortcut, tap <b>Any</b> in &ldquo;Receive Any input from Share Sheet&rdquo; and keep only <b>URLs</b> and <b>Safari web pages</b>.
          </Step>
          {common("url", "Shortcut Input")}
        </ol>
      </section>
      <section aria-label="Shortcut for screenshots" className="min-w-0">
        <h3 className="font-semibold">Shortcut 2: Check screenshot with VinVerdict</h3>
        <p className="mt-1 text-sm text-muted">For a listing you took a screenshot of. The iPhone reads the text itself; the picture never leaves the phone.</p>
        <ol className="mt-3 space-y-3 text-[0.95rem]">
          <Step n={1}>
            In <b>Shortcuts</b>, tap <b>+</b> and name it <b>Check screenshot with VinVerdict</b>. Turn on <b>Show in Share Sheet</b> as in Shortcut 1, but keep only <b>Images</b>.
          </Step>
          <Step n={2}>
            Tap <b>Add Action</b>, search <b>Extract Text from Image</b> and add it (it reads the <b>Shortcut Input</b>).
          </Step>
          {common("text", "Text from Image")}
          <Step n={7}>
            Last, add <b>Get Dictionary Value</b> for key <b>open</b> in <b>Contents of URL</b>, then <b>If</b> <b>Dictionary Value</b> <b>has any value</b>, and inside it <b>Open URLs</b> with <b>Dictionary Value</b>. (When your PC is off, this opens VinVerdict&apos;s free check of the screenshot right away.)
          </Step>
        </ol>
      </section>
    </div>
  );
}

export function ShareSetup() {
  const live = useSyncExternalStore(noop, () => true, () => false);
  const [state, setState] = useState<ShareState | null | undefined>(undefined);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let on = true;
    shareStateAction().then((s) => on && setState(s), () => on && setState({ status: "failed" }));
    return () => {
      on = false;
    };
  }, []);

  const make = async () => {
    setBusy(true);
    setNote(null);
    const r = await newShareKeyAction();
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setKey(r.key);
    setState({ status: "ready", key: { createdAt: new Date().toISOString(), lastUsed: null } });
  };
  const off = async () => {
    setBusy(true);
    const r = await removeShareKeyAction();
    setBusy(false);
    setNote({ ok: r.ok, text: r.message });
    if (r.ok) {
      setKey(null);
      setState({ status: "ready", key: null });
    }
  };

  const origin = live ? window.location.origin : "";
  return (
    <div className="space-y-5">
      <p className="max-w-2xl text-muted">
        See a car in the Facebook app, on Craigslist or in Safari? Tap <b>Share</b> → <b>Check with VinVerdict</b>. Your PC opens the listing in its own browser (logged in to Facebook), VinVerdict runs its whole check, and the answer comes to your phone in about a minute, kept in <Link href="/alerts" className="link">Alerts</Link>. A screenshot works too. Needs{" "}
        <a href="#notifications" className="link">phone notifications</a> on and the <Link href="/searches" className="link">PC agent</Link> running.
      </p>
      {state === undefined && <p className="text-muted">Checking…</p>}
      {state === null && <p className="text-bad">Your login has expired. Reload and log in again.</p>}
      {state?.status === "failed" && <p className="text-bad">Couldn&apos;t load this just now. Reload to try again.</p>}
      {state?.status === "not-set-up" && (
        <p className="text-muted">
          Run <code className="[overflow-wrap:anywhere]">supabase/migrations/20261215_share.sql</code> in the Supabase SQL editor once, then reload.
        </p>
      )}
      {state?.status === "ready" && (
        <div className="flex flex-wrap items-center gap-3">
          {state.key ? (
            <>
              <span className="text-[0.95rem]">
                Key made <LocalTime iso={state.key.createdAt} options={{ month: "short", day: "numeric" }} />
                {state.key.lastUsed ? (
                  <>, last used <LocalTime iso={state.key.lastUsed} options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} /></>
                ) : (
                  ", not used yet"
                )}
                .
              </span>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={make}>
                Make a new key
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={off}>
                Turn off
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={make}>
              Make a share key
            </button>
          )}
        </div>
      )}
      <p role="status" aria-live="polite" className={`min-h-[1.5rem] text-sm ${note ? (note.ok ? "text-good" : "text-bad") : ""}`}>
        {note?.text}
      </p>
      {key && (
        <div className="space-y-4">
          <div className="max-w-2xl border-l-4 border-accent pl-4">
            <h3 className="font-semibold">Your key, shown once</h3>
            <p className="mt-1 text-sm text-muted">
              It&apos;s already in the steps below. It can only ask your PC to check a listing. Don&apos;t share the Shortcuts themselves (they carry the key); if you ever do, make a new key here and the old one stops working.
            </p>
          </div>
          <Recipes origin={origin} keyText={key} />
          <p className="max-w-2xl text-sm text-muted">
            Try it: open any car listing on Craigslist in Safari, tap Share, scroll the row of apps to <b>Check with VinVerdict</b>. You&apos;ll see &ldquo;Sent to your PC&rdquo;, then the answer.
          </p>
        </div>
      )}
      {!key && state?.status === "ready" && state.key && (
        <p className="max-w-2xl text-sm text-muted">The key was shown when it was made. Lost it, or building the Shortcuts on a new phone? Make a new key: the steps show again with it.</p>
      )}
    </div>
  );
}
