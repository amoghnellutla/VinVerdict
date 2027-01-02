import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cleanLanes, searchedView } from "@/lib/searches/run-lanes";
import { SearchedSummary } from "./SearchedSummary";

const now = new Date("2027-01-02T01:00:00Z");
const lanes = cleanLanes({ rev: 1, run: "2027-01-01_1900", slot: "2027-01-02T00Z", nationwide: "off", pagesRecorded: false, lanes: [{ lane: "accord", state: "blocked", sent: 0, fit: 0 }, { lane: "nationwide", state: "switched-off" }] }, now)!;
const html = (at: Date) => renderToStaticMarkup(<SearchedSummary view={searchedView([{ ranAt: "2027-01-02T00:32:00Z", report: { pages: [{ search: "A", searchId: 1, where: "Web truecar", url: null, read: 3, fit: 0, added: 0 }], lanes } }], at)} />);

describe("what each search covered, on Auto search", () => {
  it("is one closed line, with the rest and the download inside", () => {
    const h = html(now);
    expect(h.match(/<details/g)).toHaveLength(1);
    expect(h).not.toContain("<details open");
    expect(h.split("</summary>")[0]).toContain("Last search finished Fri, Jan 1, 7:32 PM");
    expect(h).toContain("Download audit");
    expect(h).toContain('href="/settings#nationwide"');
  });
  it("a missing search is said on the closed line, in the warning color", () => {
    expect(html(new Date("2027-01-03T01:00:00Z")).split("</summary>")[0]).toMatch(/text-warn[^>]*>No search has finished since Fri, Jan 1, 7:32 PM/);
  });
});
