import { describe, expect, it } from "vitest";
import { cleanPageIn, imageKind } from "./page-in";

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50, 2)]);

describe("the page the collector read", () => {
  it("keeps the words as plain text, https report links and real images only", () => {
    const p = cleanPageIn({
      url: "https://www.priorityonecoastal.com/Inventory/Details/7bfdc538",
      text: "Clean CARFAX\u0000 two owners",
      links: ["https://www.carfax.com/VehicleHistory/p/Report.cfx?vin=X", "javascript:alert(1)", "http://carfax.com/x"],
      photos: [jpeg.toString("base64"), png.toString("base64"), Buffer.from("<svg onload=alert(1)>").toString("base64"), "not base64 !!"],
      error: null,
    })!;
    expect(p.text).toBe("Clean CARFAX  two owners");
    expect(p.links).toEqual(["https://www.carfax.com/VehicleHistory/p/Report.cfx?vin=X"]);
    expect(p.photos.map(imageKind)).toEqual(["jpeg", "png"]);
    expect(p.error).toBeNull();
  });
  it("caps the text and the photos, and keeps a read error", () => {
    const p = cleanPageIn({ url: "https://x.example/car", text: "a".repeat(30_000), photos: Array(12).fill(jpeg.toString("base64")), error: "bot wall" })!;
    expect(p.text.length).toBe(20_000);
    expect(p.photos.length).toBe(8);
    expect(p.error).toBe("bot wall");
  });
  it("keeps each photo's place in the gallery, and drops a dropped photo's place with it", () => {
    const b = (x: Buffer) => x.toString("base64");
    const read = (photos: string[], photo_at: unknown) => cleanPageIn({ url: "https://x.example/car", text: "x", photos, photo_at })!.photoAt;
    expect(read([b(jpeg), "not base64 !!", b(png)], [1, 6, 26])).toEqual([1, 26]);
    expect(read([b(jpeg), b(png)], [1])).toBeUndefined();
    expect(read([b(jpeg)], ["26"])).toBeUndefined();
    expect(read([b(jpeg)], undefined)).toBeUndefined();
  });
  it("refuses a page without an address", () => {
    expect(cleanPageIn({ text: "x" })).toBeNull();
    expect(cleanPageIn({ url: "javascript:alert(1)" })).toBeNull();
    expect(cleanPageIn(null)).toBeNull();
  });
});
