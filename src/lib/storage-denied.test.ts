import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAtCar, loadThread, loadTold, saveAtCar, saveThread, saveTold } from "@/lib/assistant/store";
import { keptWalks, loadWalk, saveWalk } from "@/lib/walk";
import { load as loadWorkspace, save as saveWorkspace } from "@/lib/workspace/local";
import { readBuyerZip, saveBuyerZip } from "@/lib/buyer-zip";
import { loadLot, saveLot } from "@/lib/lot";
import { loadCollected, saveCollected } from "@/lib/deal/collect";
import { forgetPapers, keepPaper, loadPapers, loadSamplePapers } from "@/lib/dealsheet/diff";
import { markSignedOut, signedOutSince } from "@/lib/auth/signout-sync";

/**
 * G12, denied storage: every browser-storage wrapper the guest checker uses, with storage that refuses in each way a
 * browser does (blocked: reading the property throws; private or full: every call throws; corrupt: garbage kept).
 * Nothing throws (a throw here would replace the result with an error page and lose what's on screen), loads come back
 * empty rather than invented, and saves that report success say false.
 */
const refusing = (): Storage => {
  const no = () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  };
  return { getItem: no, setItem: no, removeItem: no, key: no, clear: no, get length(): number { return no(); } } as unknown as Storage;
};
const garbage = (): Storage => {
  const v = "{not json";
  return { getItem: () => v, setItem: () => {}, removeItem: () => {}, key: () => "vv-x:walk", clear: () => {}, length: 1 } as unknown as Storage;
};

function deny(mode: "blocked" | "refusing" | "garbage") {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    if (mode === "blocked") {
      Object.defineProperty(globalThis, name, { configurable: true, get() { throw new DOMException("Access is denied for this document.", "SecurityError"); } });
    } else {
      Object.defineProperty(globalThis, name, { configurable: true, value: mode === "refusing" ? refusing() : garbage() });
    }
  }
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).localStorage;
  delete (globalThis as Record<string, unknown>).sessionStorage;
  vi.restoreAllMocks();
});

const paper = { id: "p1", at: 1, total: 15_000, lines: [] } as unknown as Parameters<typeof keepPaper>[0];

describe.each(["blocked", "refusing", "garbage"] as const)("browser storage %s (G12)", (mode) => {
  it("loads come back empty, never invented, and nothing throws", () => {
    deny(mode);
    expect(loadTold("vv-told:k")).toEqual([]);
    expect(loadThread("vv-told:k")).toEqual([]);
    expect(loadAtCar("vv-told:k")).toMatchObject({ vins: {} });
    expect(loadWalk("vv-told:k")).toEqual({});
    expect(keptWalks()).toEqual([]);
    expect(loadWorkspace()).toEqual({ version: 1, cars: [] });
    expect(readBuyerZip().saved).toBe(false);
    expect(loadLot()).toEqual([]);
    expect(loadCollected()).toEqual([]);
    expect(loadPapers()).toEqual([]);
    expect(loadSamplePapers()).toEqual([]);
    expect(signedOutSince(refusing(), 0)).toBe(false);
  });

  it("saves never throw; the ones that report say false when nothing was kept", () => {
    deny(mode);
    expect(() => saveTold("vv-told:k", [{ id: "a", text: "x" }] as never)).not.toThrow();
    expect(() => saveThread("vv-told:k", [{ id: "a", role: "user", text: "x" }] as never)).not.toThrow();
    expect(() => saveAtCar("vv-told:k", { vins: { plate: "1HGCM82633A004352" }, dash: null })).not.toThrow();
    expect(() => saveWalk("vv-told:k", { tires: { state: "ok" } } as never)).not.toThrow();
    expect(() => saveBuyerZip("08540", "NJ")).not.toThrow();
    expect(() => saveLot([{ vin: "1HGCM82633A004352", at: 1 }])).not.toThrow();
    expect(() => forgetPapers()).not.toThrow();
    expect(() => markSignedOut(undefined)).not.toThrow();
    if (mode !== "garbage") {
      expect(saveWorkspace({ version: 1, cars: [] })).toBe(false);
      expect(saveCollected([])).toBe(false);
      expect(keepPaper(paper)).toBe(false);
    }
  });
});
