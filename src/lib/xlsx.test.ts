import { describe, expect, it } from "vitest";
import { colName, crc32, writeXlsx } from "./xlsx";

describe("the .xlsx writer", () => {
  it("names columns and checksums like Excel and zip expect", () => {
    expect([0, 25, 26, 27, 701, 702].map(colName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
    expect(crc32(new TextEncoder().encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });
  it("writes a zip with the workbook parts, safe links only, escaped text", () => {
    const file = writeXlsx([
      { name: "A/B:C*?", widths: [10, 10], rows: [["a & <b>", { v: "x", link: "javascript:alert(1)" }, { v: "ok", link: "https://example.com/?a=1&b=2" }], [1234, null]], freeze: { row: 1, col: 1 }, filterRow: 1 },
      { name: "A/B:C*?", widths: [10], rows: [] },
    ]);
    const t = new TextDecoder().decode(file);
    expect(file[0]).toBe(0x50); // "PK"
    expect(t).toContain("[Content_Types].xml");
    expect(t).toContain('<sheet name="A B C" sheetId="1"');
    expect(t).toContain('<sheet name="A B C 2" sheetId="2"'); // the same name again is made unique
    expect(t).toContain("a &amp; &lt;b&gt;");
    expect(t).not.toContain("javascript:");
    expect(t).toContain('Target="https://example.com/?a=1&amp;b=2" TargetMode="External"');
    expect(t).toContain('state="frozen"');
    expect(t).toContain("<v>1234</v>");
  });
});
