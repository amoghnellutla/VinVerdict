/**
 * What the person told VinVerdict about a car, kept on their own device (localStorage)
 * for 7 days, so a refresh or coming back later doesn't lose it. Per ad: keyed by the
 * VIN and the seller (sellerPrint), or by the pasted text when there's no VIN, so another
 * seller's ad for the same VIN starts clean (Dec 16 review: a seller's conversation never
 * follows the VIN alone). Never sent anywhere. Any storage
 * error (private mode, full, blocked) just means nothing is kept.
 */

import { checkTitleRead, type TitleRead } from "@/lib/title-read";
import { checkDash, type DashRead } from "@/lib/ai/dash-read";
import { checkVin } from "@/lib/vin";
import type { Told } from "./apply";
import { holdPass } from "./facts";

const PREFIX = "vv-told:";
const KEEP_MS = 7 * 86_400_000;
const MAX_ITEMS = 20;

const hash = (s: string) => {
  let h = 0;
  for (const ch of s.slice(0, 2_000)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
};

/**
 * Who is selling this car in this ad: the seller type, the dealer's name, the ZIP, the first phone and the ad's miles.
 * The same ad pasted again (or with a lower price, or with the VIN added) gives the same print; another seller's ad
 * for the same VIN almost always differs in one of them.
 */
export function sellerPrint(l: { sellerType: string; dealerName?: string | null; dealerCard?: { name: string } | null; zip: string | null; phones: string[]; miles: number | null }): string {
  const name = (l.dealerCard?.name ?? l.dealerName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return [l.sellerType, name, l.zip ?? "", l.phones[0] ?? "", l.miles ?? ""].join("|");
}

/** A short stable key for one ad of a car: the VIN and the seller (sellerPrint), else the pasted text. */
export function toldKey(vin: string | null, text: string, seller = ""): string {
  if (vin) return `${PREFIX}${vin}${seller ? `:${hash(seller)}` : ""}`;
  return `${PREFIX}t${hash(text)}`;
}

const valid = (t: unknown): t is Told => {
  const o = t as Told;
  return !!o && typeof o.id === "string" && typeof o.label === "string" && o.label.length <= 300 && (o.text === undefined || (typeof o.text === "string" && o.text.length <= 20_000));
};

/** A clean inspection saved from words alone (before the yes was asked for) isn't brought back; the rest of what was told is. */
const confirmed = (t: Told): Told[] => {
  if (!Array.isArray(t.facts)) return [t];
  const { now, pass } = holdPass(t.facts);
  if (!pass) return [t];
  return now.length || t.reply || t.listing || t.auction ? [{ ...t, facts: now.length ? now : undefined }] : [];
};

export function loadTold(key: string, now = Date.now()): Told[] {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return [];
    const v = JSON.parse(raw) as { at?: number; told?: unknown };
    if (typeof v.at !== "number" || now - v.at > KEEP_MS || !Array.isArray(v.told)) return [];
    return v.told.filter(valid).slice(0, MAX_ITEMS).flatMap(confirmed);
  } catch {
    return [];
  }
}

export function saveTold(key: string, told: Told[], now = Date.now()): void {
  try {
    if (told.length) globalThis.localStorage?.setItem(key, JSON.stringify({ at: now, told: told.slice(-MAX_ITEMS) }));
    else globalThis.localStorage?.removeItem(key);
  } catch {
    // Storage blocked or full: nothing is kept, the page still works.
  }
}

/**
 * The conversation with the assistant, kept the same way (this device, 7 days, per car), so
 * coming back shows what was asked and answered. Screenshots and report text for a close read
 * aren't kept (their links die with the page); the last 40 messages are.
 */
export type StoredMsg = { id: string; who: "you" | "vv"; text: string; [k: string]: unknown };
const MAX_MSGS = 40;

const validMsg = (m: unknown): m is StoredMsg => {
  const o = m as StoredMsg;
  return !!o && typeof o.id === "string" && (o.who === "you" || o.who === "vv") && typeof o.text === "string" && o.text.length <= 5_000;
};

export function loadThread<T extends StoredMsg>(key: string, now = Date.now()): T[] {
  try {
    const raw = globalThis.localStorage?.getItem(`${key}:thread`);
    if (!raw) return [];
    const v = JSON.parse(raw) as { at?: number; thread?: unknown };
    if (typeof v.at !== "number" || now - v.at > KEEP_MS || !Array.isArray(v.thread)) return [];
    return v.thread.filter(validMsg).slice(-MAX_MSGS) as T[];
  } catch {
    return [];
  }
}

export function saveThread(key: string, thread: StoredMsg[], now = Date.now()): void {
  try {
    const keep = thread.slice(-MAX_MSGS).map((m) => {
      const copy = { ...m };
      delete copy.read;
      return copy;
    });
    if (keep.length) globalThis.localStorage?.setItem(`${key}:thread`, JSON.stringify({ at: now, thread: keep }));
    else globalThis.localStorage?.removeItem(`${key}:thread`);
  } catch {
    // Storage blocked or full: the conversation just isn't kept.
  }
}

/**
 * What was checked at the car (the VINs read and the dashboard reading), per car, 7 days. On a
 * phone, opening the camera can unload the page; this brings the results back. Every value is
 * re-checked on load (a VIN must pass its check digit, the reading the dashboard check).
 */
export type AtCarSaved = {
  vins: Partial<Record<"plate" | "door" | "title", string | null>>;
  dash: DashRead | null;
  /** What the title photo says beyond its VIN (lib/title-read), and the seller's name from their ID. */
  title?: TitleRead | null;
  seller?: string;
};

export function loadAtCar(key: string, now = Date.now()): AtCarSaved {
  try {
    const raw = globalThis.localStorage?.getItem(`${key}:atcar`);
    if (!raw) return { vins: {}, dash: null };
    const v = JSON.parse(raw) as { at?: number; vins?: Record<string, unknown>; dash?: unknown; title?: unknown; seller?: unknown };
    if (typeof v.at !== "number" || now - v.at > KEEP_MS) return { vins: {}, dash: null };
    const vins: AtCarSaved["vins"] = {};
    for (const place of ["plate", "door", "title"] as const) {
      const x = v.vins?.[place];
      if (typeof x === "string" && checkVin(x).ok) vins[place] = x;
    }
    return { vins, dash: v.dash ? checkDash(v.dash) : null, title: v.title ? checkTitleRead(v.title) : null, seller: typeof v.seller === "string" ? v.seller.slice(0, 80) : "" };
  } catch {
    return { vins: {}, dash: null };
  }
}

export function saveAtCar(key: string, saved: AtCarSaved, now = Date.now()): void {
  try {
    const empty = !Object.values(saved.vins).some(Boolean) && !saved.dash && !saved.title && !saved.seller;
    if (empty) globalThis.localStorage?.removeItem(`${key}:atcar`);
    else globalThis.localStorage?.setItem(`${key}:atcar`, JSON.stringify({ at: now, ...saved }));
  } catch {
    // Storage blocked: the results just aren't kept.
  }
}
