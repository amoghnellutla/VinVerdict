import { describe, expect, it } from "vitest";
import { csvField, safeCell, toCsv } from "./safe-cell";
import { writeXlsx } from "./xlsx";

// Synthetic hostile listing text (never a real buyer's).
const HOSTILE = ["=HYPERLINK(\"https://evil.example\",\"Click\")", "+cmd|' /C calc'!A0", "-2+3+cmd|' /C calc'!A0", "@SUM(1+1)*cmd|' /C calc'!A0", "\t=1+1", "\r=1+1"];

describe("spreadsheet formula injection: CSV and TSV fields", () => {
  it("anything that starts like a formula is kept as text with a leading apostrophe", () => {
    for (const h of HOSTILE) expect(safeCell(h)).toBe(`'${h}`);
  });

  it("ordinary text and real numbers are unchanged", () => {
    expect(safeCell("2017 Honda Civic LX")).toBe("2017 Honda Civic LX");
    expect(safeCell("Price: =$9,500")).toBe("Price: =$9,500");
    expect(safeCell(-500)).toBe("-500");
    expect(safeCell(9500)).toBe("9500");
    expect(safeCell(null)).toBe("");
    expect(safeCell(Number.NaN)).toBe("");
  });

  it("CSV fields are neutralised before quoting, so quoting can't hide a formula", () => {
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField("line\nbreak")).toBe('"line\nbreak"');
    const file = toCsv([["Car", "Note"], ["Civic", "=1+1"], ["Camry", "@x"]]);
    expect(file).toBe("Car,Note\r\nCivic,'=1+1\r\nCamry,'@x");
    for (const line of file.split("\r\n")) for (const f of line.split(",")) expect(/^[=+\-@\t\r]/.test(f.replace(/^"/, ""))).toBe(false);
  });
});

describe("spreadsheet formula injection: the .xlsx writer", () => {
  const xml = () => new TextDecoder().decode(writeXlsx([{ name: "Cars", widths: [30, 10], rows: [["Note", "Price"], ...HOSTILE.map((h) => [h, -500]), ["- one owner", { v: "=1+1", s: "wrap" as const }]] }]));

  it("never writes a formula: hostile text is an inline string, markup is escaped", () => {
    const t = xml();
    expect(t).not.toMatch(/<f[ >]/);
    expect(t).toContain("=HYPERLINK(&quot;https://evil.example&quot;,&quot;Click&quot;)");
    expect(t).toContain("<v>-500</v>");
  });

  it("text that starts like a formula carries Excel's quote prefix, so editing the cell can't run it", () => {
    const t = xml();
    expect(t).toMatch(/<xf quotePrefix="1" /);
    const styles = [...t.matchAll(/<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/g)][0];
    const xfs = [...styles[2].matchAll(/<xf [^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]);
    expect(xfs.length).toBe(Number(styles[1]));
    const cells = [...t.matchAll(/<c r="(A\d+)" s="(\d+)" t="inlineStr"><is><t xml:space="preserve">([^<]*)<\/t>/g)];
    for (const [, ref, s, text] of cells) {
      const prefixed = xfs[Number(s)].includes('quotePrefix="1"');
      expect(prefixed, `${ref} ${text}`).toBe(/^[=+\-@\t\r]/.test(text.replace(/&quot;/g, '"')));
    }
    expect(cells.length).toBe(HOSTILE.length + 2);
  });
});
