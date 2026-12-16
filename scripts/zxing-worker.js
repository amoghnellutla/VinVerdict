/*
 * VinVerdict's barcode reader (ZXing, compiled to WebAssembly), for browsers without one of their own: Safari on the
 * iPhone has no BarcodeDetector. It reads the VIN barcode on a door sticker from a camera frame or a photo, on the
 * device. Copied to public/ocr/zxing/worker.js by scripts/copy-ocr-assets.mjs and served with /ocr's own strict
 * policy (next.config.ts): it loads only this site's files and nothing leaves the phone.
 *
 * In: { id, image } where image is an ImageData (a frame) or a Blob (a photo).
 * Out: { id, texts } with what each valid barcode says (short plain text), or { id, error: true }.
 */
importScripts("/ocr/zxing/reader.js");

const Z = self.ZXingWASM;
Z.prepareZXingModule({ overrides: { locateFile: (file) => "/ocr/zxing/" + file } });

// The barcodes a VIN is printed in: Code 39 on door stickers (most), Code 128, and the 2-D codes on newer labels.
const OPTIONS = { formats: ["Code39", "Code128", "DataMatrix", "QRCode", "PDF417"], tryHarder: true, maxNumberOfSymbols: 4 };

self.onmessage = async (event) => {
  const { id, image } = event.data || {};
  try {
    const found = await Z.readBarcodes(image, OPTIONS);
    const texts = found.filter((r) => r.isValid && typeof r.text === "string").map((r) => r.text.slice(0, 200));
    self.postMessage({ id, texts });
  } catch {
    self.postMessage({ id, error: true });
  }
};
