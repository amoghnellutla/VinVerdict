/**
 * The text of a Word file (.docx), read on the device. A .docx is a zip; its text is in word/document.xml. Only
 * that one entry is unpacked (with the browser's own DecompressionStream), with a size cap so a "zip bomb" can't
 * fill memory, and the XML is read as text: nothing in the file is run, and no macros exist in .docx.
 */

export const MAX_DOCX_BYTES = 15 * 1024 * 1024;
const MAX_XML_BYTES = 20 * 1024 * 1024;

/** The bytes of one entry of a zip archive (stored or deflated), or null if it isn't there. */
export async function zipEntry(zip: Uint8Array, name: string): Promise<Uint8Array | null> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // End of central directory: signature 0x06054b50, within the last 64 KB + 22 bytes.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count && at + 46 <= zip.length; k++) {
    if (v.getUint32(at, true) !== 0x02014b50) return null;
    const method = v.getUint16(at + 10, true);
    const size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    const commentLen = v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    const entry = dec.decode(zip.subarray(at + 46, at + 46 + nameLen));
    if (entry === name) {
      if (local + 30 > zip.length || v.getUint32(local, true) !== 0x04034b50) return null;
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = zip.subarray(start, start + size);
      if (method === 0) return data;
      if (method !== 8) return null;
      return inflate(data);
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_XML_BYTES) {
      await reader.cancel();
      throw new Error("too large");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Word's XML as plain text: one line per paragraph, tabs and line breaks kept. */
export function documentXmlText(xml: string): string {
  return xml
    // Line breaks in the XML itself are formatting; Word's own breaks are <w:br/> and paragraphs.
    .replace(/[\r\n]+/g, "")
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, "\u0000$1\u0000")
    .replace(/<[^>]+>/g, "")
    .replace(/\u0000/g, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => (d ? String.fromCodePoint(Number(d)) : h ? String.fromCodePoint(parseInt(h, 16)) : ENTITIES[n.toLowerCase()] ?? m))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function docxText(bytes: Uint8Array): Promise<string> {
  if (bytes.length > MAX_DOCX_BYTES) throw new Error("too large");
  const xml = await zipEntry(bytes, "word/document.xml");
  if (!xml) throw new Error("not a Word file");
  return documentXmlText(new TextDecoder().decode(xml));
}
