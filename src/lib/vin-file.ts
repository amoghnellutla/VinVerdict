/**
 * A VIN from any file the buyer picks: a photo (the on-device VIN reader, several angles) or a PDF / Word file / text
 * (a scanned title, the dealer's paperwork, a saved report), read as text on the device. Nothing is uploaded.
 */

import { readVinPhoto, type VinReadProgress } from "@/lib/ocr";
import { kindOf, readFiles } from "@/lib/read-files";

export async function readVinFile(file: File, onProgress: (p: VinReadProgress) => void, find: (text: string) => { strong: string[]; weak: string[] }): Promise<string[]> {
  if (kindOf(file) === "image") return readVinPhoto(file, onProgress, find);
  const [read] = await readFiles([file], (p) => onProgress({ stage: p.loading ? "loading" : "reading", pct: p.pct }));
  const got = find(read?.text ?? "");
  return got.strong.length ? got.strong : got.weak;
}
