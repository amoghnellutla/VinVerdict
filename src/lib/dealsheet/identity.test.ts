/**
 * NIGHT-01 (overnight brief, Dec 17): a different car must never read as a revised quote. The brief's journey on
 * /deal, through the real reader, check, snapshot, relationship and comparison: keep the used example (a 2021 RAV4),
 * edit it into a 2019 Fit, then load the new-car example; and the negative control, the same RAV4 from the same
 * seller with one real line changed, which must still compare. Synthetic papers only; test VINs are built here
 * with their check digit.
 */
import { describe, expect, it } from "vitest";
import { checkDealSheet } from "./check";
import { changeWords, compareOffers, diffPapers, forgetPapers, keepPaper, loadPapers, loadSamplePapers, parseSaved, snapshot, type PaperSnapshot } from "./diff";
import { EXAMPLES } from "./example";
import { isSamplePaper, paperIdentity, relate } from "./identity";
import { parseDealSheet } from "./parse";
import { vinCheckDigit } from "@/lib/vin";

/** A made-up VIN with a correct check digit (position 9). */
const vin = (body16: string) => {
  const v = `${body16.slice(0, 8)}0${body16.slice(8)}`;
  return `${v.slice(0, 8)}${vinCheckDigit(v)}${v.slice(9)}`;
};
const VIN_A = vin("2T3P1RFVXMC00001");
const VIN_B = vin("2T3P1RFVXMC00002");

let clock = Date.parse("2026-12-17T10:00:00Z");
const paper = (text: string, opts: { parent?: string | null; car?: string | null } = {}): PaperSnapshot => {
  const sheet = parseDealSheet(text);
  const c = checkDealSheet({ sheet, ad: null, state: "NJ", modelYear: null });
  const id = paperIdentity(text, opts.car);
  clock += 60_000;
  return snapshot(sheet, c, { car: opts.car ?? null, from: "a paper", at: new Date(clock), vehicle: id.vehicle, seller: id.seller, sample: isSamplePaper(text), parent: opts.parent ?? null });
};

const RAV4 = EXAMPLES.used.paper;
const FIT = RAV4.replace("2021 Toyota RAV4 XLE", "2019 Honda Fit")
  .replace("Vehicle Price $21,998.00", "Vehicle Price $19,998.00")
  .replace("Total Price $26,635.71", "Total Price $24,635.71")
  .replace("Balance Due $23,635.71", "Balance Due $21,635.71");
const NEW = EXAMPLES.new.paper;

describe("which car and seller a paper is for", () => {
  it("reads the year, make and model line, the dealer's name and a VIN that passes its check digit", () => {
    expect(paperIdentity(RAV4)).toEqual({ vehicle: { vin: null, year: 2021, make: "Toyota", model: "RAV4" }, seller: "example motors" });
    expect(paperIdentity(FIT).vehicle).toMatchObject({ year: 2019, make: "Honda", model: "Fit" });
    expect(paperIdentity(NEW).vehicle).toMatchObject({ year: 2026, make: "Toyota", model: "RAV4" });
    expect(paperIdentity(`Dealer: Shore Honda LLC\n2020 Honda Civic LX\nVIN ${VIN_A}\nVehicle Price $18,000.00`)).toEqual({ vehicle: { vin: VIN_A, year: 2020, make: "Honda", model: "Civic" }, seller: "shore honda" });
    // A VIN with a wrong check digit, or two VINs (the trade-in's too), is not taken as this car's.
    expect(paperIdentity(`VIN ${VIN_A.slice(0, 8)}${VIN_A[8] === "1" ? "2" : "1"}${VIN_A.slice(9)}`).vehicle.vin).toBeNull();
    expect(paperIdentity(`VIN ${VIN_A}\nTrade-in VIN ${VIN_B}`).vehicle.vin).toBeNull();
    // A paper with no car on it takes the listing's, when it's checked from a listing.
    expect(paperIdentity("Vehicle Price $18,000.00", "2020 Honda Civic").vehicle).toMatchObject({ year: 2020, make: "Honda", model: "Civic" });
    expect(isSamplePaper(RAV4) && isSamplePaper(FIT) && isSamplePaper(NEW)).toBe(true);
    expect(isSamplePaper("Vehicle Price $18,000.00")).toBe(false);
  });
});

