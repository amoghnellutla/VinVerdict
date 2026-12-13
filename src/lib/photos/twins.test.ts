import { describe, expect, it } from "vitest";
import calibration from "./fixtures/calibration.json";
import { toSigned, type PhotoPrint } from "./print";
import { findTwins, twinLines, type PrintRow } from "./twins";

const fx = calibration as { same: { a: PhotoPrint; b: PhotoPrint }[]; different: { a: PhotoPrint; b: PhotoPrint }[] };
const row = (i: number, listing: string, print: PhotoPrint, extra: Partial<PrintRow> = {}): PrintRow => ({
  i, listing, host: "raleigh.craigslist.org", photo: 0, p: toSigned(print.p), d: toSigned(print.d), c: toSigned(print.c), s: toSigned(print.s),
  price: 12_900, place: "Raleigh", car: "2016 Toyota Camry Hybrid", first_seen: "2026-11-02T10:00:00Z", last_seen: "2026-12-01T10:00:00Z", ...extra,
});

describe("findTwins", () => {
  it("finds a listing with the same photo (every hash agreeing), keeping its first-seen date", () => {
    const { a, b } = fx.same[0];
    const r = findTwins([{ i: 0, print: a }], [row(0, "https://raleigh.craigslist.org/view/d/x/1", b)]);
    expect(r.twins).toHaveLength(1);
    expect(r.twins[0].photos[0].how).toBe("same");
    expect(r.twins[0].firstSeen).toBe("2026-11-02T10:00:00Z");
  });

  it("ignores the closest different photos (a dealer's photo booth)", () => {
    const rows = fx.different.slice(0, 10).map((x, k) => row(k, `https://raleigh.craigslist.org/view/d/x/${k}`, x.b));
    expect(findTwins(fx.different.slice(0, 10).map((x, k) => ({ i: k, print: x.a })), rows).twins).toEqual([]);
  });

  it("calls a photo in 4+ other listings stock, and leaves it out of the twins", () => {
    const { a, b } = fx.same[1];
    const rows = [1, 2, 3, 4].map((k) => row(0, `https://raleigh.craigslist.org/view/d/x/${k}`, b));
    const r = findTwins([{ i: 0, print: a }], rows);
    expect(r.stock).toEqual([0]);
    expect(r.twins).toEqual([]);
  });
});

describe("twinLines", () => {
  const twin = (price: number, place: string) => findTwins([{ i: 0, print: fx.same[0].a }], [row(0, "https://raleigh.craigslist.org/view/d/x/1", fx.same[0].b, { price, place })]);
  it("says another price or place, without accusing", () => {
    const [l] = twinLines({ price: 14_500, place: "Durham", printed: 6 }, twin(12_900, "Raleigh"));
    expect(l.tone).toBe("warn");
    expect(l.text).toContain("One of its photos is the same as a 2016 Toyota Camry Hybrid on Craigslist in Raleigh at $12,900, first seen Nov 2, 2026.");
    expect(l.text).toContain("$1,600 less there, another place");
    expect(l.text).toContain("The same seller may post on more than one site");
    expect(l.href).toBe("https://raleigh.craigslist.org/view/d/x/1");
  });
  it("reads the same price and place as the car posted again, with its age", () => {
    const [l] = twinLines({ price: 12_900, place: "Raleigh", printed: 6 }, twin(12_900, "Raleigh"));
    expect(l.tone).toBe("info");
    expect(l.text).toContain("for sale since at least Nov 2, 2026");
  });
  it("calls every photo stock 'none of this car'", () => {
    expect(twinLines({ price: 1, place: null, printed: 2 }, { twins: [], stock: [0, 1] })[0]).toMatchObject({ tone: "bad" });
    expect(twinLines({ price: 1, place: null, printed: 5 }, { twins: [], stock: [0] })[0]).toMatchObject({ tone: "info" });
  });
});
