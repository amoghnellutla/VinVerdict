/**
 * Compare finalists (master brief §3C, VV-076): scopes kept apart, unknown costs never $0, a disputed mileage never a
 * number, and missing evidence never ranking a car first. Offline: no lookups.
 */
import { describe, expect, it } from "vitest";
import { applyTold, type Told } from "@/lib/assistant/apply";
import { factsFromSentence } from "@/lib/assistant/facts";
import type { Analysis } from "@/lib/analyze";
import { parseListing } from "@/lib/listing/parse";
import { compareFinalists, knownCosts, milesCell, missingInputs, otdQuoteIn, pastedCar, priceBasisOf, savedCar, snapshotFrom, type CompareCar } from "./compare";
import { parseCar, type SavedCar } from "./local";
import { parseSnapshot, type CompareSnapshot } from "./snapshot";

const CIVIC = `2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
Mandatory dealer-installed protection package $1,495 not included in advertised price.`;
const OTD_AD = "2019 Toyota Camry SE\n61,400 miles\nDealer. $19,250 out the door, tax and registration included.\nVIN 4T1B11HK8KU000001";
const PLAIN = "2018 Honda Accord EX\n$15,900\n72,000 miles\nPrivate seller. Clean title.";

const snap = (o: Partial<CompareSnapshot> = {}): CompareSnapshot => ({
  price: { scope: "before-tax", advertised: 15_000, subtotal: 15_000, what: "$15,000 advertised, before tax and registration", sellerTotal: null, gap: null },
  miles: { value: 60_000, disputed: null, unsure: null },
  concerns: [],
  running: { perYear: 1_400, label: "Hybrid" },
  historyRead: true,
  sellerAnswered: true,
  ...o,
});
const car = (id: string, o: Partial<CompareCar> = {}, s: Partial<CompareSnapshot> = {}): CompareCar => ({
  id, title: `Car ${id}`, from: "saved", level: "investigate", verdict: "Worth investigating", hasVin: true, snap: snap(s), ...o,
});

describe("price scope (VV-076)", () => {
  it("VV-076: an advertised balance is a before-tax subtotal with its parts, never the cash price", () => {
    const l = parseListing(CIVIC);
    const p = priceBasisOf(l, CIVIC);
    expect(p.scope).toBe("before-tax");
    expect(p.advertised).toBe(16_995);
    expect(p.subtotal).toBe(22_284);
    expect(p.what).toContain("$16,995 advertised balance");
    expect(p.what).toContain("$2,995 required down");
    expect(p.what).toMatch(/before tax and registration$/);
  });

  it("VV-076: an out-the-door quote is labelled as one and set apart from a before-tax subtotal", () => {
    expect(otdQuoteIn(OTD_AD)).toBe(19_250);
    const otd = pastedCar(OTD_AD, "otd");
    const civic = pastedCar(CIVIC, "civic");
    expect(otd.snap.price.scope).toBe("otd");
    const r = compareFinalists([otd, civic]);
    expect(r.scopeNote).toMatch(/cover different things/);
    expect(r.scopeNote).toContain("out-the-door quote");
    expect(r.scopeNote).toContain("before tax and registration");
    // Neither is "lowest": they aren't the same kind of figure.
    expect(r.lowest).toEqual({});
  });

  it("an OTD figure with tax on top isn't a complete quote", () => {
    expect(otdQuoteIn("$15,900 OTD plus tax")).toBeNull();
    expect(otdQuoteIn("Call for our out the door price")).toBeNull();
    expect(otdQuoteIn("OTD price: $18,450")).toBe(18_450);
  });

  it("the lowest figure is marked only among cars of the same scope", () => {
    const r = compareFinalists([car("a", {}, {}), car("b", {}, { price: { ...snap().price, subtotal: 14_000 } })]);
    expect(r.scopeNote).toBeNull();
    expect(r.lowest["before-tax"]).toBe("b");
  });

  it("a seller-reported total stays apart from the ad's", () => {
    const a = { text: CIVIC, listing: parseListing(CIVIC) } as unknown as Analysis;
    const told: Told[] = [{ id: "t", label: "Seller said", reply: "Seller said: We removed the $1,495 protection package.", facts: factsFromSentence("We removed the $1,495 protection package.") }];
    const after = applyTold(a, told).listing;
    const p = priceBasisOf(after, CIVIC);
    expect(p.subtotal).toBe(22_284);
    expect(p.sellerTotal).toBe(20_789);
  });
});

