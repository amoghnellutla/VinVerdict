import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { evidenceStatus } from "@/lib/cars/evidence-status";
import { EvidenceList, FactCell } from "./EvidenceLines";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
const CIVIC = evidenceStatus({ warnings: ["Title not in seller's name", "Lien on the title", "Rushed sale"], titleStatus: "clean", titleFrom: "the listing says", accident: "unknown" });
const CAMRY = evidenceStatus({ warnings: ["Accident reported", "History shows 1 accident", "Listed by 2 sellers at once"], titleStatus: "unknown", accident: "reported", accidentFrom: "the listing says" });

describe("a saved car's evidence on its card (NIGHT-04)", () => {
  it("the Civic leads with what to verify, then the clean-title claim, with no fraud wording", () => {
    const t = text(renderToStaticMarkup(<EvidenceList e={CIVIC} />));
    expect(t.trim().startsWith("Verify who can sell this car and how the lien will be cleared.")).toBe(true);
    expect(t).toContain("Title brand: Seller claims clean title · Records unchecked");
    expect(t).toContain("Who can sell it: Title isn't in the seller's name");
    expect(t).toContain("Loan (lien): Loan on the title");
    expect(t).toContain("Rushed sale");
    expect(t).not.toMatch(/fraud|scam/i);
    // Nothing checked yet isn't listed on the card (the comparison shows it).
    expect(t).not.toContain("Inspection:");
  });

  it("the Camry's accident is one line, with both sources one click in", () => {
    const html = renderToStaticMarkup(<EvidenceList e={CAMRY} />);
    const t = text(html);
    expect(t.match(/Accident reported/g)).toHaveLength(2); // the line, and the ad's words among its sources
    expect(t).toContain("Accident history: Accident reported · Details unchecked");
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>2 sources<\/summary>/);
    expect(t).toContain("Listing history data: History shows 1 accident");
    expect(t).not.toMatch(/History shows 1 accident.*History shows 1 accident/);
  });
});

describe("one comparison cell per fact", () => {
  it("says the state in words (not color alone) and keeps sources expandable", () => {
    const title = CIVIC.facts.find((f) => f.key === "title")!;
    const t = text(renderToStaticMarkup(<FactCell f={title} />));
    expect(t).toContain("Claim");
    expect(t).toContain("Seller claims clean title · Records unchecked");
    expect(t).toContain("The ad: Clean title");
    const insp = CIVIC.facts.find((f) => f.key === "inspection")!;
    expect(text(renderToStaticMarkup(<FactCell f={insp} />))).toContain("Not checked");
  });
});
