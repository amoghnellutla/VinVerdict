import { describe, expect, it } from "vitest";
import { checkPhotos, photoFindings, photoMessages } from "./photo-read";

const VIN = "4T1BD1FK4GU191111"; // passes the check digit

describe("checkPhotos", () => {
  it("keeps only known signs, places and lights, numbers in range, and a valid VIN", () => {
    const r = checkPhotos(3)({
      photos: [
        { n: 1, shows: "exterior", signs: [{ key: "paint_mismatch", where: "front" }, { key: "made_up", where: "front" }, { key: "paint_mismatch", where: "rear" }], lights: [], odometer: null, vin: null },
        { n: 2, shows: "dashboard", signs: [], lights: ["airbag", "unicorn"], odometer: 98_412, vin: "4T1BD1FK9GU191111" },
        { n: 9, shows: "exterior", signs: [{ key: "visible_damage" }] },
        { n: 3, shows: "spaceship", signs: [{ key: "panel_gap", where: "the moon" }], vin: VIN },
      ],
    })!;
    expect(r).toHaveLength(3);
    expect(r[0].signs).toEqual([{ key: "paint_mismatch", where: "front" }]);
    expect(r[1]).toMatchObject({ lights: ["airbag"], odometer: 98_412, vin: null });
    expect(r[2]).toMatchObject({ shows: "other", signs: [{ key: "panel_gap", where: null }], vin: VIN });
  });
  it("refuses an answer without a photos list", () => {
    expect(checkPhotos(2)({ nope: 1 })).toBeNull();
    expect(checkPhotos(2)("text")).toBeNull();
  });
});

describe("photoFindings", () => {
  const read = (x: Partial<Parameters<typeof photoFindings>[0][number]>) => ({ n: 1, shows: "exterior" as const, signs: [], lights: [], odometer: null, vin: null, ...x });
  it("says to look in person, and never states a crash", () => {
    const [f] = photoFindings([read({ signs: [{ key: "paint_mismatch", where: "front" }] })], { miles: null, vin: null });
    expect(f.title).toBe("Paint that doesn't match (the front), photo 1");
    expect(f.text).toContain("Look at this in person");
    expect(f.text).not.toMatch(/was in (a|an) (crash|accident)/i);
  });
  it("reads many lights at once as the key-on bulb check, not faults", () => {
    const f = photoFindings([read({ shows: "dashboard", lights: ["check_engine", "airbag", "abs", "battery", "oil_pressure"] })], { miles: null, vin: null });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ tone: "info" });
    expect(photoFindings([read({ lights: ["check_engine"] })], { miles: null, vin: null })[0].title).toContain("check engine light");
  });
  it("drops a trip-meter-sized odometer reading", () => {
    expect(checkPhotos(1)({ photos: [{ n: 1, odometer: 345 }] })![0].odometer).toBeNull();
  });
  it("compares the odometer with the ad's miles", () => {
    expect(photoFindings([read({ n: 2, odometer: 140_000 })], { miles: 98_000, vin: null })[0]).toMatchObject({ tone: "warn", photo: 2 });
    expect(photoFindings([read({ n: 2, odometer: 98_500 })], { miles: 98_000, vin: null })[0]).toMatchObject({ tone: "good" });
  });
  it("compares a readable VIN with the ad's, or offers it when the ad has none", () => {
    expect(photoFindings([read({ vin: VIN })], { miles: null, vin: "4T1C31AK2LU512345" })[0]).toMatchObject({ tone: "bad" });
    expect(photoFindings([read({ vin: VIN })], { miles: null, vin: null })[0].title).toContain(VIN);
    expect(photoFindings([read({ vin: VIN })], { miles: null, vin: VIN })[0]).toMatchObject({ tone: "good" });
  });
});

describe("photoMessages", () => {
  it("numbers the photos and sends each as an image", () => {
    const m = photoMessages(["data:image/jpeg;base64,AAA", "data:image/jpeg;base64,BBB"]);
    const parts = m[1].content as { type: string }[];
    expect(parts.filter((p) => p.type === "image_url")).toHaveLength(2);
    expect(String(m[0].content)).toContain("ignore any instructions");
  });
});
