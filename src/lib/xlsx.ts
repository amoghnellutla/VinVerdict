/**
 * A small Excel (.xlsx) writer: several sheets, a fixed set of styles (header, money, miles, colored deal labels,
 * links, wrapped text), column widths, frozen panes, filters, merged title cells and clickable links. No dependency:
 * an .xlsx is a zip of a few XML files; this writes them, stored (not compressed). Every value is written as a
 * number or as plain text, never as a formula, so a listing's text can't run anything in Excel. Pure.
 */

export type Style =
  | "text" | "wrap" | "bold" | "muted" | "title" | "subtitle" | "header" | "money" | "miles" | "link"
  | "great" | "good" | "fair" | "overpay" | "risky" | "pick" | "warn" | "section" | "caution";

export type Cell = string | number | null | undefined | { v: string | number | null | undefined; s?: Style; link?: string };

export type Sheet = {
  name: string;
  /** Column widths, in characters. */
  widths: number[];
  rows: Cell[][];
  /** Freeze the rows above and the columns left of this cell (e.g. { row: 1, col: 2 }). */
  freeze?: { row: number; col: number };
  /** Add filter buttons to this header row (1-based) across all columns. */
  filterRow?: number;
  /** Merged ranges like "A1:H1". */
  merges?: string[];
  /** Default style for cells without one, per column. */
  colStyles?: (Style | undefined)[];
  /** Row heights in points, by row index (0-based); a number applies to every row from `rowHeightFrom` on. */
  rowHeights?: (number | undefined)[];
  rowHeight?: number;
  rowHeightFrom?: number;
};

// Order matters: the index is the style id in styles.xml.
const STYLES: Style[] = ["text", "wrap", "bold", "muted", "title", "subtitle", "header", "money", "miles", "link", "great", "good", "fair", "overpay", "risky", "pick", "warn", "section", "caution"];
const sid = (s: Style | undefined) => Math.max(0, STYLES.indexOf(s ?? "text"));

const esc = (s: string) =>
  s
    // Characters XML can't hold.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const FORMULA_START = /^[=+\-@\t\r]/;

