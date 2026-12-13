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
export type Rating = { u: string; name: string | null; price: number; miles: number | null; badges: Badge[]; dim: string | null };
export type FitLine = { rule: string; status: "met" | "unmet" | "unknown"; detail: string };

export type RateAsk = { type: "rate"; from: string; items: { u: string; t: string }[] };
export type HelloAsk = { type: "hello" };
export type PanelAsk =
  | { type: "panel"; op: "listing" | "check" | "track" | "photos" | "look"; u: string; t: string; status?: string | null; photos?: string[] }
  | { type: "panel"; op: "chat"; u: string | null; t: string; seller: string; mine: string; save: boolean };

/** A chat thread on screen (read-chat.ts): the listing it's about, the header's words, each side's messages. */
export type ChatInfo = { u: string | null; t: string; seller: string; mine: string };

/** What a content script tells the side panel about its page. */
export type PageInfo = { cards: Rating[]; problem: string | null; listing: { u: string; t: string; photos: string[] } | null; chat: ChatInfo | null };
export type RememberAsk = { type: "remember"; from: string; items: { u: string; t: string; i: string }[] };
export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; login?: boolean };
