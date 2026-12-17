/**
 * The Dec 17 master brief's reliability cases (VV-054, VV-061…069), at the logic layer: odometer shorthand and
 * negation, kilometers, a corrected price, and dealer charges a seller later says were removed. Each case names its id.
 */
import { describe, expect, it } from "vitest";
import { applyTold, toldReplies, type Told } from "@/lib/assistant/apply";
import { factsFromSentence } from "@/lib/assistant/facts";
import { routeMessage } from "@/lib/assistant/route";
import type { Analysis } from "@/lib/analyze";
import { disputeLine, notSure } from "@/lib/format";
import { parseListing } from "@/lib/listing/parse";
import { checkReplies, milesReadings } from "@/lib/seller-replies";
import { milesDispute } from "@/lib/verdict/full-check";

const AD = "2017 Honda Accord EX-L\n$13,900\n98,000 miles\nPrivate seller in Princeton. Clean title, no accidents.";
const ACCORD = parseListing(AD);
const offline = (text: string) => ({ text, listing: parseListing(text), vinCheck: null, decoded: null, vehicle: null, recalls: null, ratings: null, complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-17", fuel: null, notices: [] }) as unknown as Analysis;
const said = (...lines: string[]): Told[] => lines.map((reply, i) => ({ id: `t${i}`, label: "Seller said", reply, facts: factsFromSentence(reply) }));
const hold = (...lines: string[]) => milesDispute(checkReplies(toldReplies(said(...lines)), ACCORD));
const milesHit = (...lines: string[]) => checkReplies(toldReplies(said(...lines)), ACCORD).find((h) => h.id === "msg-story-miles");

describe("odometer shorthand and negation (P0)", () => {
  it("VV-061: '198k, not 98k' holds the price, with one positive reading", () => {
    expect(hold("The odometer reads 198k, not 98k.")).toBeTruthy();
    expect(factsFromSentence("The odometer reads 198k, not 98k.").filter((f) => f.kind === "miles").map((f) => f.value)).toEqual([198_000]);
  });

  it("VV-062 / VV-063: the rejected reading is evidence, never a step in the seller's sequence", () => {
    for (const text of ["The odometer reads 198k miles, not 98k miles.", "The odometer reads 198,000 miles, not 98,000 miles."]) {
      const h = milesHit(text)!;
      expect(h.title).toBe("Their miles don't match the ad");
      expect(h.reason).toContain("disputes the ad's 98,000");
      expect(h.reason).not.toMatch(/then 98,000/);
      const a = applyTold(offline(AD), said(text));
      expect(disputeLine(a.listing, "miles")).toBe("the ad says 98,000 mi; the seller says 198,000 mi");
      expect(milesReadings(text).map((r) => `${r.value}:${r.role}`)).toEqual(["198000:current", "98000:rejected"]);
    }
  });

  it("VV-063: the chat acknowledgment's route doesn't invent a chronology", () => {
    const r = routeMessage("Seller said: The odometer reads 198,000 miles, not 98,000 miles.", null);
    expect(r.kind).toBe("said");
    if (r.kind === "said") expect(r.facts.filter((f) => f.kind === "miles").map((f) => f.value)).toEqual([198_000]);
  });

  it("VV-064: 'It's not 98k. The odometer says 198k.' is the same conflict", () => {
    expect(hold("It's not 98k. The odometer says 198k.")).toBeTruthy();
    expect(factsFromSentence("It's not 98k. The odometer says 198k.").find((f) => f.kind === "miles")?.value).toBe(198_000);
  });

  it("VV-065: 'I meant $12k, not $13k.' is a price, never miles", () => {
    const f = factsFromSentence("I meant $12k, not $13k.");
    expect(f.find((x) => x.kind === "price")?.value).toBe(12_000);
    expect(f.some((x) => x.kind === "miles")).toBe(false);
    expect(hold("I meant $12k, not $13k.")).toBeNull();
  });

  it("VV-066: the odometer's 98k is the car's; the replacement engine's 45k isn't", () => {
    expect(factsFromSentence("Odometer 98k. Replacement engine 45k.").filter((f) => f.kind === "miles").map((f) => f.value)).toEqual([98_000]);
    expect(hold("Odometer 98k. Replacement engine 45k.")).toBeNull();
  });

  it("VV-067: kilometers are kept as kilometers and converted before comparing", () => {
    const f = factsFromSentence("Odometer reads 198k km.").find((x) => x.kind === "miles");
    expect(f).toMatchObject({ value: 123_031, km: 198_000 });
    const h = milesHit("Odometer reads 198k km.")!;
    expect(h.reason).toContain("198,000 km (about 123,031 miles)");
    // 157,700 km is about 98,000 miles: the same reading in another unit, no conflict.
    expect(hold("The odometer reads 157,700 km.")).toBeNull();
  });

  it("a dollar amount or a bare number with no odometer around it is never a mileage", () => {
    expect(milesReadings("Price is 14k firm. I paid 12k for it.")).toEqual([]);
    expect(milesReadings("Odometer reads 98k. I want $13k.").map((r) => r.value)).toEqual([98_000]);
  });
});

const CIVIC = `2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
$249/mo for 72 months
$2,995 down payment
Was $18,995
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
Mandatory dealer-installed protection package $1,495 not included in advertised price.`;
const REMOVED = "Seller said: We removed the $1,495 protection package. It is no longer required.";

describe("dealer quote revisions (VV-054, VV-068, VV-069)", () => {
  const price = (a: Analysis) => notSure(a.listing, "price") ?? "";

  it("VV-069: a required package plus a required GPS is $22,979; the package optional alone is $20,789", () => {
    expect(notSure(parseListing(`${CIVIC}\nMandatory GPS tracking device $695 extra.`), "price")).toContain("$22,979");
    expect(notSure(parseListing(CIVIC.replace("Mandatory dealer", "Optional dealer")), "price")).toContain("$20,789");
  });

  it("VV-054: the seller removing the package keeps the ad's $22,284 and adds a seller-reported $20,789", () => {
    const p = price(applyTold(offline(CIVIC), said(REMOVED)));
    expect(p).toContain("$22,284");
    expect(p).toContain("The seller says the $1,495 protection package was removed: $20,789 before tax and registration");
    expect(p).toMatch(/in writing/);
  });

  it("VV-068: removing it twice subtracts once, and Undo restores the ad's figure", () => {
    const twice = price(applyTold(offline(CIVIC), said(REMOVED, "Seller said: Again, the $1,495 package is removed.")));
    expect(twice).toContain("$20,789");
    expect(twice).not.toContain("$19,294");
    expect(price(applyTold(offline(CIVIC), []))).not.toContain("removed");
  });

  it("with the GPS still required, the revised scenario is $21,484", () => {
    const p = price(applyTold(offline(`${CIVIC}\nMandatory GPS tracking device $695 extra.`), said(REMOVED)));
    expect(p).toContain("$22,979");
    expect(p).toContain("$21,484");
  });

  it("a removal that names no charge in the ad changes nothing", () => {
    expect(price(applyTold(offline(CIVIC), said("Seller said: We removed the $300 nitrogen package.")))).not.toContain("removed");
  });
});
