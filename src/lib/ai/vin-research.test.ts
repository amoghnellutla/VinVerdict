import { describe, expect, it } from "vitest";
import { carriesVin, findingsFrom, levelOf, researchHeadline, researchQuery, verdictOf, type Page } from "./vin-research";

// Synthetic search results in the shape a web search returns (title, address, text), not live data. The wording
// follows what the archive and dealer pages showed for the cases Amogh found, so the rules are tested on real phrasing.
const VIN = "1HGCV3F48MA020931";
const pages: Page[] = [
  {
    title: `2021 Honda Accord, Hybrid Ex | ${VIN}`,
    url: `https://bid.cars/en/lot/0-123/2021-Honda-Accord-${VIN}`,
    text: "2021 Honda Accord, Hybrid Ex. Primary damage: Rear end. Secondary damage: Minor dent/scratches. Seller: Progressive Insurance. Sale document: AL - Salvage Certificate. Odometer: 68,126 mi.",
  },
  { title: "Used 2021 Honda Accord Hybrid EX for sale", url: "https://dealer.example/inventory/130662172", text: `One owner car please call or text. VIN ${VIN}. $15,950. 80,382 miles.` },
  // A page about another car of the same model: never this car, whatever it says.
  { title: "2021 Honda Accord Hybrid EX | 1HGCV3F48MA020932", url: "https://bid.cars/en/lot/0-999/2021-Honda-Accord-1HGCV3F48MA020932", text: "Primary damage: Flood. Sale document: Salvage Certificate." },
];

describe("Research this VIN online", () => {
  it("searches the exact VIN", () => {
    expect(researchQuery(VIN)).toBe(`"${VIN}"`);
  });

  it("reports only what pages carrying this exact VIN say, in their own words", () => {
    const { sources, findings } = findingsFrom(VIN, pages);
    expect(sources.map((s) => s.vinTied)).toEqual([true, true, false]);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.source.vinTied)).toBe(true);
    expect(findings.some((f) => /Salvage Certificate/.test(f.text) && f.level === "stop")).toBe(true);
    expect(findings.some((f) => /Flood/.test(f.text))).toBe(false); // the neighbouring VIN's page
    expect(findings.some((f) => /One owner car/.test(f.text))).toBe(false); // a dealer's claim isn't a finding
    for (const f of findings) expect(pages[0].text + pages[0].title + pages[1].text + pages[1].title).toContain(f.text); // never a paraphrase
    expect(verdictOf(findings)).toBe("problem");
    expect(researchHeadline({ verdict: "problem", findings, sources })).toMatch(/^Online record for this VIN \(bid\.cars\): /);
  });

  it("never reads 'no salvage record' or 'clean title' as a finding against the car", () => {
    expect(levelOf("No salvage or total loss records were found for this VIN.")).toBe("info");
    expect(levelOf("Clean title, no accidents reported.")).toBe("info");
    expect(levelOf("Rebuilt title due to previous theft recovery.")).toBe("stop");
    expect(levelOf("Primary damage: Front end.")).toBe("check");
  });

  it("finding nothing is never called clean", () => {
    const { sources, findings } = findingsFrom(VIN, [pages[1]]);
    expect(findings).toEqual([]);
    expect(verdictOf(findings)).toBe("none");
    expect(researchHeadline({ verdict: "none", findings, sources })).toMatch(/1 page showing it checked\)\. That isn't proof it's clean/);
    expect(findingsFrom(VIN, []).findings).toEqual([]);
  });

  it("ties a page to the VIN by its address, title or text, ignoring case; never a neighbouring VIN", () => {
    expect(carriesVin(VIN, `https://x.example/lot/${VIN.toLowerCase()}`)).toBe(true);
    expect(carriesVin(VIN, "https://x.example/lot/123", `2021 Honda Accord | ${VIN}`)).toBe(true);
    expect(carriesVin(VIN, "https://x.example/lot/1HGCV3F48MA020932")).toBe(false);
  });
});
