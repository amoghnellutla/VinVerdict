import { describe, expect, it } from "vitest";
import { checkTitleRead, namesMatch, readTitlePaper, titleHits } from "./title-read";

// The front of a Texas-style title, as the phone's OCR reads it (made up, no real person).
const TEXAS_REBUILT = `TEXAS CERTIFICATE OF TITLE
VEHICLE IDENTIFICATION NUMBER YEAR MODEL MAKE OF VEHICLE BODY STYLE
4T1B11HK8JU145889 2018 TOYT 4D
TITLE/DOCUMENT NUMBER DATE TITLE ISSUED
12345678901234567 03/12/2021
OWNER
JOHN A SAMPLE
123 MAIN ST
AUSTIN TX 78701
REMARKS
REBUILT SALVAGE
1ST LIENHOLDER
TOYOTA MOTOR CREDIT CORP
PO BOX 9013
DATE OF LIEN 03/12/2021
FIRST LIEN RELEASED ____________ DATE ________`;

// A clean Florida-style front: labelled boxes that say NONE.
const FLORIDA_CLEAN = `FLORIDA CERTIFICATE OF TITLE
VIN 1HGCV3F12LA000123 YEAR 2020 MAKE HOND
BRAND: NONE
REGISTERED OWNER: MARIA L EXAMPLE
1ST LIENHOLDER: NONE`;

// The back of a title: prose about salvage and signature lines, which must never count.
const BACK = `ASSIGNMENT OF TITLE BY REGISTERED OWNER
The seller certifies that this vehicle is not a salvage vehicle unless it is marked as such on the face of this title.
If this vehicle has been declared a total loss, a salvage title must be obtained.
SIGNATURE OF SELLER/OWNER
PRINTED NAME OF BUYER
ODOMETER CERTIFICATION I certify the mileage is not the actual mileage if checked
FIRST LIEN RELEASED BY AUTHORIZED AGENT`;

