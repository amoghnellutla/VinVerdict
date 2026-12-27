/**
 * The Dec 24 review's evidence cases (A–D) and R01–R05/R12, asserted on what the buyer reads after "Paste a
 * screenshot or report text": the attached card, the headline, the findings' titles and reasons. Every listing and
 * document here is SYNTHETIC test data: no fact in it belongs to a real car or seller. Each audit case has independent
 * variants (other wording, other cars) so the rules, not the audit's strings, are what's tested.
 */
import { describe, expect, it } from "vitest";
import type { Attached } from "@/components/analyzer/CheckYourself";
import { readProof } from "./parse";
import { attach, page } from "./page.test-helper";

const T = "2020 Toyota Camry XLE, 82,633 miles. $20,167. VIN 4T1F11AK9LU310542. Dealer in NJ.";
const T1 = `SYNTHETIC TEST ONLY
CARFAX Vehicle History Report
2020 Toyota Camry XLE
VIN: 4T1F11AK9LU310542
No accidents or damage reported to CARFAX
CARFAX 1-Owner vehicle
No total loss reported to CARFAX
No structural damage reported to CARFAX`;
const lines = (s: string) => s.split("\n");
const without = (s: string, n: number) => lines(s).slice(0, -n).join("\n");
const cards = (ps: Attached[]) => ps.flatMap((p) => p.read.findings.map((f) => `${f.status}:${f.label}`));

describe("A: a denial stays a denial, per fact (negation scope)", () => {
  const base = page(T, []);

  it("T1 (every line denies) doesn't become severe or structural damage; same as without its last line", () => {
    const full = page(T, attach([], T1));
    const short = page(T, attach([], without(T1, 1)));
    expect(base.headline).toBe("Worth investigating");
    expect(full.headline).toBe("Worth investigating");
    expect(full.answers.damage).toBe("none");
    expect(short.answers.damage).toBe("none");
    expect(full.all).not.toMatch(/severe|structural/i);
    expect(full.titles).toEqual(short.titles);
    // "Not reported" isn't "verified clean": the card says what the report says, nothing more.
    const c = cards(attach([], T1));
    expect(c).toContain("good:Carfax: no accidents or damage reported");
    expect(c.join(" ")).not.toMatch(/verified|guaranteed|clean history/i);
  });

  it("an affirmative last line keeps the concern and names the conflicting summary", () => {
    const p = page(T, attach([], T1.replace("No structural damage reported", "Structural damage reported")));
    expect(p.headline).toBe("Stop before proceeding");
    expect(p.answers.damage).toBe("severe");
    expect(p.all).toMatch(/Carfax contradicts itself: Carfax says both: "No accidents or damage reported to CARFAX" and that there was structural damage/);
  });

  it('"No accidents reported. Structural damage found at inspection." stays adverse (as sentences, and as two rows)', () => {
    for (const text of ["CARFAX Vehicle History Report\nNo accidents reported. Structural damage found at inspection.", "CARFAX Vehicle History Report\nNo accidents reported\nStructural damage found"]) {
      const p = page(T, attach([], text));
      expect(p.answers.damage, text).toBe("severe");
      expect(p.headline).toBe("Stop before proceeding");
    }
  });

  // Paired cases: the same fact denied and affirmed. Each denial changes nothing; each affirmation shows.
  const pairs: [string, string, string, RegExp][] = [
    ["airbag", "No airbag deployment reported to CARFAX", "Airbag deployment reported to CARFAX", /severe damage \(airbags deployed\)/],
    ["flood", "No flood damage reported", "Flood damage reported", /Carfax: flood damage reported/],
    ["total loss", "No total loss reported to CARFAX", "Total loss reported to CARFAX", /insurance total loss reported/],
    ["odometer rollback", "No indication of an odometer rollback", "Odometer rollback reported", /odometer problem/],
    ["theft", "No theft records reported", "Theft record reported", /theft reported/],
    ["salvage title", "No salvage title reported", "Salvage title reported", /branded title/],
  ];
  for (const [what, no, yes, shows] of pairs) {
    it(`${what}: denied changes nothing, affirmed shows`, () => {
      const head = "CARFAX Vehicle History Report\n2020 Toyota Camry XLE\nVIN: 4T1F11AK9LU310542\n";
      const denied = page(T, attach([], head + no));
      const affirmed = page(T, attach([], head + yes));
      expect(denied.headline, no).toBe("Worth investigating");
      expect(cards(attach([], head + no)).filter((c) => c.startsWith("bad:"))).toEqual([]);
      expect(affirmed.headline, yes).toBe("Stop before proceeding");
      expect(cards(attach([], head + yes)).join("\n")).toMatch(shows);
    });
  }

  it("lien: 'No loan or lien reported' isn't a lien; 'Loan or lien reported' is", () => {
    expect(readProof("CARFAX Report\nNo loan or lien reported").findings.some((f) => f.key === "lien")).toBe(false);
    expect(readProof("CARFAX Report\nLoan or lien reported").findings.some((f) => f.key === "lien")).toBe(true);
  });
});

