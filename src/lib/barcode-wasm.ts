/**
 * The VIN barcode reader for browsers that have none of their own (Safari on the iPhone has no BarcodeDetector):
 * ZXing compiled to WebAssembly, run in a worker served from /ocr/zxing/ (scripts/zxing-worker.js), on the device.
 * One worker per page, started on first use (about 1 MB, kept by the phone a week). Browser only.
 *
 * Every call resolves: the barcodes' texts (maybe none), or null when the reader can't run here (no workers, the
 * files didn't load, too slow), so the caller falls back to reading the printed VIN.
 */

type Reply = { id: number; texts?: unknown; error?: boolean };

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const waiting = new Map<number, (texts: string[] | null) => void>();

function settleAll(texts: string[] | null) {
  for (const done of waiting.values()) done(texts);
  waiting.clear();
}

function getWorker(): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker("/ocr/zxing/worker.js");
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<Reply>) => {
    const done = waiting.get(e.data?.id);
    if (!done) return;
    waiting.delete(e.data.id);
    done(e.data.error ? null : cleanTexts(e.data.texts));
  };
  // The script or its WebAssembly didn't load (offline on first use, blocked): stop trying on this page.
  worker.onerror = () => {
    broken = true;
    worker?.terminate();
    worker = null;
    settleAll(null);
  };
  return worker;
}

/** What the worker sent, kept to short strings (it's this site's own file, but nothing is trusted blindly). */
export function cleanTexts(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 200)).slice(0, 8) : [];
}

/**
 * The barcodes in a camera frame or a photo. `wait` covers the first call, which also loads the reader.
 * Null: the reader can't run here (or took too long); fall back to the printed VIN.
 */
export function readBarcodesOnDevice(image: ImageData | Blob, wait = 15_000): Promise<string[] | null> {
  const w = getWorker();
  if (!w) return Promise.resolve(null);
  const id = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (waiting.delete(id)) resolve(null);
    }, wait);
    waiting.set(id, (texts) => {
      clearTimeout(timer);
      resolve(texts);
    });
    try {
      w.postMessage({ id, image });
    } catch {
      waiting.delete(id);
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** A video frame as pixels, at most `maxWidth` wide (a barcode needs detail, not a 4K frame). */
export function frameData(video: HTMLVideoElement, maxWidth = 1280): ImageData | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const scale = Math.min(1, maxWidth / vw);
  const c = document.createElement("canvas");
  c.width = Math.round(vw * scale);
  c.height = Math.round(vh * scale);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, c.width, c.height);
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** A photo as pixels (the browser decodes it, so an iPhone's HEIC works too), at most `maxSide` on its long side. */
export async function photoData(file: Blob, maxSide = 2400): Promise<ImageData | null> {
  if (typeof createImageBitmap === "undefined") return null;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return ctx.getImageData(0, 0, c.width, c.height);
  } catch {
    return null;
  }
}
