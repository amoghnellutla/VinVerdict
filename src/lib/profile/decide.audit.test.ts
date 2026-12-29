/** The buyer policy's decision rows, each through the one decision service (lib/searches/eligibility `decide`). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readHistoryFacts } from "@/lib/evidence/history-facts";
import { carfaxText, REPORT_VIN } from "@/lib/evidence/fixtures/carfax-owner-rate";
import { readPaste } from "@/lib/evidence/paste";
import type { DecodedVin } from "@/lib/nhtsa/parse";
import { bestAcross, boardGroups } from "@/lib/searches/best";
import { deepTurns, promising } from "@/lib/searches/deep-plan";
import { cappedUnder, rulesUnder, withRules } from "@/lib/searches/deep-result";
import { decide, evidenceRev, readyForDeep } from "@/lib/searches/eligibility";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import { cardToCar } from "@/lib/deal/collect";
import type { SavedSearch } from "@/lib/searches/match";
import { phoneWorthy, reviewFound, VIN_MATCH_TEXT, type Reviewed } from "@/lib/searches/review";
import type { FoundListing } from "@/lib/searches/store";
import { specFor, type EpaFile } from "./catalog";
import { built, but, DOCUMENTED, gate, judged, moneyOf, NOW, report } from "./fixtures/raw-car";
import { NATIONWIDE_SEDAN, policyFor, policyRev, profileSearchInput } from "./policy";
import type { Stamp } from "./stamp";

const state = (d: ReturnType<typeof judged>, id: string) => gate(d, id).state;
const items = (...reviewed: Reviewed[]) => [{ search: { id: 1, name: "s" }, reviewed }];

describe("the car itself", () => {
  it("a 2010 sedan at 30 MPG passes each of those; a 2009 doesn't, whatever else is right", () => {
    const old = but({ year: 2010, vinYear: 2010, mpg: [30, 30] });
    expect(judged(old).outcome).toBe("best");
    expect(judged(but({ year: 2009, vinYear: 2009 }))).toMatchObject({ outcome: "excluded", code: "policy-fail", reason: expect.stringMatching(/2009.*2010 or newer/) });
  });
  it("a manual, a 29 MPG automatic and a 50 MPG hatchback are out", () => {
    expect(judged(but({ year: 2010, vinYear: 2010, gearbox: "manual" })).reason).toMatch(/manual gearbox/);
    expect(judged(but({ mpg: [29, 29] })).reason).toMatch(/29 MPG combined; you want 30/);
    expect(judged(but({ body: "hatchback", mpg: [50, 50] })).reason).toMatch(/Not a sedan/);
  });
  it("one version at 29 keeps the MPG open, with what settles it", () => {
    const d = judged(but({ mpg: [29, 32] }));
    expect(d).toMatchObject({ outcome: "checking", code: "policy-pending", action: "Confirm its engine" });
    expect(state(d, "mpg")).toBe("pending");
  });
  it("the ad's word manual against the VIN's automatic is a question; an owner's manual isn't a gearbox", () => {
    expect(judged(but({ adSays: ["manual"] }))).toMatchObject({ outcome: "review", code: "policy-conflict" });
    expect(judged(DOCUMENTED, { car: { adText: "Comes with the owner's manual and both keys. Automatic with manual shift mode" } }).outcome).toBe("best");
  });
  it("every reason a car is out is said, not only the first", () => {
    const d = judged(but({ year: 2009, vinYear: 2009, gearbox: "manual", mpg: [27, 27], reports: [report({ previousOwners: 4, accidents: 1 })] }));
    expect(d.gates!.filter((g) => g.state === "fail").map((g) => g.id)).toEqual(["year", "transmission", "mpg", "owners", "accidents"]);
    for (const g of d.gates!.filter((x) => x.state === "fail")) expect(d.reason).toContain(g.text);
  });
});

describe("its history", () => {
  it("one cosmetic damage event is out, under any clean title and any newer report that says nothing", () => {
    const hurt = { facts: { ...readHistoryFacts("AutoCheck. Clean title. Minor damage reported")!, provider: "AutoCheck" as const, asOf: "2026-12-20" }, at: "2026-12-20T00:00:00Z", label: "AutoCheck" };
    expect(hurt.facts.damageReported ?? hurt.facts.accidents !== undefined).toBeTruthy();
    const { r, ctx } = built(DOCUMENTED);
    const d = decide(r, { ...ctx, reports: [...ctx.reports!, hurt] });
    expect(d).toMatchObject({ outcome: "excluded", code: "policy-fail" });
    expect(state(d, "accidents")).toBe("fail");
    expect(state(d, "title")).toBe("pass");
  });
  it("a newer blank read never clears an older bad one", () => {
    for (const reports of [[report({ days: 200, accidents: 1 }), { days: 1 }], [report({}), report({ days: 700, accidents: 2 })]]) {
      expect(judged(but({ reports })).outcome).toBe("excluded");
      expect(judged(but({ reports: [...reports].reverse() })).outcome).toBe("excluded");
    }
  });
  it("the ad's small damage is a question, plain wear isn't, and no damage isn't damage", () => {
    expect(judged(but({ adSays: ["damage"] }))).toMatchObject({ outcome: "review" });
    for (const adText of ["Normal wear on the driver's seat, small stone chips", "No accidents, no damage. Never any body damage"]) expect(state(judged(DOCUMENTED, { car: { adText } }), "accidents"), adText).toBe("pass");
  });
  it("four previous owners is out, four owners in all may be three before today's", () => {
    expect(judged(but({ reports: [report({ previousOwners: 4 })] })).reason).toMatch(/4 previous owners/);
    const four = judged(but({ reports: [report({ previousOwners: undefined, totalOwners: 4 })] }));
    expect(four).toMatchObject({ outcome: "checking", code: "policy-pending" });
    expect(four.reason).toMatch(/3 or 4 previous/);
    expect(judged(but({ reports: [report({ previousOwners: 3 })] })).outcome).toBe("best");
    expect(judged(but({ reports: [report({ previousOwners: undefined, totalOwners: 5 })] })).outcome).toBe("excluded");
  });
  it.each(["rental", "fleet", "rideshare", "government", "taxi"] as const)("used as %s: out", (use) => {
    const d = judged(but({ reports: [report({ use })] }));
    expect(d).toMatchObject({ outcome: "excluded" });
    expect(state(d, "use")).toBe("fail");
  });
  it("commercial use isn't said to be fleet, and isn't passed; a dealer selling the car says nothing", () => {
    expect(state(judged(but({ reports: [report({ use: "commercial" })] })), "use")).toBe("pending");
    expect(judged(DOCUMENTED, { car: { adText: "Sold by Example Motors, a licensed dealer with a fleet of loaner cars" } }).outcome).toBe("best");
  });
  it("a completed auction sale is out; only listed at one is a question, and so is a web record", () => {
    expect(state(judged(but({ reports: [report({ auction: "sold" })] })), "auction")).toBe("fail");
    expect(state(judged(but({ reports: [report({ auction: "listed" })] })), "auction")).toBe("pending");
    const research = { verdict: "clean", headline: "", at: NOW.toISOString(), records: [{ site: "bidfax.info", auction: true, date: "2021", doc: null }] } as unknown as Reviewed["research"];
    expect(judged(DOCUMENTED, { row: { research } }).outcome).toBe("checking");
  });
  it("a summary without its rows can't show there was no auction or loan", () => {
    const d = judged(but({ reports: [report({ whole: false, loan: undefined })] }));
    expect([state(d, "auction"), state(d, "title")]).toEqual(["pending", "pending"]);
  });
  it("declined service is out; a few receipts, or none, is a request for them", () => {
    expect(state(judged(but({ reports: [report({ service: "declined" })] })), "service")).toBe("fail");
    for (const service of ["some", undefined] as const) {
      const d = judged(but({ reports: [report({ service })] }));
      expect(d.outcome).toBe("checking");
      expect(gate(d, "service").next).toMatch(/receipts/);
    }
  });
  it("without the maker's schedule, records are never called complete", () => expect(state(judged(DOCUMENTED, { buyer: { schedule: undefined } }), "service")).toBe("pending"));
  it("a title 89 days old still counts under this policy, 90 doesn't, and damage needs 30", () => {
    const [fresh, older] = [report({ days: 2 }), report({ days: 89, accidents: undefined, damageFree: undefined })];
    const only = { ...fresh, title: undefined, loan: undefined };
    expect(state(judged(but({ reports: [only, older] })), "title")).toBe("pass");
    expect(state(judged(but({ reports: [only, { ...older, days: 90 }] })), "title")).toBe("pending");
    expect(state(judged(but({ reports: [report({ days: 30 })] })), "accidents")).toBe("pending");
  });
  it("a washed title: an older brand elsewhere needs a person, however clean today's report is", () => {
    const flags = [{ level: "good" as const, text: VIN_MATCH_TEXT }, { level: "check" as const, text: "Title washing risk: example.com shows a TX salvage certificate for this VIN, and it's now for sale in FL" }];
    expect(judged(DOCUMENTED, { row: { flags } })).toMatchObject({ outcome: "review", code: "policy-conflict" });
  });
  it("two sites printing one provider's report are one record", () => {
    const { r, ctx } = built(DOCUMENTED);
    const one = decide(r, ctx);
    const two = decide(r, { ...ctx, reports: [...ctx.reports!, { ...ctx.reports![0], label: "the same Carfax on another site" }] });
    expect(two.gates).toEqual(one.gates);
  });
});

describe("miles, money and the battery", () => {
  it("high miles with full records is no reason to leave it out", () => {
    const d = judged(but({ miles: 230_000, reports: [report({ service: "some" })] }), { buyer: { schedule: { source: "https://example.com/s", items: [{ id: "oil", label: "Oil change", miles: 225_000, months: null }] } } });
    expect(d.outcome).toBe("best");
    expect(d.gates!.some((g) => g.state === "fail")).toBe(false);
  });
  it("0 miles, no miles and two different readings are never a pick", () => {
    for (const miles of [0, null]) expect(judged(but({ miles })).code).toBe("no-miles");
    const { r, ctx } = built(DOCUMENTED);
    const d = decide(r, { ...ctx, reports: ctx.reports!.map((x) => ({ ...x, facts: { ...x.facts, lastReading: { miles: 183_000, date: "2026-06-01" } } })) });
    expect(d.outcome).toBe("review");
    expect(gate(d, "mechanical").text).toMatch(/183,000 miles/);
  });
  it("an expired battery warranty with an excellent test passes; the test alone decides, never the age", () => {
    expect(judged(DOCUMENTED, { car: { adText: "Hybrid battery warranty has expired" } }).outcome).toBe("best");
    const none = judged(but({ reports: [report({ battery: undefined })] }), { car: { adText: "No warning lights. Hybrid battery health 92%" } });
    expect(state(none, "battery")).toBe("pending");
    expect(state(judged(but({ hybrid: false, reports: [report({ battery: undefined })] })), "battery")).toBe("na");
  });
  it("an excellent battery test needs its load, its fault scan and who did it, each stated", () => {
    const { r, ctx } = built(DOCUMENTED);
    for (const part of ["underLoad", "faultsClear", "qualified"] as const) {
      const reports = ctx.reports!.map((x) => ({ ...x, facts: { ...x.facts, detail: { ...x.facts.detail!, battery: { ...x.facts.detail!.battery!, [part]: false } } } }));
      expect(state(decide(r, { ...ctx, reports }), "battery"), part).toBe("pending");
    }
  });
  it("no top price and no old limit: a dear car that saves at home is judged on that alone", () => {
    const { r, ctx } = built(DOCUMENTED, { row: { price: 24_500, cost: 24_500, budget: 14_500, maxPerYear: 1_000, tier: "overpay" }, car: { miss: "price" } });
    expect(decide(r, { ...ctx, deep: deepOk(r, ctx.deep!.at) }).outcome).toBe("best");
  });
  it("without the money worked out the value stays open, and no saving puts it out", () => {
    expect(state(judged(but({ value: null })), "value")).toBe("pending");
    expect(judged(but({ value: "costs-more" })).reason).toMatch(/No saving/);
    const { r, ctx } = built(but({ value: null }));
    expect(decide(r, { ...ctx, money: moneyOf("saves") }).outcome).toBe("best");
  });
  it("$14,876 with $85 and $37 of required charges is $14,998, said as one offer and no limit", () => {
    const { r, ctx } = built(DOCUMENTED, { row: { price: 14_876, cost: 14_998 }, car: { feesIncluded: null, fee: { amount: 85, source: "ad" } as never, priceTerms: { charges: [{ label: "Electronic filing fee", amount: 37 }] } as never } });
    const d = decide(r, { ...ctx, deep: undefined });
    expect(d.price.charges).toBe(37);
    expect(r.price + d.price.charges + r.car.fee!.amount!).toBe(14_998);
    expect(state(d, "offer")).toBe("pass");
    expect(d.code).toBe("deep-needed");
  });
});

describe("the documented car", () => {
  it("is a pick, with every gate passed on named evidence", () => {
    const d = judged(DOCUMENTED);
    expect(d).toMatchObject({ outcome: "best", policyRev: "nationwide-sedan@1", concerns: [] });
    expect(d.gates).toHaveLength(16);
    expect(new Set(d.gates!.map((g) => g.id)).size).toBe(16);
    for (const g of d.gates!) expect([g.state, g.next, g.evidence.length > 0], g.id).toEqual(["pass", null, true]);
    const { r, ctx } = built(DOCUMENTED);
    expect(bestAcross(items(r), 5, () => ctx.deep, { now: NOW, reports: () => ctx.reports })).toHaveLength(1);
  });
  it("lacking only its deep check, it's next in line for one", () => {
    const d = judged(but({ deepCheck: false }));
    expect(d.code).toBe("deep-needed");
    expect(readyForDeep(d)).toBe(true);
  });
  it("no qualifying car: the list stays empty, nothing is lowered to fill it", () => {
    const rows = [but({ mpg: [29, 29] }), but({ reports: [{ days: 1 }] }), but({ year: 2009, vinYear: 2009 })].map((c) => built(c).r);
    expect(bestAcross(items(...rows), 5, (r) => deepOk(r, NOW), { now: NOW })).toEqual([]);
  });
  it("every open or disputed gate names what would settle it", () => {
    for (const c of [but({ reports: [], mpg: null, body: "unknown", gearbox: "unknown", hybrid: "unknown", miles: null, feesKnown: false, value: null, deepCheck: false }), but({ adSays: ["manual", "damage"] })])
      for (const g of judged(c).gates!) expect(!!g.next, `${g.id}: ${g.text}`).toBe(g.state === "pending" || g.state === "conflict");
  });
  it("the listing's own good words, an undated report and a feed's zero pass nothing", () => {
    const { r, ctx } = built(but({ reports: [] }), { car: { cleanTitle: true, accident: "none", history: { provider: "Carfax", accidents: 0, title: "clean", owners: 1, use: ["personal"], asOf: "2026-12-20", channel: "listing-text", detail: { rows: 12, damageNone: true, lien: { state: "none", date: null }, previousOwners: 1, openRecalls: 0 } } as never } });
    const d = decide(r, ctx);
    for (const id of ["title", "accidents", "owners", "use", "auction", "service", "battery", "recalls"]) expect(state(d, id), id).toBe("pending");
    expect(judged(but({ reports: [report({ days: null })] })).outcome).toBe("checking");
  });
});

describe("two real pages", () => {
  it("the 2014 Camry Hybrid XLE with 4 accidents on AutoCheck is out, with the count and its source", () => {
    const text = readFileSync(join(process.cwd(), "src/lib/searches/fixtures/truecar-110362.txt"), "utf8");
    const vin = "4T1BD1FK2EU110362";
    const section = "Vehicle history (this car):\nVehicle history\n4 Accidents\n2 Owners\nPersonal use\nClean title\n¹Vehicle history data provided by Autocheck on 10/24/2026.\nEnd of vehicle history (this car).\n";
    const read = (t: string) => cardToCar({ u: `https://www.truecar.com/used-cars-for-sale/listing/${vin}/2014-toyota-camry/`, t }, "truecar", NOW)!;
    const on = (t: string) => { const { r, ctx } = built(but({ year: 2014, vinYear: 2014, reports: [] }), { row: { vin }, car: read(t) }); return decide(r, ctx); };
    const d = on(section + text);
    expect(d.outcome).toBe("excluded");
    expect(gate(d, "accidents")).toMatchObject({ state: "fail", text: expect.stringMatching(/4 accidents reported \(AutoCheck/) });
    // Its section unread, the page's other cars say "No accidents": that's about them, and nothing is known of this one.
    expect(gate(on(text), "accidents").state).toBe("pending");
  });
  it("a 2013 Camry's ad whose VIN is a 2026 Outback's (the page's carousel): nothing of either is mixed", () => {
    const flags = [{ level: "stop" as const, text: "The VIN decodes to a different car (year 2026, make SUBARU, model Outback, NHTSA): it may be copied from another car" }];
    const d = judged(but({ year: 2013, vinYear: 2026, body: "hatchback", mpg: [28, 28] }), { row: { flags, stop: true } });
    expect(d.outcome).toBe("excluded");
    expect(d.code).toBe("stop");
    expect(["body", "transmission", "mpg", "battery"].map((id) => state(d, id))).toEqual(["pending", "pending", "pending", "pending"]);
    expect(state(d, "identity")).toBe("conflict");
  });
  it("\"at least one accident\" without a number is an accident", () => {
    const facts = readHistoryFacts("Carfax. At least one accident reported")!;
    expect(facts.accidents === null || (facts.accidents ?? 0) > 0).toBe(true);
    const { r, ctx } = built(DOCUMENTED, { car: { history: { ...facts, channel: "listing-text" } } });
    // Only the listing says so, against his own dated report: a person looks at it. With no report it's out.
    expect(decide(r, ctx).outcome).toBe("review");
    expect(decide(r, { ...ctx, reports: [] }).outcome).toBe("excluded");
  });
});

describe("on for one owner, off for everyone else", () => {
  const search = (o: Partial<SavedSearch>): SavedSearch => ({ id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: null, minYear: 2013, maxYear: 2017, maxPrice: 14_500, maxMiles: null, maxPerYear: 15_000, seller: "all", cleanTitle: true, zip: null, active: true, lastDealerRun: null, lastCollectorRun: null, ...o });
  const marker = search({ id: 9, ...profileSearchInput(null) });
  const VIN = "4T1BF1FK5EU000000".replace(/^(.{8})./, "$1X");
  const decoded = (o: Partial<DecodedVin>): DecodedVin => ({ vin: VIN, year: 2014, make: "TOYOTA", model: "Camry", trim: null, body: "Sedan/Saloon", doors: 4, driveType: null, transmission: "Automatic", transmissionKind: "automatic", fuel: "Gasoline", curbWeightLb: null, displacementL: 2.5, cylinders: 4, electrification: null, errorCode: "0", errorText: "", clean: true, ...o });
  const found = (o: Partial<FoundListing["car"]> = {}, price = 12_000): FoundListing => ({
    id: 1, searchId: 1, url: "https://dealer1.example.com/car", source: "cargurus", price, vin: VIN, prices: [], firstSeen: NOW.toISOString(), lastSeen: NOW.toISOString(), track: null,
    car: { vin: VIN, year: 2014, make: "Toyota", model: "Camry", trim: null, miles: 90_000, price, seller: "dealer", ...o } as FoundListing["car"],
  });
  const EPA: EpaFile = { source: "test", firstYear: 2010, classes: [], count: 2, words: ["Automatic (S6)", "AF", "", "Regular Gasoline"], cars: { Toyota: { Camry: { 2014: [[1, 0, 1, 2.5, 4, 3, 2, 28, 0, 2]], 2020: [[2, 0, 1, 2.5, 4, 3, 2, 32, 0, 2]] } } } as unknown as EpaFile["cars"] };
  const stamp: Stamp = (car, d) => ({ rev: policyRev(NATIONWIDE_SEDAN), spec: specFor({ year: car.year, make: car.make, model: car.model, trim: car.trim, hybrid: car.hybrid, decoded: d }, 30, EPA), vin: d && { year: d.year, clean: d.clean, note: "" } });
  const vins = (d: DecodedVin) => ({ [VIN]: { valid: true, status: "decoded" as const, year: d.year, make: d.make, model: d.model, decoded: d } });

  it("the policy follows the login's own active marker search", () => {
    expect(policyFor([search({}), marker])).toBe(NATIONWIDE_SEDAN);
    expect(policyFor([search({}), { ...marker, active: false }])).toBeNull();
    expect(policyFor([search({})])).toBeNull();
  });
  it("owner B's review of the same listing has nothing of it: same row, same decision, same code for its evidence", () => {
    const o = { vins: vins(decoded({})), sightings: [], now: NOW };
    const [b] = reviewFound([found()], search({}), o);
    expect(b).not.toHaveProperty("buyer");
    const d = decide(b, { now: NOW });
    expect(d).not.toHaveProperty("gates");
    expect(d).not.toHaveProperty("policyRev");
    expect(evidenceRev(b, d)).toMatch(/^fee /);
    const [a] = reviewFound([found()], search({}), { ...o, buyer: stamp });
    expect(decide(a, { now: NOW })).toMatchObject({ outcome: "excluded", policyRev: "nationwide-sedan@1" });
    expect(evidenceRev(a, decide(a, { now: NOW }))).toMatch(/^nationwide-sedan@1 [a-z-]{13}\|fee /);
    expect(evidenceRev(a, decide(a, { now: NOW })).length).toBeLessThanOrEqual(120);
  });
  it("owner A's old limits don't hide a car, another model still isn't his search's", () => {
    const o = { vins: vins(decoded({ year: 2020 })), sightings: [], now: NOW };
    const dear = found({ year: 2020, miles: 190_000 }, 21_000);
    expect(reviewFound([dear], search({}), o)).toEqual([]);
    const [a] = reviewFound([dear], search({}), { ...o, buyer: stamp });
    expect(a).toMatchObject({ budget: null, maxPerYear: null });
    expect(state(decide(a, { now: NOW }), "mpg")).toBe("pass");
    expect(reviewFound([found({ model: "Prius" })], search({}), { ...o, buyer: stamp })).toEqual([]);
  });
  it("a Scion filed by NHTSA under Toyota is the same car under the policy", () => {
    const scion = found({ year: 2016, make: "Scion", model: "iA" });
    const o = { vins: vins(decoded({ year: 2016, make: "TOYOTA", model: "Scion iA" })), sightings: [], now: NOW };
    const s = search({ make: "Scion", model: "iA" });
    const [a] = reviewFound([scion], s, { ...o, buyer: stamp });
    expect(a.flags.map((f) => f.text)).toContain(VIN_MATCH_TEXT);
    expect(a.stop).toBe(false);
  });
  it("a row stamped by the server is judged by the policy even when a caller doesn't pass it; one stamped for another version isn't passed", () => {
    const { r, ctx } = built(but({ mpg: [29, 29] }));
    expect(decide(r, ctx).code).toBe("policy-fail");
    expect(decide({ ...r, buyer: undefined }, { ...ctx, policy: NATIONWIDE_SEDAN }).outcome).toBe("checking");
    expect(judged(DOCUMENTED, { buyer: { rev: "nationwide-sedan@0" } }).outcome).toBe("checking");
  });
  it("an older deep check, made without the policy, is out of date under it", () => {
    const { r, ctx } = built(DOCUMENTED);
    const plain = decide({ ...r, buyer: undefined }, { now: NOW, reports: ctx.reports });
    expect(decide(r, { ...ctx, deep: { ...ctx.deep!, rev: evidenceRev(r, plain) } }).code).toBe("deep-outdated");
    const now = evidenceRev(r, decide(r, { ...ctx, deep: undefined }));
    expect(decide(r, { ...ctx, deep: { ...ctx.deep!, rev: now } }).outcome).toBe("best");
  });
  it("the phone, the board's groups and the deep line use the same answer", () => {
    const out = built(but({ mpg: [29, 29] })).r;
    expect(phoneWorthy({ ...out, tier: "great" }, { now: NOW, deep: deepOk(out, NOW) })).toBe(false);
    expect(boardGroups(items(out), undefined, { now: NOW }).counts).toMatchObject({ excluded: 1, best: 0 });
    const asked = boardGroups(items(built(but({ reports: [] })).r), undefined, { now: NOW });
    expect([asked.checking.length, asked.finish.length]).toEqual([1, 1]);
    // Only its papers are missing, with no price rating at all: worth a deep check. A 29 MPG one isn't.
    const open = built(but({ reports: [] })).r;
    expect(promising(open, decide(open, { now: NOW }))).toBe("plausible");
    expect(promising(out, decide(out, { now: NOW }))).toBeNull();
    expect(deepTurns({ board: [open, out], run: [], done: new Map(), answers: [], paid: false, now: NOW }).map((t) => t.r.url)).toEqual([open.url]);
  });
  it("his older saved rules don't judge a deep check under the policy, and an answer without a decision is never \"strong\"", () => {
    const { r } = built(DOCUMENTED);
    const deep = deepOk(r, NOW, { decision: "strong" });
    const rules = { maxAsking: 5_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null };
    expect(withRules(deep, rulesUnder(null, rules)).decision).toBe("skip");
    expect(withRules(deep, rulesUnder(NATIONWIDE_SEDAN, rules)).decision).toBe("strong");
    expect(cappedUnder(NATIONWIDE_SEDAN, deep).decision).toBe("closer-look");
    expect(cappedUnder(null, deep)).toBe(deep);
  });
  it("a private seller's title settles once the owner saw it in the seller's name, for this VIN and lately", () => {
    const own = built(but({ seller: "private" }), { row: { vin: REPORT_VIN }, car: { vin: REPORT_VIN } });
    const seen = (words: string, at = NOW) => {
      const read = readPaste(`Title seen: VIN ${REPORT_VIN}, ${words}`, { ownVin: REPORT_VIN, now: at, detail: true });
      if (!read.ok) throw new Error(read.message);
      return read.report;
    };
    const title = (...reports: ReturnType<typeof seen>[]) => gate(decide({ ...own.r, track: { ...own.r.track!, reports: [...reports, ...(own.r.track?.reports ?? [])] } }, own.ctx), "title");
    expect(title()).toMatchObject({ state: "pending", text: expect.stringContaining("nothing shows this seller holds it") });
    const good = title(seen("in the seller's name"));
    expect(good.state).toBe("pass");
    expect(good.evidence.some((e) => e.startsWith("title-holder:"))).toBe(true);
    expect(title(seen("in someone else's name")).state).toBe("conflict");
    expect(title(seen("in the seller's name"), seen("in someone else's name")).state).toBe("conflict"); // the same day: the worse one
    expect(title(seen("in the seller's name", new Date("2026-08-01T00:00:00Z"))).state).toBe("pending");
    expect(title({ ...seen("in the seller's name"), vin: null, facts: { ...seen("in the seller's name").facts, vin: null } }).state).toBe("pending");
  });
  it("a whole report he pastes settles what it states, and only that", () => {
    const own = built(but({ reports: [], hybrid: false }), { row: { vin: REPORT_VIN }, car: { vin: REPORT_VIN } });
    const read = readPaste(`${carfaxText()}\n03/02/2018 60,100 Maryland\nLoan or lien released`, { ownVin: REPORT_VIN, now: NOW, detail: true });
    if (!read.ok) throw new Error(read.message);
    const facts = { ...read.report.facts, asOf: "2026-12-20" };
    const d = decide(own.r, { now: NOW, reports: [{ facts, at: NOW.toISOString(), label: "your attached Carfax" }] });
    expect(["title", "accidents", "auction"].map((id) => state(d, id))).toEqual(["pass", "pass", "pass"]);
    expect(["service", "recalls"].map((id) => state(d, id))).toEqual(["pending", "pending"]);
  });
});
