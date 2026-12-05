import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { settleByVin } from "./analyze";
import { docxText, documentXmlText, zipEntry } from "./docx-text";
import { parseListing, unglue } from "./listing/parse";
import type { DecodedVin } from "./nhtsa/parse";
import { powertrainText } from "./nhtsa/parse";
import { htmlText, kindOf, pickFiles } from "./read-files";

/** A minimal zip (what a .docx is) with the given entries, deflated or stored. */
function zip(entries: Record<string, string>, deflate = true): Uint8Array {
  const enc = new TextEncoder();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(enc.encode(text));
    const data = deflate ? deflateRawSync(raw) : raw;
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const DOC = `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
<w:p><w:r><w:t>CARFAX Vehicle History Report</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Accident reported: </w:t></w:r><w:r><w:t>minor damage</w:t></w:r></w:p>
<w:p><w:r><w:t>Price</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>$19,990 &amp; fees</w:t></w:r></w:p>
</w:body></w:document>`;

describe("Word files (.docx), read on the device", () => {
  it("one line per paragraph, runs joined, tabs and entities kept", async () => {
    expect(documentXmlText(DOC)).toBe("CARFAX Vehicle History Report\nAccident reported: minor damage\nPrice\t$19,990 & fees");
    expect(await docxText(zip({ "[Content_Types].xml": "<x/>", "word/document.xml": DOC }))).toContain("Accident reported: minor damage");
    expect(await docxText(zip({ "word/document.xml": DOC }, false))).toContain("$19,990 & fees");
  });
  it("refuses what isn't a Word file", async () => {
    await expect(docxText(zip({ "other.xml": "<x/>" }))).rejects.toThrow("not a Word file");
    await expect(docxText(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    expect(await zipEntry(new Uint8Array(10), "word/document.xml")).toBeNull();
  });
});

describe("one list of file types for every box", () => {
  const f = (name: string, type: string, size = 10) => ({ name, type, size }) as File;
  it("PDF, Word, images and text; never SVG, .doc or zips", () => {
    expect(["carfax.pdf", "report.docx", "shot.JPG", "a.jpeg", "b.png", "c.txt", "page.html"].map((n) => kindOf(f(n, "")))).toEqual(["pdf", "docx", "image", "image", "image", "text", "html"]);
    expect(kindOf(f("x", "application/pdf"))).toBe("pdf");
    expect(kindOf(f("x.svg", "image/svg+xml"))).toBeNull();
    expect(kindOf(f("old.doc", "application/msword"))).toBeNull();
    expect(pickFiles([f("a.pdf", ""), f("b.zip", "application/zip"), f("empty.png", "image/png", 0)])).toMatchObject({ skipped: 2 });
  });
  it("a saved web page: text only, no scripts", () => {
    expect(htmlText("<html><script>alert(1)</script><p>Price&nbsp;$19,990</p><div>Miles 79,071</div></html>")).toBe("Price $19,990\nMiles 79,071");
  });
});

describe("dealer pages copied with their boxes run together", () => {
  it("a space after an amount glued to a word, never inside a model name", () => {
    expect(unglue("Price$19,990Doc Fee+$699Final PricePricing Disclaimer$20,689")).toBe("Price $19,990 Doc Fee+$699 Final PricePricing Disclaimer $20,689");
    expect(unglue("2024 Toyota 4Runner 2.5L 79,071mi")).toBe("2024 Toyota 4Runner 2.5L 79,071 mi");
    // Facebook's new price glued to the crossed-out old one stays as it is (the reader relies on it).
    expect(unglue("$15,200$16,000")).toBe("$15,200$16,000");
  });
  it("a VIN glued to the stock number after 'VIN', only when its check digit passes", () => {
    expect(parseListing("STOCKT210938AVIN4T1C31AK8RU067425 Used 2024 Toyota Camry").vin).toBe("4T1C31AK8RU067425");
    expect(parseListing("STOCKT210938AVIN4T1C31AK8RU067426 Used 2024 Toyota Camry").vin).toBeNull();
  });
  it("a make named first in the dealer's name, then the car: the car's model", () => {
    expect(parseListing("Toyota of Ashland Logo\nHOME\nUsed 2024 Toyota Camry Hybrid LE\n$19,990").model).toBe("Camry");
  });
});

describe("the VIN settles what the ad wasn't sure of", () => {
  const d = { year: 2024, make: "TOYOTA", model: "Camry" } as DecodedVin;
  const make = (m: string) => m.charAt(0) + m.slice(1).toLowerCase();
  it("the VIN's model when it's one of the ad's, with a note", () => {
    const notes: string[] = [];
    const l = settleByVin({ ...parseListing("2024 Toyota"), model: null, unsure: [{ field: "model", values: ["Camry", "Highlander", "Tacoma", "RAV4"] }] }, d, make, notes);
    expect(l.model).toBe("Camry");
    expect(l.unsure).toBeUndefined();
    expect(notes[0]).toMatch(/the VIN says Camry/);
  });
  it("a VIN for a car the ad doesn't name leaves the question (a mismatch must stay visible), and other fields alone", () => {
    const l = settleByVin({ ...parseListing("2024 Toyota"), model: null, unsure: [{ field: "model", values: ["Highlander", "RAV4"] }, { field: "price", values: [1, 2] }] }, d, make, []);
    expect(l.model).toBeNull();
    expect(l.unsure?.map((u) => u.field)).toEqual(["model", "price"]);
  });
});

describe("hybrid or not, from NHTSA's own fields", () => {
  it("a hybrid's primary fuel is Gasoline, but it's a hybrid", () => {
    expect(powertrainText({ fuel: "Gasoline", electrification: "Strong HEV (Hybrid Electric Vehicle)" })).toBe("Hybrid (gas + electric)");
    expect(powertrainText({ fuel: "Gasoline", electrification: "PHEV (Plug-in Hybrid Electric Vehicle)" })).toBe("Plug-in hybrid (gas + electric)");
    expect(powertrainText({ fuel: "Electric", electrification: "BEV (Battery Electric Vehicle)" })).toBe("Electric");
    expect(powertrainText({ fuel: "Gasoline", electrification: null })).toBe("Gasoline");
    expect(powertrainText(null)).toBeNull();
  });
});

describe("hybrid codes alone (no words after them)", () => {
  it("PHEV, BEV and FCEV are read from the code itself", () => {
    expect(powertrainText({ fuel: "Gasoline", electrification: "PHEV" })).toBe("Plug-in hybrid (gas + electric)");
    expect(powertrainText({ fuel: "Electric", electrification: "BEV" })).toBe("Electric");
    expect(powertrainText({ fuel: "Hydrogen", electrification: "FCEV" })).toBe("Fuel cell (hydrogen)");
  });
});
