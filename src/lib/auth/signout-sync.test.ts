import { describe, expect, it } from "vitest";
import { markSignedOut, SIGNED_OUT_KEY, signedOutSince, watchSignOut } from "./signout-sync";

/** Two tabs sharing one browser's storage: tab A signs out, tab B (open on an owner page) must leave it. */
function browser() {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  const tab = () => {
    const on = new Map<string, Set<(e: Event) => void>>();
    return {
      localStorage: store,
      addEventListener: (t: string, f: (e: Event) => void) => void (on.get(t) ?? on.set(t, new Set()).get(t)!).add(f),
      removeEventListener: (t: string, f: (e: Event) => void) => void on.get(t)?.delete(f),
      fire: (t: string, e: object = {}) => on.get(t)?.forEach((f) => f(e as Event)),
      count: () => [...on.values()].reduce((n, s) => n + s.size, 0),
    };
  };
  return { store, tab };
}

describe("sign out in one tab, the other tab leaves the owner's pages (G13)", () => {
  it("tab B hears tab A's sign-out at once and leaves exactly once", () => {
    const b = browser();
    const tabB = b.tab();
    let left = 0;
    watchSignOut(tabB as never, 1_000, () => left++);
    markSignedOut(b.store, 2_000);
    tabB.fire("storage", { key: SIGNED_OUT_KEY });
    tabB.fire("pageshow");
    tabB.fire("visibilitychange");
    expect(left).toBe(1);
  });

  it("a frozen tab that missed the event leaves when it is shown again (resume, back button, focus)", () => {
    for (const ev of ["pageshow", "visibilitychange", "focus"]) {
      const b = browser();
      const tabB = b.tab();
      let left = 0;
      watchSignOut(tabB as never, 1_000, () => left++);
      markSignedOut(b.store, 2_000);
      tabB.fire(ev);
      expect(left, ev).toBe(1);
    }
  });

  it("a tab opened after the sign-out (a new login) stays put; unrelated storage changes do nothing", () => {
    const b = browser();
    markSignedOut(b.store, 2_000);
    const tabC = b.tab();
    let left = 0;
    watchSignOut(tabC as never, 3_000, () => left++);
    tabC.fire("storage", { key: SIGNED_OUT_KEY });
    tabC.fire("storage", { key: "vv-told:abc" });
    tabC.fire("visibilitychange");
    expect(left).toBe(0);
  });

  it("storage that refuses (private mode) never throws: the notice is lost, nothing breaks", () => {
    const refusing = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); } };
    expect(() => markSignedOut(refusing)).not.toThrow();
    expect(signedOutSince(refusing, 0)).toBe(false);
    expect(signedOutSince(undefined, 0)).toBe(false);
    const win = { get localStorage(): never { throw new Error("SecurityError"); }, addEventListener: () => {}, removeEventListener: () => {} };
    expect(() => watchSignOut(win as never, 0, () => {})).not.toThrow();
  });

  it("a garbled marker is ignored, and clean-up removes every listener", () => {
    const b = browser();
    b.store.setItem(SIGNED_OUT_KEY, "soon");
    expect(signedOutSince(b.store, 0)).toBe(false);
    const tab = b.tab();
    const stop = watchSignOut(tab as never, 0, () => {});
    expect(tab.count()).toBe(4);
    stop();
    expect(tab.count()).toBe(0);
  });
});