describe("R04: line breaks, confirmations and disclaimers", () => {
  it('"No" wrapped onto its own line still denies', () => {
    const p = page(T, attach([], "CARFAX Vehicle History Report\nVIN: 4T1F11AK9LU310542\nNo\nstructural damage reported to CARFAX"));
    expect(p.answers.damage).not.toBe("severe");
    const q = page(T, attach([], "CARFAX Vehicle History Report\nVIN: 4T1F11AK9LU310542\nNo structural damage\nreported to CARFAX"));
    expect(q.answers.damage).not.toBe("severe");
  });

  it("a denial on one row doesn't reach a different fact on the next row", () => {
    const p = page(T, attach([], "CARFAX Vehicle History Report\nNo total loss reported to CARFAX\nAirbags deployed"));
    expect(p.answers.damage).toBe("severe");
  });

  it("a generic disclaimer is neither a finding nor a clearance", () => {
    const r = readProof("CARFAX Vehicle History Report\nNot all accidents or other damage incidents are reported to CARFAX\nStructural damage may not be reported to CARFAX");
    expect(r.report.damage).toBeUndefined();
    expect(r.findings.filter((f) => f.key === "damage")).toEqual([]);
  });

  it("a blurred 'No' (OCR) leaves it unknown, and says so", () => {
    const r = readProof("CARFAX Vehicle History Report\nNe structural damage reported to CARFAX");
    expect(r.report.damage).toBeUndefined();
    expect(r.findings.find((f) => f.key === "damage-unclear")?.status).toBe("warn");
  });

  it("other ways reports deny a fact stay denials; their affirmative twins still count", () => {
    const head = "CARFAX Vehicle History Report\n";
    const denials = [
      "Structural damage: No", "Frame damage - none reported", "Structural Damage Check ✓ No Issues Reported", "Airbags: Not deployed",
      "Airbags deployed: No", "No accident damage reported", "This vehicle has not been reported as a total loss", "N0 structural damage reported",
      "Nostructural damage reported to CARFAX", "No accidents, structural damage or airbag deployment reported",
    ];
    for (const d of denials) {
      const r = readProof(head + d);
      expect(r.findings.filter((f) => f.status === "bad").map((f) => f.label), d).toEqual([]);
    }
    const affirmed: [string, RegExp][] = [
      ["Structural damage: Yes", /severe/], ["Frame damage reported", /severe/], ["Airbags deployed", /severe/], ["Airbags deployed: Yes", /severe/],
      ["Accident damage reported", /moderate/], ["Reported as a total loss", /total loss/],
    ];
    for (const [a, shows] of affirmed) {
      const r = readProof(head + a);
      expect(r.findings.filter((f) => f.status === "bad").map((f) => f.label).join(" "), a).toMatch(shows);
    }
  });

  it("a heading with no events ('Accident / Damage') and '0 accidents' never read as damage", () => {
    expect(readProof("CARFAX Report\nAccident / Damage\nStructural Damage\nAirbag Deployment").report.damage).toBeUndefined();
    expect(readProof("AutoCheck Report\n0 accidents reported").report.damage).toBe("none");
    expect(readProof("AutoCheck Report\n2 accidents reported").report.damage).toBe("moderate");
  });

  it("a real dealer page's AutoCheck box ('0 accidents reported', corpus case 72) reads as no accidents, not moderate damage", async () => {
    const { readFileSync } = await import("node:fs");
    const r = readProof(readFileSync("src/lib/listing/corpus/cases/72-cargurus-dealer-recommended.txt", "utf8"));
    expect(r.report.damage).toBe("none");
    expect(r.findings.filter((f) => f.status === "bad")).toEqual([]);
  });
});

