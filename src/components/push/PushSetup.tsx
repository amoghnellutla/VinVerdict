"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { pushStateAction, removeDeviceAction, saveDeviceAction, testDeviceAction, type PushState } from "@/app/actions/push";
import { LocalTime } from "@/components/LocalTime";

/**
 * Settings → Phone notifications. On an iPhone, Web Push works only in VinVerdict installed on the Home Screen
 * (iOS 16.4+), so Safari shows how to install it; the installed app (or Chrome/Edge on the PC) gets "Turn on". Each
 * device on his list can be sent a test or removed.
 */

const THIS_DEVICE = "vv-push-device";
const noop = () => () => {};

type Env = { kind: "ok" } | { kind: "iphone-safari" } | { kind: "unsupported" };

function readEnv(): Env {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
  const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (ios && !standalone) return { kind: "iphone-safari" };
  return can ? { kind: "ok" } : { kind: "unsupported" };
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const store = {
  get: () => {
    try {
      return localStorage.getItem(THIS_DEVICE);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v) localStorage.setItem(THIS_DEVICE, v);
      else localStorage.removeItem(THIS_DEVICE);
    } catch {
      // Only marks "this device" in the list.
    }
  },
};

export function PushSetup() {
  const live = useSyncExternalStore(noop, () => true, () => false);
  // Read in the browser only (the server renders "Checking this device…" until the page is live).
  const [env] = useState<Env | null>(() => (typeof window === "undefined" ? null : readEnv()));
  const [state, setState] = useState<PushState | null | undefined>(undefined);
  const [here, setHere] = useState<PushSubscription | null>(null);
  const [mine, setMine] = useState<string | null>(() => (typeof window === "undefined" ? null : store.get()));
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [perm, setPerm] = useState<NotificationPermission | null>(() => (typeof window !== "undefined" && "Notification" in window ? Notification.permission : null));

  const load = useCallback(async () => setState(await pushStateAction()), []);

  useEffect(() => {
    if (env?.kind === "ok") {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => reg.pushManager.getSubscription())
        .then(setHere)
        .catch(() => setHere(null));
    }
    pushStateAction()
      .then(setState)
      .catch(() => setState({ status: "off", message: "Couldn't load your devices just now. Reload to try again." }));
  }, [env]);

  async function turnOn() {
    setBusy("on");
    setNote(null);
    try {
      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!key) throw new Error("Notifications aren't set up on this server yet.");
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p !== "granted") throw new Error(p === "denied" ? "Notifications are blocked for VinVerdict on this device: see below to allow them." : "Notifications weren't allowed.");
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      const r = await saveDeviceAction(JSON.parse(JSON.stringify(sub)), Intl.DateTimeFormat().resolvedOptions().timeZone);
      setNote({ ok: r.ok, text: r.message });
      if (r.ok) {
        setHere(sub);
        if (r.id) {
          store.set(r.id);
          setMine(r.id);
        }
        await load();
      }
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error && e.message ? e.message : "Couldn't turn notifications on. Try again." });
    } finally {
      setBusy(null);
    }
  }

  async function turnOffHere() {
    if (!here) return;
    setBusy("off");
    const endpoint = here.endpoint;
    try {
      await here.unsubscribe();
    } catch {
      // The server copy is removed below either way.
    }
    const r = await removeDeviceAction({ endpoint });
    setHere(null);
    store.set(null);
    setMine(null);
    setNote({ ok: r.ok, text: r.message });
    await load();
    setBusy(null);
  }

  async function test(id: string) {
    setBusy(`t${id}`);
    const r = await testDeviceAction(id);
    setNote({ ok: r.ok, text: r.message });
    if (!r.ok) await load();
    setBusy(null);
  }

  async function remove(id: string) {
    setBusy(`r${id}`);
    const r = await removeDeviceAction({ id });
    if (id === mine && here) {
      await here.unsubscribe().catch(() => {});
      setHere(null);
      store.set(null);
      setMine(null);
    }
    setNote({ ok: r.ok, text: r.message });
    await load();
    setBusy(null);
  }

  if (!live || env === null || state === undefined) return <p className="text-muted">Checking this device…</p>;
  if (state === null) return <p className="text-bad">Your login has expired. Reload and log in again.</p>;
  if (state.status === "off") return <p className="text-muted">{state.message}</p>;
  if (state.status === "not-set-up") {
    return <p className="text-muted">Run <code className="[overflow-wrap:anywhere]">supabase/migrations/20261213_push.sql</code> in the Supabase SQL editor once, then reload.</p>;
  }

  const devices = state.devices;
  const hereSaved = !!here && !!mine && devices.some((d) => d.id === mine);

  return (
    <div className="space-y-5">
      <p className="max-w-2xl text-muted">
        A Strong candidate comes right away (found between 11 PM and 7 AM, it waits for 7 AM); the other cars worth a look come together at 12 PM. Tap one and it opens in your <a href="/alerts" className="link">Alerts</a> with the listing, the full check and a message for the seller.
      </p>

      {env.kind === "iphone-safari" && <IphoneSteps />}
      {env.kind === "unsupported" && <p className="text-muted">This browser can&apos;t get notifications. On an iPhone, add VinVerdict to the Home Screen first; on the PC, use Chrome or Edge.</p>}

      {env.kind === "ok" && (
        <div className="flex flex-wrap items-center gap-3">
          {hereSaved ? (
            <>
              <span className="font-semibold text-good">✓ On for this device</span>
              <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={turnOffHere}>
                {busy === "off" ? "Turning off…" : "Turn off here"}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={!!busy || perm === "denied"} onClick={turnOn}>
              {busy === "on" ? "Turning on…" : "Turn on for this device"}
            </button>
          )}
        </div>
      )}
      {env.kind === "ok" && perm === "denied" && <Blocked />}

      <p role="status" aria-live="polite" className={`min-h-[1.5rem] text-sm ${note ? (note.ok ? "text-good" : "text-bad") : ""}`}>
        {note?.text}
      </p>

      {devices.length > 0 && (
        <div>
          <h3 className="font-semibold">Getting notifications</h3>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <span>
                  <span className="font-semibold">{d.label}</span>
                  {d.id === mine && hereSaved && <span className="ml-2 text-sm text-muted">(this one)</span>}
                  <span className="block text-sm text-muted">
                    {d.last_ok ? (
                      <>Last delivered <LocalTime iso={d.last_ok} options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} /></>
                    ) : d.fails > 0 ? (
                      `${d.fails} failed ${d.fails === 1 ? "try" : "tries"}: send a test`
                    ) : (
                      <>Added <LocalTime iso={d.created_at} options={{ month: "short", day: "numeric" }} /></>
                    )}
                  </span>
                </span>
                <span className="flex gap-2">
                  <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => test(d.id)}>
                    {busy === `t${d.id}` ? "Sending…" : "Send a test"}
                  </button>
                  <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => remove(d.id)}>
                    {busy === `r${d.id}` ? "Removing…" : "Remove"}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function IphoneSteps() {
  return (
    <div className="max-w-2xl border-l-4 border-accent pl-4">
      <h3 className="font-semibold">On this iPhone: add VinVerdict to your Home Screen first</h3>
      <p className="mt-1 text-sm text-muted">Apple lets a website send notifications only once it&apos;s on the Home Screen (iOS 16.4 or newer).</p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5">
        <li>Tap the Share button at the bottom of Safari (the square with an arrow pointing up).</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        <li>Open <strong>VinVerdict</strong> from your Home Screen (not from Safari).</li>
        <li>Log in there once (password and authenticator code: the app keeps its own login).</li>
        <li>Go to My cars → Settings and tap <strong>Turn on for this device</strong>, then <strong>Allow</strong>.</li>
      </ol>
    </div>
  );
}

function Blocked() {
  return (
    <div className="max-w-2xl text-sm">
      <p className="font-semibold">Notifications are blocked for VinVerdict here. To allow them:</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
        <li>iPhone: Settings → Notifications → VinVerdict → turn on Allow Notifications, then reopen VinVerdict.</li>
        <li>Chrome or Edge on the PC: click the icon left of the address → Notifications → Allow, then reload.</li>
      </ul>
    </div>
  );
}
