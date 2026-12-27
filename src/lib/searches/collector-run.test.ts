import { describe, expect, it } from "vitest";
import { cleanRun, loggedOutPage, REPORTS_KEPT } from "./collector-run";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import { buildReport, fitReport } from "@/lib/buyer-report/report";

const NOW = new Date("2026-12-09T12:48:00Z");

describe("the collector's run report", () => {
  it("keeps only well-formed fields: short text, http(s) links, whole numbers", () => {
    const run = cleanRun({
      pages: [
        { search: "toyota Camry Hybrid 2020–2024", searchId: 4, where: "Facebook miami", url: "https://www.facebook.com/marketplace/miami/search?query=camry", read: 24, fit: 4, new: 4 },
        { search: "x", where: "Web offerup", url: "javascript:alert(1)", read: 57.9, fit: -2, new: "3", error: "Timeout 45000ms exceeded\u0007" },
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
    expect(run.pages[1]).toMatchObject({ url: null, read: 57, fit: 0, added: 0, error: "Timeout 45000ms exceeded" });
    expect(run.pages[0]).not.toHaveProperty("error");
    expect(run.fits).toEqual([{ url: "https://www.facebook.com/marketplace/item/1/", label: "2021 Camry Hybrid LE $14,500", where: "Facebook miami", search: "Camry" }]);
    expect(run).not.toHaveProperty("extra");
    expect(cleanRun({ pages: [] })).toBeNull();
    expect(cleanRun("nope")).toBeNull();
  });

  it("carries the newest buyer's reports (cleaned strictly) while the run report stays inside its stored limit", () => {
    const report = fitReport(buildReport(accordInput()));
    const page = { where: "Facebook miami", url: "https://www.facebook.com/marketplace/miami/search?query=camry", read: 1 };
    const run = cleanRun({ pages: [page], fits: [], deals: 0, reports: [report, { v: 2 }, "junk"] }, NOW)!;
    expect(run.reports).toHaveLength(1);
    expect(run.reports![0]).toMatchObject({ key: report.key, call: report.call, name: report.name });
    expect(cleanRun({ pages: [page], fits: [] }, NOW)).not.toHaveProperty("reports");
    // More than it keeps: only the first (newest) few.
    const many = cleanRun({ pages: [page], fits: [], reports: Array.from({ length: 12 }, () => report) }, NOW)!;
    expect(many.reports).toHaveLength(REPORTS_KEPT);
    expect(JSON.stringify(many).length).toBeLessThan(150_000);
  });
});

describe("Facebook logged out in the collector's browser (Dec 15)", () => {
  it("keeps the page's words whole and tells it apart from a page that read nothing", () => {
    // The collector's FB_LOGGED_OUT_PAGE (tools/auto_collect.py), which fits the report's 120 characters.
    const error = "Facebook logged out: only its first 24 listings";
    const run = cleanRun({ at: "2026-12-15T20:14:00Z", pages: [{ search: "Camry Hybrid", searchId: 1, where: "Facebook chicago", url: "https://www.facebook.com/marketplace/chicago/search?query=x", read: 24, fit: 4, new: 3, error }], fits: [] });
    const [page] = run!.pages;
    expect(page.error).toBe(error);
    expect(page.read).toBe(24);
    expect(loggedOutPage(page)).toBe(true);
    expect(loggedOutPage({ where: "Facebook chicago", error: undefined })).toBe(false);
    expect(loggedOutPage({ where: "Web truecar", error: "blocked by the site's bot check" })).toBe(false);
  });
});