describe("reading the title photo", () => {
  it("reads a rebuilt brand in the remarks box, the lender after the lienholder label and the owner", () => {
    const r = readTitlePaper(TEXAS_REBUILT);
    expect(r.brands).toEqual(["rebuilt"]);
    expect(r.brandLine).toBe("REBUILT SALVAGE");
    expect(r.lienHolder).toBe("TOYOTA MOTOR CREDIT CORP");
    expect(r.owner).toBe("JOHN A SAMPLE");
    expect(r.duplicate).toBe(false);
  });

  it("reads NONE boxes as none, never as a brand or lender", () => {
    const r = readTitlePaper(FLORIDA_CLEAN);
    expect(r).toMatchObject({ brands: [], brandsNone: true, lienHolder: null, lienNone: true, owner: "MARIA L EXAMPLE" });
    expect(titleHits(r)).toEqual([]);
  });

  it("ignores the back of a title: salvage in sentences, signature lines, the lien-release box", () => {
    const r = readTitlePaper(BACK);
    expect(r).toMatchObject({ brands: [], brandsNone: false, lienHolder: null, owner: null, duplicate: false });
  });

  it("reads a brand-only line, a California legal owner and a duplicate stamp", () => {
    const r = readTitlePaper(`CALIFORNIA CERTIFICATE OF TITLE\n*** FLOOD DAMAGE ***\nDUPLICATE\nREGISTERED OWNER(S)\nPAT Q TESTER\nLEGAL OWNER\nGOLDEN 1 CREDIT UNION\nSACRAMENTO CA`);
    expect(r.brands).toEqual(["flood"]);
    expect(r.duplicate).toBe(true);
    expect(r.owner).toBe("PAT Q TESTER");
    expect(r.lienHolder).toBe("GOLDEN 1 CREDIT UNION");
  });

  it("reads labelled odometer and lemon brands; a long sentence with brand words doesn't count", () => {
    expect(readTitlePaper("TITLE BRANDS: NOT ACTUAL MILEAGE").brands).toEqual(["odometer"]);
    expect(readTitlePaper("BRAND - MANUFACTURER BUYBACK").brands).toEqual(["lemon"]);
    expect(readTitlePaper("SALVAGE").brands).toEqual(["salvage"]);
    expect(readTitlePaper("this title may not be used if the vehicle is junk or salvage per state law").brands).toEqual([]);
    expect(readTitlePaper("FIRE STATION ROAD").brands).toEqual([]);
  });

  it("the odometer statement's checkboxes and a printed list of brand choices are never a brand", () => {
    expect(readTitlePaper("ODOMETER DISCLOSURE STATEMENT\nACTUAL MILEAGE\nNOT ACTUAL MILEAGE\nEXCEEDS MECHANICAL LIMITS").brands).toEqual([]);
    expect(readTitlePaper("CHECK ONE\nSALVAGE\nREBUILT\nFLOOD DAMAGE\nJUNK").brands).toEqual([]);
    // In the brand box it counts.
    expect(readTitlePaper("ODOMETER DISCLOSURE STATEMENT\nNOT ACTUAL MILEAGE\nBRAND: NOT ACTUAL MILEAGE").brands).toEqual(["odometer"]);
    // One or two brands on their own lines still count (REBUILT stamped with FLOOD).
    expect(readTitlePaper("REBUILT\n*** FLOOD DAMAGE ***").brands).toEqual(["rebuilt", "flood"]);
  });

  it("an empty lienholder box followed by an address or a date isn't a lender", () => {
    expect(readTitlePaper("1ST LIENHOLDER\nDATE OF LIEN\n").lienHolder).toBeNull();
    expect(readTitlePaper("LIENHOLDER\n123 ELM ST").lienHolder).toBeNull();
    expect(readTitlePaper("LIENHOLDER: ALLY FINANCIAL").lienHolder).toBe("ALLY FINANCIAL");
    // California: a legal owner that is the owner, or a person, isn't a lender; a lender is.
    expect(readTitlePaper("REGISTERED OWNER: PAT Q TESTER\nLEGAL OWNER: PAT Q TESTER").lienHolder).toBeNull();
    expect(readTitlePaper("LEGAL OWNER: PAT Q TESTER").lienHolder).toBeNull();
    expect(readTitlePaper("LEGAL OWNER: WELLS FARGO AUTO").lienHolder).toBe("WELLS FARGO AUTO");
    expect(readTitlePaper("LEGAL OWNER: WELLS FARGO BANK N A").lienHolder).toBe("WELLS FARGO BANK N A");
  });

  it("doesn't read a brand the line denies", () => {
    expect(readTitlePaper("SALVAGE").brands).toContain("salvage");
    expect(readTitlePaper("REBUILT").brands).toContain("rebuilt");
    for (const denied of ["NOT SALVAGE", "NOT REBUILT", "NON-REBUILT", "NON SALVAGE", "NOT FLOOD"]) {
      expect(readTitlePaper(denied).brands, denied).toEqual([]);
    }
  });
});

describe("the title's findings", () => {
  const r = readTitlePaper(TEXAS_REBUILT);

  it("a brand stops the deal, a lender is to check, and both quote what was read", () => {
    const hits = titleHits(r);
    expect(hits.map((h) => [h.id, h.action])).toEqual([["proof-title-paper-brand", "hide"], ["proof-title-paper-lien", "flag"]]);
    expect(hits[0].reason).toContain('"REBUILT SALVAGE"');
    expect(hits[0].reason).toContain("can misread");
    expect(hits[1].reason).toContain("TOYOTA MOTOR CREDIT CORP");
    expect(hits[0].reason).not.toContain("The ad said");
    expect(titleHits(r, "", true)[0].reason).toContain("The ad said the title is clean: the paper says otherwise.");
  });

  it("compares the seller's name with the owner's, allowing one misread letter", () => {
    expect(namesMatch("JOHN A SAMPLE", "John Sample")).toBe(true);
    expect(namesMatch("JOHN A SAMPLF", "john sample")).toBe(true);
    expect(namesMatch("JOHN A SAMPLE", "Mike Other")).toBe(false);
    expect(titleHits(r, "Mike Other").map((h) => h.id)).toContain("proof-title-paper-owner");
    expect(titleHits(r, "John Sample").map((h) => h.id)).toContain("proof-title-paper-owner-ok");
    expect(titleHits(r, "  ").map((h) => h.id)).not.toContain("proof-title-paper-owner");
  });

  it("a saved read is checked field by field", () => {
    expect(checkTitleRead({ brands: ["rebuilt", "nope"], brandLine: "x".repeat(200), owner: "A B", duplicate: "yes" }))
      .toEqual({ brands: ["rebuilt"], brandLine: null, brandsNone: false, lienHolder: null, lienNone: false, owner: "A B", duplicate: false });
    expect(checkTitleRead("junk")).toBeNull();
  });
});
