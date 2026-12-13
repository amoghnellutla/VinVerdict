import { describe, expect, it } from "vitest";
import calibration from "./fixtures/calibration.json";
import { bitsApart, fromSigned, printPixels, samePhoto, toSigned, type PhotoPrint } from "./print";
import { PRINT_WASM_SHA256 } from "./print-wasm";

/** A photo-like test picture (smooth shapes on a sky gradient), from a seed. */
function scene(w: number, h: number, seed: number): Uint8Array {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const rnd = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return (s % 1000) / 1000;
  };
  const blobs = Array.from({ length: 7 }, () => [rnd(), rnd(), 0.08 + rnd() * 0.3, rnd() * 255, rnd() * 255, rnd() * 255]);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = [200 - (y / h) * 120, 210 - (y / h) * 80, 230];
    for (const [bx, by, r, R, G, B] of blobs) if ((x / w - bx) ** 2 + (y / h - by) ** 2 < r * r) c = [R, G, B];
    out.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
  }
  return out;
}

describe("the WebAssembly photo engine", () => {
  it("is the embedded build", () => expect(PRINT_WASM_SHA256).toMatch(/^[0-9a-f]{64}$/));

  it("prints a picture, and the same picture at half size, as the same photo", async () => {
    const a = (await printPixels(scene(320, 240, 3), 320, 240))!;
    const big = scene(320, 240, 3);
    const half = new Uint8Array(160 * 120 * 4);
    for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) half.set(big.subarray(((y * 2) * 320 + x * 2) * 4, ((y * 2) * 320 + x * 2) * 4 + 4), (y * 160 + x) * 4);
    const b = (await printPixels(half, 160, 120))!;
    expect(Object.values(a).every((v) => /^[0-9a-f]{16}$/.test(v))).toBe(true);
    expect(samePhoto(a, b)).toBe("same");
    expect(samePhoto(a, (await printPixels(scene(320, 240, 4), 320, 240))!)).toBeNull();
  });

  it("gives nothing for a tiny or blank picture", async () => {
    expect(await printPixels(new Uint8Array(10 * 10 * 4), 10, 10)).toBeNull();
    expect(await printPixels(new Uint8Array(64 * 64 * 4).fill(255), 64, 64)).toBeNull();
  });

  it("stores prints as Postgres bigints and reads them back", () => {
    for (const h of ["0000000000000000", "ffffffffffffffff", "8000000000000000", "7fffffffffffffff", "1f2ac9a0b28310be"]) expect(fromSigned(toSigned(h))).toBe(h);
    expect(toSigned("ffffffffffffffff")).toBe("-1");
    expect(bitsApart("0000000000000000", "ffffffffffffffff")).toBe(64);
  });
});

describe("samePhoto on real listing photos (fixtures/calibration.json)", () => {
  const fx = calibration as { same: { a: PhotoPrint; b: PhotoPrint; why: string }[]; different: { a: PhotoPrint; b: PhotoPrint; why: string }[] };
  it("has enough cases to mean something", () => {
    expect(fx.same.length).toBeGreaterThanOrEqual(20);
    expect(fx.different.length).toBeGreaterThanOrEqual(30);
  });
  it("finds every copy of the same photo (other size, thumbnail, double-posted listing)", () => {
    for (const x of fx.same) expect(samePhoto(x.a, x.b), x.why).toBe("same");
  });
  it("never calls two different photos the same, even a dealer's photo-booth shots of different cars", () => {
    for (const x of fx.different) {
      expect(samePhoto(x.a, x.b), x.why).toBeNull();
      expect(samePhoto(x.b, x.a), x.why).toBeNull();
    }
  });
});