describe("NIGHT-01: a different car is never a revised quote", () => {
  it("the RAV4 example edited into a 2019 Fit: a different vehicle, not a $2,000 price cut", () => {
    const kept = paper(RAV4);
    const fit = paper(FIT);
    const r = relate(kept, fit);
    expect(r.kind).toBe("different");
    expect(r.why).toContain("2021 Toyota RAV4");
    expect(r.why).toContain("2019 Honda Fit");
  });

  it("the new-car example after the kept used one: a different vehicle (no 'destination not agreed', no 'cash down removed')", () => {
    expect(relate(paper(RAV4), paper(NEW)).kind).toBe("different");
    expect(relate(paper(FIT), paper(NEW)).kind).toBe("different");
  });

  it("different VINs are different cars, even with the same year, model and seller", () => {
    const a = paper(`Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVIN ${VIN_A}\nVehicle Price $21,998.00\nTotal Price $21,998.00`);
    const b = paper(`Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVIN ${VIN_B}\nVehicle Price $20,998.00\nTotal Price $20,998.00`);
    expect(relate(a, b).kind).toBe("different");
    // Saying "it's an updated quote" can't join two VINs either.
    expect(relate(a, b, "revision").kind).toBe("different");
  });

  it("the example and the buyer's own paper are never compared, whatever they say", () => {
    const own = paper("Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVehicle Price $21,998.00\nTotal Price $21,998.00");
    expect(relate(paper(RAV4), own).kind).toBe("different");
    expect(relate(paper(RAV4), own, "revision").kind).toBe("different");
  });

  it("the same VIN from another dealer: two offers side by side, neutral", () => {
    const a = paper(`Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVIN ${VIN_A}\nVehicle Price $21,998.00\nDoc Fee $799.00\nTotal Price $22,797.00`);
    const b = paper(`Bay Auto Group - Quote\n2021 Toyota RAV4 XLE\nVIN ${VIN_A}\nVehicle Price $21,500.00\nDoc Fee $499.00\nWindow Tint $299.00\nTotal Price $22,298.00`);
    expect(relate(a, b).kind).toBe("offers");
    const o = compareOffers(a, b);
    expect(o.rows).toEqual(expect.arrayContaining([
      { label: "Vehicle Price", kind: "price", earlier: 21998, later: 21500 },
      { label: "Window Tint", kind: "addOn", earlier: null, later: 299 },
    ]));
    expect(o.total).toEqual({ earlier: 22797, later: 22298 });
  });

  it("no VIN, same year and model: asked, never linked automatically; the buyer's answer decides", () => {
    const a = paper("Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVehicle Price $21,998.00\nTotal Price $21,998.00");
    const b = paper("Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVehicle Price $21,498.00\nTotal Price $21,498.00");
    expect(relate(a, b).kind).toBe("ask");
    expect(relate(a, b, "revision").kind).toBe("revision");
    expect(relate(a, b, "offers").kind).toBe("offers");
    // A link the buyer made is kept with the paper, so it holds after a reload.
    const linked = paper("Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVehicle Price $21,498.00\nTotal Price $21,498.00", { parent: a.id });
    expect(relate(a, parseSaved(JSON.parse(JSON.stringify([linked])))[0]).kind).toBe("revision");
  });

  it("a paper kept before cars were noted (old storage) is asked about, not compared", () => {
    const legacy = parseSaved([{ id: "2026-11-14T10:00:00.000Z-22866", at: "2026-11-14T10:00:00.000Z", car: null, from: "what you pasted", lines: [{ label: "Vehicle Price", kind: "price", amount: 22000, declined: false }], total: 22865.5, payment: null }])[0];
    expect(legacy.vehicle).toBeUndefined();
    expect(relate(legacy, paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $21,000.00")).kind).toBe("ask");
  });
});

describe("NIGHT-01 negative control: the same RAV4, same seller, one real change still compares", () => {
  it("the example kept, then the same paper with the nitrogen line taken off: asked, then compared like for like", () => {
    const kept = paper(RAV4);
    const revised = paper(RAV4.replace("Nitrogen Tire Fill $199.00\n", "").replace("Total Price $26,635.71", "Total Price $26,436.71").replace("Balance Due $23,635.71", "Balance Due $23,436.71"));
    expect(relate(kept, revised).kind).toBe("ask");
    expect(relate(kept, revised, "revision").kind).toBe("revision");
    const d = diffPapers(kept, revised);
    expect(d.changes).toEqual([{ type: "removed", line: { label: "Nitrogen Tire Fill", kind: "addOn", amount: 199, declined: false }, proven: true }]);
    expect(d.worse).toEqual([]);
    expect(d.total).toEqual({ from: 26635.71, to: 26436.71 });
  });

  it("with the same VIN and the same seller on both, it compares without asking", () => {
    const withVin = RAV4.replace("2021 Toyota RAV4 XLE", `2021 Toyota RAV4 XLE\nVIN ${VIN_A}`);
    const kept = paper(withVin);
    const revised = paper(withVin.replace("Documentation Fee $799.00", "Documentation Fee $899.00").replace("Total Price $26,635.71", "Total Price $26,735.71"));
    expect(relate(kept, revised).kind).toBe("revision");
    expect(diffPapers(kept, revised).worse).toEqual([{ type: "changed", label: "Documentation Fee", kind: "docFee", from: 799, to: 899 }]);
  });
});

describe("a missing line is 'not itemized here' until the arithmetic proves it's gone", () => {
  it("a credit the later paper doesn't show is only flagged when that paper's lines add up to its total", () => {
    const before = paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $22,000.00\nDealer Discount $500.00\nTotal Price $21,500.00");
    const unproven = paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $22,000.00\nTotal Price $21,500.00");
    const d1 = diffPapers(before, unproven);
    expect(d1.changes).toContainEqual(expect.objectContaining({ type: "removed", proven: false }));
    expect(d1.worse).toEqual([]);
    const proven = paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $22,000.00\nTotal Price $22,000.00");
    expect(diffPapers(before, proven).worse).toEqual([expect.objectContaining({ type: "removed", proven: true })]);
  });

  it("a down payment that's not on the later paper is never a concession taken away", () => {
    const before = paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $22,000.00\nTotal Price $22,000.00\nCash Down $3,000.00\nBalance Due $19,000.00");
    const after = paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $22,000.00\nTotal Price $22,000.00");
    expect(diffPapers(before, after).worse).toEqual([]);
  });
});

describe("the comparison's words", () => {
  it("never says a line was agreed; a line not shown is 'not itemized here' until the sums prove it's gone", () => {
    const line = { label: "Cash Down", kind: "downPayment" as const, amount: 3000, declined: false };
    expect(changeWords({ type: "removed", line, proven: false }, false)).toBe("Not itemized here: Cash Down ($3,000.00 on the earlier paper). Ask whether it's still part of the deal.");
    expect(changeWords({ type: "added", line: { label: "Destination Charge", kind: "dealerFee", amount: 1395, declined: false } }, true)).not.toMatch(/agreed/);
    expect(changeWords({ type: "changed", label: "Theft Etch", kind: "addOn", from: 399, to: 599, was: "VIN Etch" }, true)).toBe('Theft Etch (was "VIN Etch"): $399.00 then, $599.00 now. Ask why it went up.');
  });
});

describe("kept on the device: the example is disposable and never touches the buyer's papers", () => {
  const fake = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
  };

  it("an example kept goes to this tab's list; six examples never push out the buyer's own paper; forgetting one list leaves the other", () => {
    const local = fake();
    const tab = fake();
    const stores = { local: () => local, tab: () => tab };
    const mine = paper("Shore Toyota - Buyer's Order\n2021 Toyota RAV4 XLE\nVehicle Price $21,998.00\nTotal Price $21,998.00");
    expect(keepPaper(mine, stores)).toBe(true);
    for (let i = 0; i < 7; i++) keepPaper(paper(RAV4), stores);
    expect(loadPapers(() => local).map((p) => p.id)).toEqual([mine.id]);
    expect(loadSamplePapers(() => tab)).toHaveLength(6);
    forgetPapers("sample", stores);
    expect(loadSamplePapers(() => tab)).toEqual([]);
    expect(loadPapers(() => local).map((p) => p.id)).toEqual([mine.id]);
  });

  it("an example kept before this change (in the buyer's list) is read as an example and isn't kept there again", () => {
    const local = fake();
    const tab = fake();
    const old = { id: "2026-12-16T10:00:00.000Z-26636", at: "2026-12-16T10:00:00.000Z", car: null, from: "the made-up used-car example", lines: [{ label: "Vehicle Price", kind: "price", amount: 21998, declined: false }], total: 26635.71, payment: 450.2 };
    local.setItem("vinverdict.dealPapers", JSON.stringify([old]));
    expect(parseSaved([old])[0].sample).toBe(true);
    expect(loadPapers(() => local)).toEqual([]);
    const mine = paper("Shore Toyota\n2021 Toyota RAV4 XLE\nVehicle Price $21,998.00\nTotal Price $21,998.00");
    keepPaper(mine, { local: () => local, tab: () => tab });
    expect(JSON.parse(local.getItem("vinverdict.dealPapers")!).map((p: PaperSnapshot) => p.id)).toEqual([mine.id]);
  });

  it("blocked storage keeps nothing and says so", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
    expect(keepPaper(paper(RAV4), { local: () => broken, tab: () => broken })).toBe(false);
    expect(loadPapers(() => broken)).toEqual([]);
  });
});
