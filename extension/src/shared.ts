import { LENS_ORIGINS } from "@/lib/lens/sites";

/** Lens settings, kept in chrome.storage.local (this browser only). */
export type Mode = "badges" | "dim" | "hide";
export type Settings = { on: boolean; mode: Mode; base: (typeof LENS_ORIGINS)[number] };
export const DEFAULTS: Settings = { on: true, mode: "dim", base: LENS_ORIGINS[0] };

export async function getSettings(): Promise<Settings> {
  const s = (await chrome.storage.local.get("settings")).settings as Partial<Settings> | undefined;
  return {
    on: typeof s?.on === "boolean" ? s.on : DEFAULTS.on,
    mode: s?.mode === "badges" || s?.mode === "dim" || s?.mode === "hide" ? s.mode : DEFAULTS.mode,
    base: LENS_ORIGINS.find((o) => o === s?.base) ?? DEFAULTS.base,
  };
}

export const saveSettings = (s: Settings) => chrome.storage.local.set({ settings: s });

/** What the server answers for a card (lib/lens/rate.ts LensRating). */
export type Badge = { tone: "good" | "warn" | "bad" | "info"; text: string; why: string };
export type Rating = { u: string; name: string | null; badges: Badge[]; dim: string | null };

export type RateAsk = { type: "rate"; from: string; items: { u: string; t: string }[] };
export type HelloAsk = { type: "hello" };
export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; login?: boolean };
