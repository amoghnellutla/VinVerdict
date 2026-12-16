import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { prepareZXingModule as prepareReader, readBarcodes } from "zxing-wasm/reader";
import { prepareZXingModule as prepareWriter, writeBarcode } from "zxing-wasm/writer";
import { cleanTexts } from "./barcode-wasm";
import { barcodeVin } from "./vin-read";

const dist = join(process.cwd(), "node_modules/zxing-wasm/dist");
const worker = readFileSync(join(process.cwd(), "scripts/zxing-worker.js"), "utf8");
// The worker's own reader options, so the test reads with exactly what the phone uses.
const formats = JSON.parse(/formats:\s*(\[[^\]]*\])/.exec(worker)![1]) as string[];

describe("the on-device VIN barcode reader (ZXing)", () => {
  it("reads a door sticker's Code 39 VIN (with its leading I) and its 2-D codes", async () => {
    prepareWriter({ overrides: { wasmBinary: readFileSync(join(dist, "writer/zxing_writer.wasm")).buffer as ArrayBuffer } });
    prepareReader({ overrides: { wasmBinary: readFileSync(join(dist, "reader/zxing_reader.wasm")).buffer as ArrayBuffer } });
    const vin = "4T1B11HK8JU145889";
    for (const [format, text] of [["Code39", "I" + vin], ["Code128", vin], ["DataMatrix", vin], ["QRCode", vin]] as const) {
      const { image } = await writeBarcode(text, { format, scale: 3 });
      const read = await readBarcodes(image!, { formats: formats as never, tryHarder: true, maxNumberOfSymbols: 4 });
      expect(read.filter((r) => r.isValid).map((r) => barcodeVin(r.text)), format).toEqual([vin]);
    }
  });

  it("serves the reader only from this site (no CDN)", () => {
    expect(worker).toContain('importScripts("/ocr/zxing/reader.js")');
    expect(worker).toContain('"/ocr/zxing/" + file');
    expect(worker).not.toMatch(/https?:\/\//);
  });

  it("keeps the worker's answer to a few short strings", () => {
    expect(cleanTexts(["a", 3, null, "x".repeat(500)])).toEqual(["a", "x".repeat(200)]);
    expect(cleanTexts("nope")).toEqual([]);
    expect(cleanTexts(Array(20).fill("v"))).toHaveLength(8);
  });
});