const FORD_AUCTION = `SYNTHETIC TEST ONLY
2012 Ford Focus
Copart
VIN: 1FAHP3F2****12345
Lot #12345678
Primary damage: Front end
Status: Sold`;
const FORD_CARFAX = `SYNTHETIC TEST ONLY
CARFAX Vehicle History Report
2012 Ford Focus
VIN: 1FAHP3F2****12345
No accidents or damage reported to CARFAX
CARFAX 1-Owner vehicle
No total loss reported to CARFAX`;
const D = "2014 Toyota Camry Hybrid XLE. $8,149. 183,046 miles. VIN 4T1BD1FK1EU110417. Used car dealer. Massachusetts.";
const D1 = `Copart
VIN: 4T1BD1FK1EU110417
Lot #75777496
Sale Document: CERT OF TITLE-RECONSTRCTD COLL (MA)
Primary damage: Rear
Odometer: 183,046 mi
Final bid: $1,650
Sale date: 11/19/2026`;

describe("B / R01: a different car's record never changes this car", () => {
  const base = page(T, []);

  it("the Ford auction record (conflicting masked VIN, year, make, model) is set aside, and says which car it names", () => {
    const proofs = attach([], FORD_AUCTION);
    const p = page(T, proofs);
    expect(p.headline).toBe(base.headline);
    expect(p.titles).toEqual(base.titles);
    expect(p.all).not.toMatch(/auction|salvage|front end/i);
    const m = p.proofSum.matches[proofs[0].id];
    expect(m.match).toBe("other");
    expect(m.why).toContain("This record names a 2012 Ford Focus. You're checking a 2020 Toyota Camry.");
  });

  it("the Ford's good news is set aside too: no 'no damage', no owner count", () => {
    const proofs = attach([], FORD_CARFAX);
    const p = page(T, proofs);
    expect(p.answers).toEqual(base.answers);
    expect(p.proofSum.counted).toEqual([]);
    expect(p.proofSum.matches[proofs[0].id].why).toContain("This report names a 2012 Ford Focus");
  });

  it("a different car named in words alone (no VIN) is set aside; an independent variant (2018 Honda Civic report)", () => {
    const proofs = attach([], "AutoCheck Vehicle History Report\n2018 Honda Civic LX\nSalvage title reported\n3 owners");
    const p = page(T, proofs);
    expect(p.answers.title).toBe("unknown");
    expect(p.proofSum.matches[proofs[0].id].why).toContain("names a 2018 Honda Civic. You're checking a 2020 Toyota Camry.");
  });

  it("passing control: a full VIN mismatch is excluded (D's record on T)", () => {
    const proofs = attach([], D1);
    const p = page(T, proofs);
    expect(p.proofSum.otherVin).toHaveLength(1);
    expect(p.titles).toEqual(base.titles);
    expect(p.proofSum.matches[proofs[0].id].why).toBe("This record is for VIN 4T1BD1FK1EU110417. You're checking 2020 Toyota Camry, VIN 4T1F11AK9LU310542.");
  });

  it("a compatible masked VIN stays apart (unconfirmed) until the buyer confirms it; its problem shows as a question", () => {
    const masked = "Copart\n2020 Toyota Camry XLE\nVIN: 4T1F11AK9LU******\nLot #55511122\nPrimary damage: Front end\nStatus: Sold";
    const proofs = attach([], masked);
    const p = page(T, proofs);
    expect(p.proofSum.matches[proofs[0].id].match).toBe("unconfirmed");
    expect(p.headline).toBe("Verify before visiting");
    expect(p.titles).toContain("A record you attached may be this car's: confirm the VIN");
    expect(p.titles.some((t) => /^Auction record/.test(t))).toBe(false);
    const confirmed = page(T, proofs.map((x) => ({ ...x, confirmed: true })));
    expect(confirmed.proofSum.matches[proofs[0].id].match).toBe("linked");
    expect(confirmed.titles).toContain("Auction record you attached: front end damage");
  });

  it("a masked VIN whose shown characters conflict is excluded, even with no car named", () => {
    const proofs = attach([], "CARFAX Vehicle History Report\nVIN: 5YJ3E1EA*JF******\nNo accidents or damage reported to CARFAX");
    const p = page(T, proofs);
    expect(p.proofSum.matches[proofs[0].id].match).toBe("other");
    expect(p.answers.damage).toBe("unknown");
  });

  it("a full VIN match whose text names another car needs review, not silent acceptance", () => {
    const proofs = attach([], "CARFAX Vehicle History Report\n2012 Ford Focus\nVIN: 4T1F11AK9LU310542\nNo accidents or damage reported to CARFAX");
    const p = page(T, proofs);
    expect(p.proofSum.matches[proofs[0].id].match).toBe("review");
    expect(p.answers.damage).toBe("unknown");
    expect(p.proofSum.matches[proofs[0].id].why).toMatch(/Its VIN matches this car's/);
  });

  it("a document naming two VINs is split: only this car's part counts", () => {
    const two = "AutoCheck Vehicle History Report\n2020 Toyota Camry XLE VIN: 4T1F11AK9LU310542\nNo accidents or damage reported\n2016 Toyota Camry Hybrid XLE VIN: 4T1BD1FK1GU177442\nSalvage title reported\n2 accidents reported";
    const proofs = attach([], two);
    const p = page(T, proofs);
    expect(p.proofSum.matches[proofs[0].id].match).toBe("match");
    expect(p.answers.damage).toBe("none");
    expect(p.answers.title).toBe("unknown");
    const s = page("2016 Toyota Camry Hybrid XLE, 107,886 miles. $14,998. VIN 4T1BD1FK1GU177442. Dealer.", proofs);
    expect(s.answers.title).toBe("branded");
    expect(s.answers.damage).toBe("moderate");
  });

  it("a free AI's reading of the Ford report is set aside like the report itself (its own text names the car)", async () => {
    const { aiProofRead } = await import("@/lib/ai/history-read");
    const ai = { source: "carfax" as const, vin: null, events: [], noAccidents: true, titleBrands: [], noTitleBrands: false, owners: 1, use: [], lastOdometer: null, openRecalls: null };
    const card = { id: "ai1", kind: "history" as const, label: "AI read of pasted text", thumb: null, movedFrom: null, read: aiProofRead(ai, FORD_CARFAX, true, "x") };
    const p = page(T, [card]);
    expect(p.proofSum.matches.ai1.match).toBe("other");
    expect(p.answers.damage).toBe("unknown");
  });

  it("absent VIN: counted as before (the buyer added it here), unless it names another car", () => {
    const p = page(T, attach([], "CARFAX Vehicle History Report\nAccident reported: minor damage"));
    expect(p.answers.damage).toBe("minor");
  });
});

const S = "2016 Toyota Camry Hybrid XLE, 107,886 miles. $14,998. VIN 4T1BD1FK1GU177442. Dealer in San Jose, CA.";
const S1 = `SYNTHETIC TEST ONLY
Copart
VIN: 4T1BD1FK1GU177442
Lot #12345678
Status: NOT SOLD - Reserve not met
Sale Document: Clean title
Primary damage: Normal wear
Odometer: 107,886 mi
High bid: $8,500`;

describe("C / R05: an auction record's outcome, amounts and condition are kept apart", () => {
  it("S1 (not sold, reserve not met, normal wear) is no sale, no severity, no stop and no clean-title verdict", () => {
    const p = page(S, attach([], S1));
    expect(p.headline).not.toBe("Stop before proceeding");
    expect(p.all).not.toMatch(/sold at a salvage auction|damaged badly|should have told you|seller (?:hid|knew)/i);
    const f = p.decision.findings.find((x) => x.id === "proof-auction-listed")!;
    expect(f.title).toBe("Auction listing found for this VIN");
    expect(f.reason).toContain("It says the car didn't sell (reserve not met).");
    expect(f.reason).toContain("high bid $8,500 (a bid, not a sale price)");
    expect(f.reason).toContain("It describes the condition as normal wear.");
    expect(f.reason).toContain("Current title status still needs verification");
    expect(f.reason).toContain("You attached a Copart record");
    expect(p.answers.title).toBe("unknown");
    expect(p.answers.damage).toBe("unknown");
  });

  const status = (s: string) => readProof(`Copart\nLot #12345678\nStatus: ${s}\nPrimary damage: Normal wear`).auction!;
  it("each outcome reads as itself: pending, withdrawn, reserve unmet, buy-now, sold, upcoming", () => {
    expect(status("On approval").status).toBe("pending");
    expect(status("Withdrawn").status).toBe("withdrawn");
    expect(status("Reserve not met").status).toBe("not-sold");
    expect(status("No sale").status).toBe("not-sold");
    expect(status("Sold").status).toBe("sold");
    expect(status("Upcoming").status).toBe("upcoming");
    const bn = readProof("Copart\nLot #12345678\nBuy it now price: $9,200\nPrimary damage: Normal wear").auction!;
    expect(bn.status).toBeNull();
    expect(bn.amounts).toEqual([{ type: "buy now offer", usd: 9200 }]);
  });

  it("conflicting outcomes without dates conflict; dated attempts are a sequence (the later one counts)", () => {
    expect(readProof("Copart\nLot #12345678\nStatus: Sold\nStatus: Not sold").auction!.status).toBe("conflicting");
    const seq = readProof("Copart\nLot #12345678\n10/01/2026 Not sold - reserve not met\n11/19/2026 Sold\nSale price: $9,100").auction!;
    expect(seq.status).toBe("sold");
    expect(seq.statusText).toContain("10/01/2026");
  });

  it("a later sale after an unsold attempt (two records) is one hit that keeps both, in its own words", () => {
    const first = "Copart\nVIN: 4T1BD1FK1GU177442\nLot #11111111\nSale date: 10/01/2026\nStatus: Not sold\nPrimary damage: Normal wear\nHigh bid: $8,100";
    const later = "Copart\nVIN: 4T1BD1FK1GU177442\nLot #22222222\nSale date: 11/19/2026\nStatus: Sold\nPrimary damage: Normal wear\nSale price: $9,100";
    const p = page(S, attach([], first, later));
    const f = p.decision.findings.filter((x) => x.id.startsWith("proof-auction"));
    expect(f).toHaveLength(1);
    expect(f[0].reason).toContain("You attached 1 more auction record");
  });

  it("repeated screenshots of one attempt are one event (text, OCR-ish text): no second hit, no extra damage", () => {
    const ocr = S1.replace("Lot #12345678", "Lot # 12345678").replace("High bid: $8,500", "High bid: $ 8,500");
    const one = page(S, attach([], S1));
    const two = page(S, attach([], S1, ocr));
    expect(two.titles).toEqual(one.titles);
  });

  it("an auction lot page that links to AutoCheck is still an auction record; a history report listing an auction stays a report", async () => {
    const { classifyProof } = await import("./parse");
    expect(classifyProof("IAA Insurance Auto Auctions\nStock #: 38811220\nPrimary Damage: Front End\nView AutoCheck vehicle history")).toBe("auction");
    expect(classifyProof("Copart\nLot #12345678\nHigh bid: $2,000\nGet a Carfax")).toBe("auction");
    expect(classifyProof("CARFAX Vehicle History Report\n03/02/2025 Listed for sale at auction, Copart, Lot #12345678")).toBe("carfax");
  });

  it("an invoice shows a sale, not who sells it today", () => {
    const inv = "Copart Invoice\nVIN: 4T1BD1FK1GU177442\nLot #33333333\nSale date: 11/19/2026\nStatus: Sold\nSale price: $9,100\nBuyer fee: $650\nPrimary damage: Normal wear";
    const p = page(S, attach([], inv));
    const f = p.decision.findings.find((x) => x.id === "proof-auction-listed")!;
    expect(f.reason).toContain("it doesn't show who sells the car today");
    expect(p.all).not.toMatch(/the dealer (?:bought|paid)|dealer's cost/i);
  });
});

describe("D: a real adverse lead leads, in plain words", () => {
  it("reconstructed-collision document and rear damage lead; asks for title, invoices, inspection; bid kept apart", () => {
    const p = page(D, attach([], D1));
    expect(p.headline).toBe("Stop before proceeding");
    const f = p.decision.findings[0];
    expect(f.id).toBe("proof-auction");
    expect(f.title).toBe("Auction record you attached: reconstructed-collision title document, rear damage");
    expect(f.reason).toContain("You attached a Copart record");
    expect(f.reason).toContain("it didn't check Copart itself");
    expect(f.reason).toMatch(/current title.*repair invoices.*independent inspection/);
    expect(f.reason).toContain("final bid $1,650 (a bid; the record doesn't show it sold)");
    expect(f.reason).toContain("A bid isn't what today's seller paid for the car.");
    expect(f.evidence).toBe("proof");
    // The record answers "any accident?": no "nothing says" note beside it. The first thing to ask for is the title.
    expect(p.decision.findings.map((x) => x.id)).not.toContain("accident-unknown");
    expect(p.requests[0].id).toBe("title");
    expect(p.draft).toContain("title");
  });

  it("an independent variant: an IAA record with a salvage certificate and side damage leads the same way", () => {
    const iaa = "Insurance Auto Auctions\nStock #: 38811220\nVIN: 4T1BD1FK1EU110417\nTitle/Sale Doc: SALVAGE CERTIFICATE (NJ)\nPrimary Damage: Left side\nSecondary Damage: Undercarriage\nHigh bid: $2,300\nStatus: Pending approval";
    const p = page(D, attach([], iaa));
    const f = p.decision.findings[0];
    expect(f.title).toBe("Auction record you attached: salvage title document, left side and undercarriage damage");
    expect(f.reason).toContain("The sale was waiting on the seller's approval: that isn't a sale.");
    expect(f.reason).toContain("high bid $2,300 (a bid, not a sale price)");
  });
});

describe("R02 / R03: the same report three ways is one event; order and removal behave", () => {
  const CF = "CARFAX Vehicle History Report\n2020 Toyota Camry XLE\nVIN: 4T1F11AK9LU310542\n11/24/2023 Accident reported: minor damage\nVehicle ran off road\n2 Previous owners";
  // The same report as OCR gives it (line breaks moved) and as a PDF's text (one long line).
  const OCR = "CARFAX Vehicle History Report 2020 Toyota\nCamry XLE VIN: 4T1F11AK9LU310542\n11/24/2023 Accident\nreported: minor damage Vehicle ran off road 2 Previous owners";
  const PDF = CF.replace(/\n/g, " ");

  it("three copies give the same answers and findings as one; removing one keeps the rest; removing all restores", () => {
    const one = page(T, attach([], CF));
    const all = attach([], CF, OCR, PDF);
    const three = page(T, all);
    expect(three.answers).toEqual(one.answers);
    expect(three.titles).toEqual(one.titles);
    expect(page(T, all.slice(1)).titles).toEqual(one.titles);
    expect(page(T, []).titles).toEqual(page(T, all.filter(() => false)).titles);
    expect(page(T, []).headline).toBe("Worth investigating");
  });

  it("one incident in other words stays one; two dated accidents stay two", () => {
    const r1 = readProof(CF);
    const r2 = readProof("AutoCheck Vehicle History Report\nVIN: 4T1F11AK9LU310542\nDamage reported: 11/24/2023\nminor damage");
    expect(r1.events).toEqual(["11/24/2023"]);
    expect(r2.events).toEqual(["11/24/2023"]);
    const two = readProof("CARFAX Vehicle History Report\n11/24/2023 Accident reported: minor damage\n03/02/2025 Accident reported: moderate damage");
    expect(two.events).toEqual(["11/24/2023", "03/02/2025"]);
    expect(two.findings.find((f) => f.key === "damage")!.label).toContain("2 dated events: 11/24/2023, 03/02/2025");
  });

  it("attaching in another order can't change the outcome", () => {
    const a = attach([], CF, "AutoCheck Vehicle History Report\nVIN: 4T1F11AK9LU310542\nNo accidents or damage reported\nSalvage title reported");
    const b = [...a].reverse();
    expect(page(T, b).answers).toEqual(page(T, a).answers);
    expect(page(T, b).all).toEqual(page(T, a).all);
    expect(page(T, a).proofSum.from).toEqual(page(T, b).proofSum.from);
  });
});

describe("R12: provenance: a seller's clean-title claim vs a report vs a contrary auction record", () => {
  const AD = "2014 Toyota Camry Hybrid XLE. $8,149. 183,046 miles. Clean title. VIN 4T1BD1FK1EU110417. Used car dealer.";
  it("the contrary auction document stands; nothing says the title was verified clean", () => {
    const report = "AutoCheck Vehicle History Report\nVIN: 4T1BD1FK1EU110417\nNo title brands reported";
    const p = page(AD, attach([], report, D1));
    expect(p.headline).toBe("Stop before proceeding");
    expect(p.titles[0]).toBe("Auction record you attached: reconstructed-collision title document, rear damage");
    expect(p.all).not.toMatch(/verified clean|title is clean/i);
    expect(p.decision.areas.find((x) => x.area === "car")!.status).toBe("stop");
  });
});
