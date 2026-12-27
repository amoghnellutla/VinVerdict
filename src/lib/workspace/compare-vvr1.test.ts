/**
 * VV-R1 (release blocker) and gates G01-G03: Compare finalists must never pick a winner by counting lines. The same
 * accident said three ways is one accident-history question with three pieces of evidence; seller authority and the
 * lien stay two separate concerns; a car with either can't be the overall winner; the price difference is said as a
 * fact. Offline: fictional ads, no lookups.
 */
import { describe, expect, it } from "vitest";
import { compareFinalists, issuesOf, pastedCar, savedCar, type CompareCar } from "./compare";
import { importFile, merge, parseCar, parseWorkspace, type SavedCar, type Workspace } from "./local";

const CIVIC_AD = `2017 Honda Civic LX
$9,500
86,000 miles
Private seller. Title is in my cousin's name, selling it for my cousin. Still has a lien with the bank. Must sell today.
VIN 2HGFC2F5XHH000001`;
const CAMRY_AD = `2021 Toyota Camry LE
$9,900
183,086 miles
Former fleet vehicle. Accident or damage reported. Runs great.
VIN 4T1C11AKXMU000002`;

/** A guest record saved before comparison snapshots existed: the ad text and its warning titles only. */
const VINS = ["", "1HGCV1F33LA000001", "1HGCV1F35LA000002"];
const oldCar = (o: Partial<SavedCar> & Pick<SavedCar, "id" | "title" | "text" | "warnings">): SavedCar => ({
  savedAt: "2026-12-10T08:00:00.000Z", vin: null, price: null, miles: null, level: "verify", verdict: "Verify before visiting",
  areas: [{ area: "car", status: "unchecked", line: "Not checked yet" }], unknown: 4, note: "", ...o,
});

const CIVIC_WARNINGS = ["Title not in seller's name", "Lien on the title", "Rushed sale"];
const CAMRY_WARNINGS = ["Accident or damage reported", "Accident reported", "Former fleet or commercial car", "History shows 1 accident"];

const civicOld = oldCar({ id: "vin-2hgfc2f5xhh000001", title: "2017 Honda Civic LX", text: CIVIC_AD, vin: "2HGFC2F5XHH000001", price: 9_500, miles: 86_000, warnings: CIVIC_WARNINGS });
const camryOld = oldCar({ id: "vin-4t1c11akxmu000002", title: "2021 Toyota Camry LE", text: CAMRY_AD, vin: "4T1C11AKXMU000002", price: 9_900, miles: 183_086, warnings: CAMRY_WARNINGS.slice(0, 5) });

/** The same pair, saved with a comparison snapshot (titles only, no issue codes: the format before codes). */
function withSnapshot(c: SavedCar, titles: string[]): SavedCar {
  const base = savedCar(c).snap;
  return { ...c, compare: { ...base, concerns: titles.map((title) => ({ title, severity: "verify" as const })) } };
}

const HEADLINE = "Neither car is ready to choose. The Civic is $400 cheaper on the advertised prices. Verify who can sell the Civic and how the lien will be cleared. Ask for the Camry's damage report and repair records.";

