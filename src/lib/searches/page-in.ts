/**
 * The listing page the PC collector read for a deep check (deep check v2), cleaned before anything uses it: the page's
 * words as plain text (at most 20,000 characters, control characters out), https report links only, and at most 8
 * photos, each a real JPEG, PNG or WebP of at most 1.5 MB (checked by its first bytes, not by what it claims). Pure.
 */

import { PAGE_TEXT_MAX } from "@/lib/buyer-report/page";
import type { PageIn } from "./deep-check";

const MAX_TEXT = PAGE_TEXT_MAX;
const MAX_PHOTOS = 8;
const MAX_PHOTO_BYTES = 1_500_000;

/** The image kinds the vision AI takes, by their magic bytes. */
export function imageKind(b: Buffer): "jpeg" | "png" | "webp" | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

const https = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 1_000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};

export function cleanPageIn(raw: unknown): PageIn | null {
  const p = raw as Record<string, unknown> | null;
  if (!p || typeof p !== "object") return null;
  const url = https(p.url) ?? (typeof p.url === "string" && /^http:\/\//.test(p.url) && p.url.length <= 1_000 ? p.url : null);
  if (!url) return null;
  const text = typeof p.text === "string" ? p.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").slice(0, MAX_TEXT) : "";
  const links = (Array.isArray(p.links) ? p.links.slice(0, 10) : []).map(https).filter((x): x is string => !!x);
  // Each photo with its place in the page's gallery, when the collector says it: a dropped one takes its place with it.
  const places = Array.isArray(p.photo_at) ? p.photo_at : [];
  const kept = (Array.isArray(p.photos) ? p.photos.slice(0, MAX_PHOTOS) : []).flatMap((x, k) => {
    if (typeof x !== "string" || x.length > Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 4 || !/^[A-Za-z0-9+/=\s]+$/.test(x)) return [];
    const b = Buffer.from(x, "base64");
    return b.length <= MAX_PHOTO_BYTES && imageKind(b) ? [{ b, at: Number.isInteger(places[k]) && places[k] > 0 && places[k] <= 500 ? (places[k] as number) : null }] : [];
  });
  const photos = kept.map((x) => x.b);
  const photoAt = photos.length && kept.every((x) => x.at != null) ? kept.map((x) => x.at!) : null;
  const error = typeof p.error === "string" && p.error.trim() ? p.error.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160) : null;
  // How many photos the page has, when the collector counted them: only then can "no photos" be told from failed downloads.
  const photosFound = typeof p.photos_found === "number" && Number.isInteger(p.photos_found) && p.photos_found >= 0 ? p.photos_found : null;
  return { url, text, links, photos, error, ...(photosFound != null ? { photosFound } : {}), ...(photoAt ? { photoAt } : {}) };
}
