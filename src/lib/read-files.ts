/**
 * Any file a buyer attaches, read as text on their device: screenshots and photos (JPG, PNG, WebP… with the
 * on-device OCR), PDFs (text PDFs directly; scanned ones drawn and read with OCR), Word files (.docx) and plain
 * text or a saved web page. One list of accepted types for every file box, so they all take the same files.
 * Nothing is uploaded: every reader here runs in the browser.
 */

import { readEachScreenshot, type OcrProgress } from "@/lib/ocr";

export const FILE_ACCEPT =
  "image/*,application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,.txt,text/html,.html,.htm";
/** What the file boxes say they take. */
export const FILE_TYPES_TEXT = "PDF, Word (.docx), photo or screenshot (JPG, PNG), or text";

export const MAX_FILES = 6;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;

export type FileKind = "image" | "pdf" | "docx" | "text" | "html";

export function kindOf(f: Pick<File, "name" | "type">): FileKind | null {
  const name = f.name.toLowerCase();
  const type = f.type.toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (type.includes("wordprocessingml") || name.endsWith(".docx")) return "docx";
  if (type === "text/html" || /\.html?$/.test(name)) return "html";
  if (type === "text/plain" || name.endsWith(".txt")) return "text";
  // Raster images only (an SVG is a document that can carry script).
  if (type.startsWith("image/") && !type.includes("svg")) return "image";
  if (!type && /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/.test(name)) return "image";
  return null;
}

/** Files of a kind this can read, at most `max`. "Skipped" counts the rest (a .doc, a zip, an SVG, too many). */
export function pickFiles(list: FileList | File[] | null, max = MAX_FILES): { files: File[]; skipped: number } {
  const all = Array.from(list ?? []);
  const ok = all.filter((f) => f.size > 0 && kindOf(f) !== null).slice(0, max);
  return { files: ok, skipped: all.length - ok.length };
}

/** A saved web page as text: no scripts or styles, one line per block. */
export function htmlText(html: string): string {
  const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th|\/section|\/article)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => (d ? String.fromCodePoint(Number(d)) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[n.toLowerCase()] ?? m))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type ReadFile = { name: string; kind: FileKind; text: string; /** An image's preview (object URL); null for documents. */ thumb: string | null };

/** Each file's text, in order. A file that can't be read gives empty text (the caller says so). */
export async function readFiles(files: File[], onProgress: (p: OcrProgress) => void): Promise<ReadFile[]> {
  const out: ReadFile[] = [];
  const images = files.filter((f) => kindOf(f) === "image");
  let imageTexts: string[] = [];
  try {
    imageTexts = images.length ? await readEachScreenshot(images, onProgress) : [];
  } catch (err) {
    console.error("screenshot reading failed", err instanceof Error ? err.message : "unknown error");
  }
  let img = 0;
  for (const [i, f] of files.entries()) {
    const kind = kindOf(f)!;
    let text = "";
    try {
      if (kind === "image") {
        text = imageTexts[img++] ?? "";
      } else if (kind === "pdf") {
        onProgress({ image: i + 1, of: files.length, pct: 0, loading: true });
        const { readPdf } = await import("@/lib/pdf-read");
        text = (await readPdf(f, onProgress)).text;
      } else if (kind === "docx") {
        const { docxText } = await import("@/lib/docx-text");
        text = await docxText(new Uint8Array(await f.arrayBuffer()));
      } else if (f.size <= MAX_TEXT_BYTES) {
        const raw = await f.text();
        text = kind === "html" ? htmlText(raw) : raw;
      }
    } catch (err) {
      console.error("file reading failed", kind, err instanceof Error ? err.message : "unknown error");
      text = "";
    }
    out.push({ name: f.name || (kind === "image" ? "Screenshot" : "File"), kind, text, thumb: kind === "image" ? URL.createObjectURL(f) : null });
  }
  return out;
}
