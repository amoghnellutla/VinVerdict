/**
 * Photo fingerprints (plan step 4): the Rust engine in engines/photo-print, compiled to WebAssembly and embedded in
 * print-wasm.ts, so the server, the website and Lens run the same file with no loader. A print is five 64-bit
 * perceptual hashes, kept as 16 hex digits each:
 * - p: the whole photo's low frequencies (survives resizing, recompression, brightness);
 * - d: the brightness gradients (a second, independent opinion on p);
 * - c: the middle 80% (survives a cropped edge or a caption bar);
 * - m: the photo mirrored (only ever looked up, never stored: stolen photos get flipped to dodge image search);
 * - s: the middle square (what Craigslist, Facebook and OfferUp thumbnails show).
 * Plain borders are trimmed first; a blank picture gets no print. Only prints are kept, never the photos.
 */

import { PRINT_WASM_BASE64 } from "./print-wasm";

export const PRINT_VERSION = 1;
export type PhotoPrint = { p: string; d: string; c: string; m: string; s: string };

type Engine = {
  memory: WebAssembly.Memory;
  vv_alloc(len: number): number;
  vv_free(ptr: number, len: number): void;
  vv_print(ptr: number, w: number, h: number, out: number): number;
  vv_version(): number;
};

let ready: Promise<Engine> | null = null;

function wasmBytes(): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== "undefined") return Uint8Array.from(Buffer.from(PRINT_WASM_BASE64, "base64"));
  const bin = atob(PRINT_WASM_BASE64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The engine, started once (about a millisecond); it asks for nothing from outside (no imports). */
export function engine(): Promise<Engine> {
  ready ??= WebAssembly.instantiate(wasmBytes(), {}).then((r) => {
    const e = r.instance.exports as unknown as Engine;
    if (e.vv_version() !== PRINT_VERSION) throw new Error("photo engine version mismatch");
    return e;
  });
  return ready;
}

const hex = (v: bigint) => v.toString(16).padStart(16, "0");

/** The print of `w` x `h` RGBA pixels, or null when the picture is too small (under 16 px) or blank. */
export async function printPixels(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Promise<PhotoPrint | null> {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w > 8192 || h > 8192 || rgba.length < w * h * 4) return null;
  const e = await engine();
  const len = w * h * 4;
  const ptr = e.vv_alloc(len);
  const out = e.vv_alloc(40);
  try {
    new Uint8Array(e.memory.buffer, ptr, len).set(rgba.subarray(0, len));
    if (e.vv_print(ptr, w, h, out) !== 1) return null;
    const v = new DataView(e.memory.buffer, out, 40);
    const at = (i: number) => v.getBigUint64(i * 8, true);
    return { p: hex(at(0)), d: hex(at(1)), c: hex(at(2)), m: hex(at(3)), s: hex(at(4)) };
  } finally {
    e.vv_free(ptr, len);
    e.vv_free(out, 40);
  }
}

const HEX16 = /^[0-9a-f]{16}$/;
export const isPrintHex = (x: unknown): x is string => typeof x === "string" && HEX16.test(x);

/** Bits that differ between two hashes (0 the same, about 32 for unrelated photos). */
export function bitsApart(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    x &= x - BigInt(1);
    n++;
  }
  return n;
}

/** A print as Postgres bigints (signed 64-bit, as text) and back. */
export const toSigned = (h: string) => BigInt.asIntN(64, BigInt(`0x${h}`)).toString();
export const fromSigned = (v: string | number) => hex(BigInt.asUintN(64, BigInt(v)));
/** The four stored hashes of a print, as Postgres bigints (the mirror is only ever looked up). */
export const signedPrint = (x: PhotoPrint) => ({ p: toSigned(x.p), d: toSigned(x.d), c: toSigned(x.c), s: toSigned(x.s) });

export type Stored = Pick<PhotoPrint, "p" | "d" | "c" | "s">;
export type Same = "same" | "cropped" | "thumbnail" | "mirrored";

/**
 * Whether two prints are the same photo, and how. Measured on 257 real Craigslist photos from 45 posts
 * (fixtures/calibration.json, 2026-12-13): the same photo at another size or as the site's thumbnail differs by at
 * most 2 bits in p, 4 in d, 2 in c, 4 in s (6 all together); different photos sit about 30 bits apart in each, but a
 * dealer's photo-booth shots of different cars (same wall, same spot) come as close as 8 bits in one hash. All four
 * together never came under 47. So "same" needs every hash to agree; one hash alone (a thumbnail cut differently, a
 * cropped or mirrored copy) needs 4 bits or fewer, and the listing-level rule (twins.ts) asks two such photos.
 */
export function samePhoto(a: PhotoPrint | Stored, b: Stored): Same | null {
  const d = (x: string, y: string) => bitsApart(x, y);
  const [p, dd, c, s] = [d(a.p, b.p), d(a.d, b.d), d(a.c, b.c), d(a.s, b.s)];
  if (p <= 6 && s <= 6 && p + dd + c + s <= 20) return "same";
  if (s <= 4) return "thumbnail";
  if (d(a.c, b.p) <= 4 || d(a.p, b.c) <= 4) return "cropped";
  if ("m" in a && d(a.m, b.p) <= 4) return "mirrored";
  return null;
}

/** "same" is strong on its own; the other kinds rest on one hash and count only two at a time. */
export const strongSame = (k: Same | null) => k === "same";
