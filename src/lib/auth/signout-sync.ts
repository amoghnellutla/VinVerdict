/**
 * Sign out in one tab, and every other tab showing the owner's pages leaves them (G13). The tab that signs out writes
 * the time to this browser's storage; another tab that was open since before then goes to /login as soon as it hears
 * (the storage event), or when it is shown again (a phone resuming a frozen tab, the back button, switching tabs).
 * With no signal that navigation opens the saved /offline notes page (public/sw.js), which holds nothing of a login.
 *
 * Storage that refuses (private mode, blocked) only loses the cross-tab notice: the server still refuses every owner
 * request without a login. Browser only; the window is passed in so the rules can be tested.
 */
export const SIGNED_OUT_KEY = "vv-signed-out-at";

type Store = Pick<Storage, "getItem" | "setItem">;

export function markSignedOut(store: Store | undefined, now = Date.now()): void {
  try {
    store?.setItem(SIGNED_OUT_KEY, String(now));
  } catch {
    // Storage refused: the other tabs aren't told, the server still is.
  }
}

/** True when this browser signed out after `since` (when this tab started showing owner pages). */
export function signedOutSince(store: Store | undefined, since: number): boolean {
  try {
    const at = Number(store?.getItem(SIGNED_OUT_KEY));
    return Number.isFinite(at) && at > since;
  } catch {
    return false;
  }
}

type Win = Pick<Window, "addEventListener" | "removeEventListener"> & { localStorage?: Store };

/** Calls `leave` once when another tab signs out after `since`. Returns the clean-up. */
export function watchSignOut(win: Win, since: number, leave: () => void): () => void {
  let left = false;
  const store = (() => {
    try {
      return win.localStorage;
    } catch {
      return undefined;
    }
  })();
  // Any event re-checks; a hidden tab leaves too, so it never shows the rows when it's brought back offline.
  const check = () => {
    if (left || !signedOutSince(store, since)) return;
    left = true;
    leave();
  };
  const onStorage = (e: Event) => {
    const k = (e as StorageEvent).key;
    if (k === SIGNED_OUT_KEY || k === null) check();
  };
  win.addEventListener("storage", onStorage);
  win.addEventListener("pageshow", check);
  win.addEventListener("visibilitychange", check);
  win.addEventListener("focus", check);
  return () => {
    win.removeEventListener("storage", onStorage);
    win.removeEventListener("pageshow", check);
    win.removeEventListener("visibilitychange", check);
    win.removeEventListener("focus", check);
  };
}
