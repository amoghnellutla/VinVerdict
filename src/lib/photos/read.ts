import "server-only";
import sharp from "sharp";
import { printPixels, type PhotoPrint } from "./print";

/**
 * Reads listing photos on the server and prints them (plan step 4). Only from the listing sites' own image hosts:
 * the server never fetches an address a request names freely (no requests to other hosts, to a private network or
 * through a redirect elsewhere). A photo is read once, shrunk to 256 px and printed; nothing is kept but the print.
 */

/** The listing sites' image hosts (a photo elsewhere is skipped and counted, never guessed at). */
export const PHOTO_HOSTS = [
  "fbcdn.net", // Facebook Marketplace (scontent-*.xx.fbcdn.net)
  "images.craigslist.org",
  "images.offerup.com",
  "static.cargurus.com",
  "images.autotrader.com",
  "platform.cstatic-images.com", // Cars.com
  "img2.carmax.com",
  "cdnblob.carvana.io",
  "listings-prod.tcimg.net", // TrueCar
] as const;

export function photoHostOk(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    return PHOTO_HOSTS.some((s) => h === s || h.endsWith(`.${s}`));
  } catch {
    return false;
  }
}

const MAX_BYTES = 4_000_000;

/** One photo's bytes: allowed hosts only (each redirect checked too), an image, at most 4 MB, within the time. */
async function photoBytes(url: string, signal: AbortSignal): Promise<Buffer | null> {
  let at = url;
  for (let hop = 0; hop < 3; hop++) {
    if (!photoHostOk(at)) return null;
    const res = await fetch(at, { redirect: "manual", signal, headers: { Accept: "image/avif,image/webp,image/jpeg,image/*", "User-Agent": "VinVerdict/0.1 (photo check)" } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      at = new URL(next, at).toString();
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES || !res.body) return null;
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
    return Buffer.concat(parts);
  }
  return null;
}

/** An image file's print (decoded with sharp at most 256 px across), or null when it isn't a readable picture. */
export async function printImage(bytes: Buffer): Promise<PhotoPrint | null> {
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" })
      .rotate()
      .resize(256, 256, { fit: "inside", withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return printPixels(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height);
  } catch {
    return null;
  }
}

/** A photo as a small JPEG data URL for the free vision AI (768 px across): held in memory for one request, never kept. */
export async function aiJpeg(bytes: Buffer): Promise<string | null> {
  try {
    const out = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" })
      .rotate()
      .resize(768, 768, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 72, mozjpeg: true })
      .toBuffer();
    return `data:image/jpeg;base64,${out.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Up to `max` photos as JPEGs for the AI, 4 at a time, the same hosts and limits as the prints. */
export async function photosForAi(urls: string[], { max = 6, untilMs = Date.now() + 12_000 } = {}): Promise<{ photos: { i: number; url: string; jpeg: string }[]; skipped: number; failed: number }> {
  const r = await eachPhoto(urls, max, untilMs, aiJpeg);
  return { photos: r.done.map(({ i, url, value }) => ({ i, url, jpeg: value })), skipped: r.skipped, failed: r.failed };
}

export type Printed = { i: number; url: string; print: PhotoPrint };

/**
 * Prints up to `max` photos, 4 at a time, stopping at `untilMs`. `skipped` counts photos on hosts not on the list,
 * `failed` the ones that didn't load or decode in time.
 */
export async function printPhotos(urls: string[], { max = 12, untilMs = Date.now() + 15_000 } = {}): Promise<{ printed: Printed[]; skipped: number; failed: number }> {
  const r = await eachPhoto(urls, max, untilMs, printImage);
  return { printed: r.done.map(({ i, url, value }) => ({ i, url, print: value })), skipped: r.skipped, failed: r.failed };
}

async function eachPhoto<T>(urls: string[], max: number, untilMs: number, make: (bytes: Buffer) => Promise<T | null>) {
  const list = [...new Set(urls)].slice(0, max);
  const done: { i: number; url: string; value: T }[] = [];
  let skipped = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      const url = list[i];
      if (!photoHostOk(url)) {
        skipped++;
        continue;
      }
      const left = untilMs - Date.now();
      if (left < 500) {
        failed++;
        continue;
      }
      try {
        const bytes = await photoBytes(url, AbortSignal.timeout(Math.min(6_000, left)));
        const value = bytes ? await make(bytes) : null;
        if (value) done.push({ i, url, value });
        else failed++;
      } catch {
        failed++;
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { done: done.sort((a, b) => a.i - b.i), skipped, failed };
}
