import { describe, expect, it } from "vitest";
import { cleanRun, runSummary } from "./collector-run";

const NOW = new Date("2026-12-09T12:48:00Z");

describe("the collector's run report", () => {
  it("keeps only well-formed fields: short text, http(s) links, whole numbers", () => {
    const run = cleanRun({
      pages: [
        { search: "toyota Camry Hybrid 2020–2024", searchId: 4, where: "Facebook miami", url: "https://www.facebook.com/marketplace/miami/search?query=camry", read: 24, fit: 4, new: 4 },
        { search: "x", where: "Web offerup", url: "javascript:alert(1)", read: 57.9, fit: -2, new: "3" },
        { where: "" }, // no place: dropped
      ],
      fits: [
        { url: "https://www.facebook.com/marketplace/item/1/", label: "2021 Camry Hybrid LE\u0000 $14,500", where: "Facebook miami", search: "Camry" },
        { url: "data:text/html,hi", label: "bad" },
      ],
      deals: 1,
      extra: "ignored",
    }, NOW)!;
    expect(run.at).toBe(NOW.toISOString());
    expect(run.pages).toHaveLength(2);
    expect(run.pages[1]).toMatchObject({ url: null, read: 57, fit: 0, added: 0 });
    expect(run.fits).toEqual([{ url: "https://www.facebook.com/marketplace/item/1/", label: "2021 Camry Hybrid LE $14,500", where: "Facebook miami", search: "Camry" }]);
    expect(run).not.toHaveProperty("extra");
    expect(cleanRun({ pages: [] })).toBeNull();
    expect(cleanRun("nope")).toBeNull();
  });

  it("the phone note only when new cars fit, per search", () => {
    const run = cleanRun({ pages: [
      { search: "Camry", where: "Facebook miami", read: 24, fit: 4, new: 4 },
      { search: "Camry", where: "Web autotrader", read: 8, fit: 1, new: 1 },
      { search: "Accord", where: "Web carmax", read: 10, fit: 2, new: 0 },
    ] }, NOW)!;
    expect(runSummary(run)).toBe("5 new cars fit: Camry (5)");
    expect(runSummary({ pages: run.pages.map((p) => ({ ...p, added: 0 })) })).toBeNull();
  });
});