function expectBriefOutcome(cars: CompareCar[]) {
  const r = compareFinalists(cars);
  expect(r.lead).toBeNull();
  expect(r.headline).toBe(HEADLINE);
  // Never a winner by counting lines.
  expect(`${r.headline} ${r.noLead ?? ""}`).not.toMatch(/fewer open questions|leads on what's known/);
  const camry = cars.find((c) => /Camry/.test(c.title))!;
  const civic = cars.find((c) => /Civic/.test(c.title))!;
  const acc = issuesOf(camry).filter((i) => i.code === "accident-history");
  expect(acc).toHaveLength(1);
  expect(acc[0].text).toBe("Accident reported");
  expect(acc[0].evidence.length).toBeGreaterThanOrEqual(2);
  const codes = issuesOf(civic).map((i) => i.code);
  expect(codes).toContain("seller-authority");
  expect(codes).toContain("lien");
  expect(codes.filter((c) => c === "seller-authority" || c === "lien")).toHaveLength(2);
  return r;
}

describe("VV-R1 / G01: the brief's pair (Civic with title, lien and rush; Camry with one accident said several ways)", () => {
  it("old-format guest records: no overall winner, one accident question, seller authority and lien distinct, $400 said as a fact", () => {
    const r = expectBriefOutcome([savedCar(civicOld), savedCar(camryOld)]);
    expect(r.dimensions.cheapest?.id).toBe(civicOld.id);
    expect(r.dimensions.cheapest?.text).toBe("The Civic is $400 cheaper on the advertised prices.");
    expect(r.dimensions.ready.filter((x) => x.ready)).toHaveLength(0);
  });

  it("records saved with a snapshot of titles (no codes) give the same answer", () => {
    expectBriefOutcome([savedCar(withSnapshot(civicOld, CIVIC_WARNINGS)), savedCar(withSnapshot(camryOld, CAMRY_WARNINGS))]);
  });

  it("G01: repeating the accident summary three times changes nothing", () => {
    const thrice = withSnapshot(camryOld, [...CAMRY_WARNINGS, "Accident or damage reported", "Accident or damage reported", "accident or damage reported "]);
    const base = compareFinalists([savedCar(civicOld), savedCar(camryOld)]);
    const r = expectBriefOutcome([savedCar(civicOld), savedCar(thrice)]);
    expect(r.headline).toBe(base.headline);
    expect(r.dimensions).toEqual(base.dimensions);
  });

  it("the old counting rule is gone: three accident lines against three different Civic concerns isn't 3 v 4", () => {
    const r = compareFinalists([savedCar(civicOld), savedCar(camryOld)]);
    expect(r.headline).not.toMatch(/\b3 against 4\b|\b4 against 3\b/);
  });
});

describe("G02: order, wording and re-imports don't change the outcome", () => {
  it("reversed card order and reversed source order", () => {
    const a = compareFinalists([savedCar(civicOld), savedCar(camryOld)]);
    const rev = compareFinalists([savedCar({ ...camryOld, warnings: [...CAMRY_WARNINGS].reverse().slice(0, 5) }), savedCar({ ...civicOld, warnings: [...CIVIC_WARNINGS].reverse() })]);
    expect(rev.headline).toBe(a.headline);
    expect(rev.lead).toBeNull();
    expect(rev.order.map((c) => c.id)).toEqual(a.order.map((c) => c.id));
  });

  it("a synonym for the same claim groups with it", () => {
    const syn = withSnapshot(camryOld, ["Damage reported", "Former rental car", "History report: minor damage"]);
    const r = expectBriefOutcome([savedCar(civicOld), savedCar(syn)]);
    expect(issuesOf(savedCar(syn)).map((i) => i.code)).toEqual(expect.arrayContaining(["accident-history", "fleet"]));
    expect(r.lead).toBeNull();
  });

  it("export, import twice and reload: same cars, no duplicates, nothing lost, nothing rewritten", () => {
    const w: Workspace = { version: 1, cars: [civicOld, camryOld] };
    const file = JSON.stringify(w);
    const once = merge({ version: 1, cars: [] }, importFile(file)!);
    const twice = merge(once, importFile(file)!);
    expect(twice.cars).toHaveLength(2);
    const reloaded = parseWorkspace(JSON.parse(JSON.stringify(twice)));
    // Originals stay as saved (no destructive migration): the four accident titles are still there.
    expect(reloaded.cars.find((c) => c.id === camryOld.id)!.warnings).toEqual(camryOld.warnings);
    expect(reloaded.cars.find((c) => c.id === camryOld.id)!.compare).toBeUndefined();
    expectBriefOutcome(reloaded.cars.map(savedCar));
  });

  it("a stored concern carrying an unknown code is read by its words, not trusted blindly", () => {
    const back = parseCar({ ...withSnapshot(camryOld, CAMRY_WARNINGS), compare: { ...withSnapshot(camryOld, CAMRY_WARNINGS).compare, concerns: [{ title: "Accident reported", severity: "verify", code: "<script>" }] } })!;
    expect(back.compare!.concerns[0].code).toBeUndefined();
    expect(issuesOf(savedCar(back))[0].code).toBe("accident-history");
  });
});

describe("G03: separate accidents stay separate", () => {
  it("a second accident on a distinct date is kept, with one pending question and no invented count", () => {
    const two = withSnapshot(camryOld, ["Accident reported 2019-04-02", "History report: minor damage 2022-08-15", "Accident or damage reported"]);
    const acc = issuesOf(savedCar(two)).filter((i) => i.code === "accident-history");
    expect(acc).toHaveLength(1);
    expect(acc[0].text).toBe("2 accidents reported");
    expect(acc[0].evidence).toHaveLength(3);
  });

  it("a count of two isn't a third event", () => {
    const acc = issuesOf(savedCar(withSnapshot(camryOld, ["Accident reported", "History shows 2 accidents"]))).filter((i) => i.code === "accident-history");
    expect(acc[0].text).toBe("2 accidents reported");
  });
});

describe("VV-R1 tests the brief asked for", () => {
  const clean = (id: string, title: string, price: number, warnings: string[] = []) =>
    savedCar(withSnapshot(oldCar({ id, title, text: `${title}\n$${price.toLocaleString("en-US")}\n60,000 miles\nVIN ${VINS[id.length]}`, vin: VINS[id.length], price, miles: 60_000, warnings }), warnings));

  it("three finalists: the outcome names every car and still has no counted winner", () => {
    const r = compareFinalists([savedCar(civicOld), savedCar(camryOld), clean("c", "2019 Honda Accord LX", 12_000, ["Former fleet or commercial car", "Accident reported"])]);
    expect(r.lead).toBeNull();
    expect(r.headline).toMatch(/^No car is ready to choose\./);
    expect(r.headline).toContain("The Civic has the lowest advertised price");
  });

  it("a car with a subset of the other's open questions can lead, and says why in words, not counts", () => {
    const r = compareFinalists([clean("a", "2019 Honda Accord LX", 12_000, ["Accident reported", "Former fleet or commercial car"]), clean("bb", "2019 Toyota Camry LE", 12_500, ["Former fleet or commercial car"])]);
    expect(r.lead?.id).toBe("bb");
    expect(r.lead?.why).toMatch(/accident/i);
    expect(r.lead?.why).not.toMatch(/\d+ against \d+/);
  });

  it("the same Camry with the accident said once or four times leads or doesn't lead the same way", () => {
    const once = compareFinalists([clean("a", "2019 Honda Accord LX", 12_000, ["Former fleet or commercial car"]), clean("bb", "2019 Toyota Camry LE", 11_000, ["Accident reported"])]);
    const four = compareFinalists([clean("a", "2019 Honda Accord LX", 12_000, ["Former fleet or commercial car"]), clean("bb", "2019 Toyota Camry LE", 11_000, CAMRY_WARNINGS.filter((w) => /ccident/.test(w)))]);
    expect(four.lead?.id ?? null).toBe(once.lead?.id ?? null);
    expect(four.headline).toBe(once.headline);
  });

  it("no VIN: no leader, and the missing VIN never helps", () => {
    const a = clean("a", "2019 Honda Accord LX", 12_000);
    const r = compareFinalists([{ ...a, hasVin: false }, clean("bb", "2019 Toyota Camry LE", 12_500, ["Former fleet or commercial car"])]);
    expect(r.lead?.id ?? null).not.toBe("a");
  });

  it("a lower price with a new ownership conflict doesn't win", () => {
    const cheap = clean("a", "2019 Honda Accord LX", 10_000, ["Title not in seller's name"]);
    const dear = clean("bb", "2019 Toyota Camry LE", 12_500);
    const r = compareFinalists([cheap, dear]);
    expect(r.lead?.id ?? null).not.toBe("a");
    expect(r.dimensions.cheapest?.id).toBe("a");
    expect(r.headline).toContain("Verify who can sell the Accord");
  });

  it("payment pressure blocks a win", () => {
    const r = compareFinalists([clean("a", "2019 Honda Accord LX", 10_000, ["Gift card payment"]), clean("bb", "2019 Toyota Camry LE", 12_500, ["Gift card payment"])]);
    expect(r.lead).toBeNull();
  });

  it("an unsaved pasted pair with both accident wordings still gives one accident question per car", () => {
    const one = pastedCar("2018 Toyota Camry LE\n$11,900\n105,000 miles\nAccident or damage reported. 1 accident reported.", "p1");
    expect(issuesOf(one).filter((i) => i.code === "accident-history")).toHaveLength(1);
  });
});