describe("unknown costs are not zero", () => {
  it("a missing running cost is listed as unknown and the total says it's partial", () => {
    const k = knownCosts(car("a", {}, { running: null }));
    expect(k.amount).toBe(15_000);
    expect(k.complete).toBe(false);
    expect(k.unknown).toContain("fuel and upkeep");
    expect(k.unknown).toContain("tax and registration");
    expect(k.text).toContain("Not known yet");
    expect(k.text).not.toMatch(/\$0\b/);
  });

  it("no price is no amount, never $0", () => {
    const k = knownCosts(car("a", {}, { price: { scope: "none", advertised: null, subtotal: null, what: "No usable price", sellerTotal: null, gap: "no price" }, running: null }));
    expect(k.amount).toBeNull();
    expect(k.unknown[0]).toBe("the price itself");
  });

  it("a pasted ad has no running cost (nothing looked up) and says so", () => {
    const p = pastedCar(PLAIN, "p");
    expect(p.snap.running).toBeNull();
    expect(missingInputs(p).join(" ")).toMatch(/Fuel and upkeep/);
  });

  it("a stored figure with no amount is read back as no price, not $0", () => {
    const s = parseSnapshot({ ...snap(), price: { scope: "before-tax", what: "x", subtotal: "abc" } })!;
    expect(s.price.scope).toBe("none");
    expect(s.price.subtotal).toBeNull();
  });
});

describe("disputed mileage", () => {
  it("shows as disputed, never as a number, and is never compared", () => {
    const l = { ...parseListing(PLAIN), miles: null, unsure: [{ field: "miles" as const, values: [72_000], said: [172_000] }] };
    const s = snapshotFrom({ listing: l, text: PLAIN, findings: [], running: null, historyRead: false, sellerAnswered: false });
    expect(s.miles.value).toBeNull();
    const c = car("d", {}, s);
    expect(milesCell(c).text).toBe("Mileage disputed");
    expect(milesCell(c).text).not.toMatch(/\d/);
    expect(milesCell(c).note).toContain("the seller says 172,000 mi");
    expect(missingInputs(c)[0]).toMatch(/^Agreed mileage/);
  });

  it("a tampered stored snapshot can't carry a number next to a dispute", () => {
    expect(parseSnapshot({ ...snap(), miles: { value: 72_000, disputed: "the ad says 72,000 mi; the seller says 172,000 mi" } })!.miles.value).toBeNull();
  });
});

describe("missing evidence never ranks first", () => {
  it("a car with nothing checked doesn't beat a checked car with a question", () => {
    const checked = car("checked", {}, { concerns: [{ title: "Ask about the timing chain", severity: "verify" }] });
    const blank = car("blank", { hasVin: false, level: "thin" }, {
      price: { scope: "none", advertised: null, subtotal: null, what: "No usable price", sellerTotal: null, gap: "The ad gives no asking price" },
      miles: { value: null, disputed: null, unsure: null }, concerns: [], running: null, historyRead: false, sellerAnswered: false,
    });
    const r = compareFinalists([blank, checked]);
    expect(r.order[0].id).toBe("checked");
    expect(r.lead?.id).toBe("checked");
  });

  it("no car leads when the first one is missing a core fact", () => {
    const a = car("a", { hasVin: false });
    const b = car("b", { hasVin: false }, { concerns: [{ title: "x", severity: "verify" }] });
    const r = compareFinalists([b, a]);
    expect(r.order[0].id).toBe("a");
    expect(r.lead).toBeNull();
    expect(r.noLead).toMatch(/Missing facts never count in a car's favor/);
  });

  it("a car with a serious warning is last, and if all have one nobody leads", () => {
    const stop = car("stop", { level: "stop" }, { concerns: [{ title: "Deposit before viewing", severity: "stop" }] });
    const r = compareFinalists([stop, car("ok")]);
    expect(r.order.map((c) => c.id)).toEqual(["ok", "stop"]);
    const all = compareFinalists([stop, { ...stop, id: "stop2" }]);
    expect(all.lead).toBeNull();
    expect(all.noLead).toMatch(/serious warning/);
  });

  it("even cars don't get a made-up winner", () => {
    const r = compareFinalists([car("a"), car("b")]);
    expect(r.lead).toBeNull();
  });

  it("never compares more than three", () => {
    expect(compareFinalists([car("a"), car("b"), car("c"), car("d")]).order).toHaveLength(3);
  });
});

describe("saved cars", () => {
  const saved = (o: Partial<SavedCar> = {}): SavedCar => ({
    id: "ad-1", savedAt: "2026-12-17T08:00:00.000Z", title: "2020 Honda Civic LX", text: CIVIC, vin: null, price: null, miles: 48_211,
    level: "verify", verdict: "Verify before visiting", areas: [{ area: "car", status: "unchecked", line: "Not checked yet" }], unknown: 4,
    warnings: ["A warning saved earlier"], note: "", ...o,
  });

  it("an older car without a snapshot is read again from its ad, keeping its saved warnings", () => {
    const c = savedCar(saved());
    expect(c.snap.price.subtotal).toBe(22_284);
    expect(c.snap.concerns.map((x) => x.title)).toContain("A warning saved earlier");
    expect(c.snap.historyRead).toBe(false);
  });

  it("the snapshot round-trips through My list's validation", () => {
    const s = snap({ concerns: [{ title: "Ask", severity: "verify" }] });
    const back = parseCar(JSON.parse(JSON.stringify(saved({ compare: s }))))!;
    expect(back.compare).toEqual(s);
    expect(savedCar(back).snap).toEqual(s);
  });
});
