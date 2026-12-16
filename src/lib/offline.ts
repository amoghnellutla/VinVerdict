/**
 * Getting VinVerdict ready for one bar of signal at the car. Browser only.
 *  - `prepareOffline`: registers the service worker (public/sw.js) and has it save /offline (the at-the-car notes
 *    kept on this phone) with its files, so a page that can't load opens that instead. Small; done when the
 *    "At the car" tab opens.
 *  - `getReady`: also downloads the on-device readers ahead of time (the photo reader, about 7 MB, and the barcode
 *    reader, about 1 MB), so reading the title or a VIN works with no signal. Only when the buyer asks.
 * Nothing about the car is sent anywhere; every step resolves false when the browser can't do it.
 */
import { readBarcodesOnDevice } from "@/lib/barcode-wasm";

const READY_KEY = "vv-offline-ready";

export async function prepareOffline(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !("caches" in globalThis)) return false;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    const reg = await navigator.serviceWorker.ready;
    const sw = reg.active;
    if (!sw) return false;
    return await new Promise<boolean>((resolve) => {
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(false), 30_000);
      ch.port1.onmessage = (e: MessageEvent<{ ok?: boolean }>) => {
        clearTimeout(timer);
        resolve(e.data?.ok === true);
      };
      sw.postMessage({ type: "cache-offline" }, [ch.port2]);
    });
  } catch {
    return false;
  }
}

/** Load the photo reader once (its files and English data stay on the phone), then let it go. */
async function warmPhotoReader(): Promise<boolean> {
  try {
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("eng", 1, {
      workerPath: "/ocr/worker.min.js",
      corePath: "/ocr/core",
      langPath: `${window.location.origin}/ocr/lang`,
      workerBlobURL: false,
    });
    await worker.terminate();
    return true;
  } catch {
    return false;
  }
}

/** Load the barcode reader once (a blank frame: it finds nothing, but its files are now on the phone). */
async function warmBarcodeReader(): Promise<boolean> {
  if (typeof ImageData === "undefined") return false;
  return (await readBarcodesOnDevice(new ImageData(16, 16), 60_000)) !== null;
}

export type ReadyResult = { offline: boolean; photo: boolean; barcode: boolean };

export async function getReady(): Promise<ReadyResult> {
  // The worker first, so the readers' files go through it (and it keeps a copy).
  const offline = await prepareOffline();
  if (offline && !navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 3_000);
      navigator.serviceWorker.addEventListener("controllerchange", () => { clearTimeout(t); resolve(); }, { once: true });
    });
  }
  const [photo, barcode] = await Promise.all([warmPhotoReader(), warmBarcodeReader()]);
  if (offline && photo && barcode) {
    try {
      localStorage.setItem(READY_KEY, String(Date.now()));
    } catch {
      // Not kept: the button just shows again.
    }
  }
  return { offline, photo, barcode };
}

/** When this phone was last made ready (the readers' files are kept about a week), or null. */
export function readyAt(now = Date.now()): number | null {
  try {
    const t = Number(localStorage.getItem(READY_KEY));
    return Number.isFinite(t) && t > 0 && now - t < 6 * 86_400_000 ? t : null;
  } catch {
    return null;
  }
}

/** What to say after getting ready: what works with no signal, and what didn't download. */
export function readyText(r: ReadyResult): string {
  if (r.offline && r.photo && r.barcode) return "Ready. With no signal, reading the title, the barcode and the walk-around still work, and a page that can't load opens your notes for this car.";
  const missing = [!r.photo && "the photo reader", !r.barcode && "the barcode reader", !r.offline && "the offline page"].filter(Boolean).join(" and ");
  return `Couldn't get ${missing} onto this phone (weak signal, or this browser doesn't allow it). Try again on Wi-Fi.`;
}