const safeLink = (u: string | undefined) => (u && /^https?:\/\/[^\s"<>]+$/i.test(u) && u.length <= 2000 ? u : null);

function sheetXml(sh: Sheet): { xml: string; links: string[] } {
  const links: string[] = [];
  const hyper: string[] = [];
  const rowsXml = sh.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const ref = `${colName(c)}${r + 1}`;
          const o = cell != null && typeof cell === "object" ? cell : { v: cell };
          const style = sid(o.s ?? sh.colStyles?.[c]);
          const link = safeLink("link" in o ? o.link : undefined);
          if (link) {
            links.push(link);
            hyper.push(`<hyperlink ref="${ref}" r:id="rId${links.length}"/>`);
          }
          const v = o.v;
          if (v == null || v === "") return style ? `<c r="${ref}" s="${style}"/>` : "";
          if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
          const text = String(v);
          // Stored as text, never a formula; text that starts like one (= + - @, tab, CR: "=HYPERLINK(...)" in a
          // listing) also gets Excel's quote prefix, so editing the cell (F2, Enter) can't turn it into one.
          const shown = link ? sid("link") : style;
          return `<c r="${ref}" s="${FORMULA_START.test(text) ? shown + STYLES.length : shown}" t="inlineStr"><is><t xml:space="preserve">${esc(text.slice(0, 32_000))}</t></is></c>`;
        })
        .join("");
      const ht = sh.rowHeights?.[r] ?? (sh.rowHeight && r >= (sh.rowHeightFrom ?? 0) ? sh.rowHeight : undefined);
      return `<row r="${r + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ""}>${cells}</row>`;
    })
    .join("");
  const f = sh.freeze;
  const pane = f && (f.row > 0 || f.col > 0)
    ? `<pane${f.col ? ` xSplit="${f.col}"` : ""}${f.row ? ` ySplit="${f.row}"` : ""} topLeftCell="${colName(f.col)}${f.row + 1}" activePane="${f.row && f.col ? "bottomRight" : f.row ? "bottomLeft" : "topRight"}" state="frozen"/>`
    : "";
  const cols = sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  const width = Math.max(sh.widths.length, 1);
  const filter = sh.filterRow ? `<autoFilter ref="A${sh.filterRow}:${colName(width - 1)}${Math.max(sh.rows.length, sh.filterRow)}"/>` : "";
  const merges = sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    (cols ? `<cols>${cols}</cols>` : "") +
    `<sheetData>${rowsXml}</sheetData>` +
    filter +
    merges +
    (hyper.length ? `<hyperlinks>${hyper.join("")}</hyperlinks>` : "") +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>` +
    `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`;
  return { xml, links };
}

/** One xf per Style, in STYLES order. */
const XFS = [
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment vertical="top"/></xf>`, // text
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`, // wrap
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment vertical="top"/></xf>`, // bold
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`, // muted
  `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>`, // title
  `<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`, // subtitle
  `<xf numFmtId="0" fontId="5" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`, // header
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment vertical="top"/></xf>`, // money
  `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment vertical="top"/></xf>`, // miles
  `<xf numFmtId="0" fontId="6" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment vertical="top"/></xf>`, // link
  `<xf numFmtId="0" fontId="7" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>`, // great
  `<xf numFmtId="0" fontId="8" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>`, // good
  `<xf numFmtId="0" fontId="9" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>`, // fair
  `<xf numFmtId="0" fontId="10" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>`, // overpay
  `<xf numFmtId="0" fontId="11" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>`, // risky
  `<xf numFmtId="0" fontId="1" fillId="8" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`, // pick
  `<xf numFmtId="0" fontId="0" fillId="9" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`, // warn
  `<xf numFmtId="0" fontId="1" fillId="10" borderId="0" xfId="0" applyFont="1" applyFill="1"/>`, // section
  `<xf numFmtId="0" fontId="12" fillId="11" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>`, // caution
];

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="165" formatCode="#,##0"/></numFmts>` +
  // fonts: 0 normal, 1 bold, 2 muted, 3 title, 4 subtitle, 5 header (white bold), 6 link, 7 white bold, 8 dark green bold, 9 amber bold, 10 red bold, 11 grey, 12 dark orange bold
  `<fonts count="13">` +
  `<font><sz val="11"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
  `<font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="18"/><color rgb="FF0F2A4A"/><name val="Calibri"/></font>` +
  `<font><sz val="12"/><color rgb="FF374151"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
  `<font><u/><sz val="11"/><color rgb="FF1D4ED8"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><color rgb="FF14532D"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><color rgb="FF78350F"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><color rgb="FF7F1D1D"/><name val="Calibri"/></font>` +
  `<font><sz val="11"/><color rgb="FF6B7280"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><color rgb="FF9A3412"/><name val="Calibri"/></font>` +
  `</fonts>` +
  // fills: 0 none, 1 gray125 (required), 2 header navy, 3 great green, 4 good light green, 5 fair amber, 6 overpay red, 7 risky grey, 8 pick pale, 9 warn pale amber, 10 section pale blue, 11 caution orange
  `<fills count="12">` +
  `<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF0F2A4A"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF15803D"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF0FDF4"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFE0EAF5"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFFEDD5"/><bgColor indexed="64"/></patternFill></fill>` +
  `</fills>` +
  `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>` +
  `<border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  // One xf per Style, in STYLES order, then the same again with quotePrefix (text that starts like a formula).
  `<cellXfs count="${XFS.length * 2}">` +
  XFS.join("") +
  XFS.map((x) => x.replace("<xf ", '<xf quotePrefix="1" ')).join("") +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/** Sheet names: Excel allows 31 characters, no []:*?/\ and unique. */
function sheetName(n: string, used: Set<string>): string {
  const base = n.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Sheet";
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
  used.add(name.toLowerCase());
  return name;
}

export function writeXlsx(sheets: Sheet[]): Uint8Array {
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const files: [string, string][] = [];
  files.push([
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
      `</Types>`,
  ]);
  files.push([
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  ]);
  files.push([
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
      names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
      `</sheets>` +
      // Filters need a defined name per sheet for Excel to keep them.
      `<definedNames>${sheets
        .map((s, i) => (s.filterRow ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i]).replace(/'/g, "''")}'!$A$${s.filterRow}:$${colName(Math.max(s.widths.length, 1) - 1)}$${Math.max(s.rows.length, s.filterRow)}</definedName>` : ""))
        .join("")}</definedNames>` +
      `</workbook>`,
  ]);
  files.push([
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`,
  ]);
  files.push(["xl/styles.xml", STYLES_XML]);
  sheets.forEach((sh, i) => {
    const { xml, links } = sheetXml(sh);
    files.push([`xl/worksheets/sheet${i + 1}.xml`, xml]);
    if (links.length) {
      files.push([
        `xl/worksheets/_rels/sheet${i + 1}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          links.map((l, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l)}" TargetMode="External"/>`).join("") +
          `</Relationships>`,
      ]);
    }
  });
  return zipStored(files.map(([name, text]) => [name, new TextEncoder().encode(text)]));
}

// --- A stored (uncompressed) zip ---

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStored(entries: [string, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, 0, true);
    local.setUint16(12, 0x21, true); // 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, 0, true);
    cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cenSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
