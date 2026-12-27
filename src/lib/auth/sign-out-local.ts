/**
 * What "Sign out" clears in this browser, besides the login cookies (app/actions/auth.ts signOutAction).
 *
 * Two kinds of things are kept in a browser:
 *  - The account's own records, copied here by owner-only pages: a saved search's last-look summary, its starred cars
 *    and visit time (components/searches), and which push subscription is this device's (components/push). They are
 *    removed on sign-out, so the next person on this browser, signed in or not, never has them.
 *  - This device's notes, kept for anyone with or without a login: My list, the at-the-car notes and walk-around,
 *    the assistant's notes per car, the buyer's ZIP and fees typed on a result. They are the buyer's own, made on this
 *    device, and are kept (removing them would lose at-the-car work); "Forget" controls on those pages remove them.
 *
 * And this device's car alerts (Web Push): the browser's subscription is the account's, so an alert would keep
 * arriving here after sign-out. Sign out turns it off here (the browser's copy and the account's record of it).
 *
 * Other open tabs leaving the owner's pages is lib/auth/signout-sync.ts (markSignedOut, after this).
 *
 * Browser only; every step is best effort and never stops the sign-out.
 */

/** Keys the owner-only pages write. Exact names, or a prefix ending in ":". */
export const ACCOUNT_KEYS = ["vv-summary:", "vv-stars:", "vv-visit:", "vv-push-device"] as const;

export function isAccountKey(key: string): boolean {
  return ACCOUNT_KEYS.some((k) => (k.endsWith(":") ? key.startsWith(k) : key === k));
}

type KeyStore = Pick<Storage, "length" | "key" | "removeItem">;

/** Removes the account's own keys; returns how many. Device notes are left alone. */
export function clearAccountStorage(store: KeyStore | null | undefined): number {
  if (!store) return 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k != null && isAccountKey(k)) keys.push(k);
    }
    for (const k of keys) store.removeItem(k);
    return keys.length;
  } catch {
    return 0;
  }
}

type PushHere = { getRegistration(scope?: string): Promise<{ pushManager: { getSubscription(): Promise<{ endpoint: string; unsubscribe(): Promise<boolean> } | null> } } | undefined> };

/** Turns off this browser's push subscription; returns its endpoint (for the account's record), or null if none. */
export async function stopPushHere(sw: PushHere | null | undefined): Promise<string | null> {
  if (!sw) return null;
  try {
    const reg = await sw.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return null;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => false);
    return endpoint;
  } catch {
    return null;
  }
}

/**
 * Everything before the login cookies go: turn off this device's alerts (and remove the account's record of it while
 * still logged in) and clear the account's keys. `removeDevice` is the push action.
 */
export async function beforeSignOut(env: {
  sw: PushHere | null | undefined;
  store: KeyStore | null | undefined;
  removeDevice: (where: { endpoint: string }) => Promise<unknown>;
}): Promise<{ pushStopped: boolean; cleared: number }> {
  const endpoint = await stopPushHere(env.sw);
  if (endpoint) await env.removeDevice({ endpoint }).catch(() => null);
  return { pushStopped: !!endpoint, cleared: clearAccountStorage(env.store) };
}
