/**
 * No fact of one car ever reaches another (2026-12-26: opening a dealer's list for one Accord came back as another's page
 * with "0 accidents"). A page speaks for a car only when the VIN asked for, the page's final address and its main section
 * agree. Everything here goes through the real readers; each rejected page is checked to change nothing. Made-up VINs,
 * except the Camry whose history the audit brief names.
 */
import { describe, expect, it, vi } from "vitest";
const net = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: net.get }));
import { pageAgainstCard, pageIdentity, readPage } from "@/lib/buyer-report/page";
import { carsOf } from "@/lib/deal/cards";
import { cardAside, cardToCar } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { pageFacts, readDealerPage } from "@/lib/deal/page-facts";
import { pageAside, pageCar } from "@/lib/evidence/page-car";
import { readPaste } from "@/lib/evidence/paste";
import { vinCheckDigit } from "@/lib/vin";
import { carReport } from "./car-report";
import { dealerFindings, withPageFees } from "./dealer-pages";
import { decide } from "./eligibility";
import { deepOk } from "./fixtures/deep-ok";
import { keepPageReads } from "./match";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";

const NOW = new Date("2026-12-26T15:00:00Z");
const vin = (n: number) => {
  const v = `JHMCR6F50HC${String(9_000 + n).padStart(6, "0")}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const [MINE, OTHER, THIRD] = [vin(1), vin(2), vin(3)];
const own = (v: string, price = "$12,500", words = "") => `2017 Honda Accord Hybrid EX-L\n${price}\n88,210 miles\nVIN ${v}\nSold in Edison, NJ\n${words}\n${"Heated seats and a sunroof. ".repeat(24)}\n`;
const card = (v: string, words = "No accidents\nClean title\nPrice includes dealer fees") => `2016 Honda Accord EX\n$11,200\n102,000 miles\nVIN ${v}\n${words}\n`;
const html = (text: string, h1 = "2017 Honda Accord Hybrid EX-L") => `<h1>${h1}</h1>${text.split("\n").map((l) => `<p>${l}</p>`).join("")}`;
const want = { vin: MINE, year: 2017, make: "Honda", model: "Accord", price: 12_500, state: "NJ" };
const facts = (text: string, url = "https://dealer.example.com/car", h = html(text)) => pageFacts(readDealerPage({ text, html: h, url, at: NOW }), want);

describe("whose page it is", () => {
  it("control: its own page gives its own fee and report link, with other cars below", () => {
    const text = own(MINE, undefined, "A $399 documentation fee is added.") + "Similar vehicles\n" + card(OTHER);
    const h = html(text).replace("<p>Similar vehicles</p>", `<a href="https://www.carfax.com/vehiclehistory/mine">CARFAX</a><p>Similar vehicles</p><a href="https://www.carfax.com/vehiclehistory/other">CARFAX</a>`);
    const f = facts(text, undefined, h);
    expect(f).toMatchObject({ ok: true, fee: { amount: 399 }, report: { label: "Carfax" } });
    expect(JSON.stringify(f)).not.toContain("vehiclehistory/other");
  });
  it.each([
    ["a redirect to another car's page", own(OTHER), "https://dealer.example.com/car", `The page is about another car (VIN ${OTHER})`],
    ["another car's page listing mine below", own(OTHER) + "Similar vehicles\n" + card(MINE), "https://dealer.example.com/car", `The page is about another car (VIN ${OTHER}); this VIN shows only among its other cars`],
    ["a page with no car of its own", `We're sorry, this car has sold. ${"See our other cars at this price. ".repeat(8)}\nSimilar vehicles\n${card(MINE)}`, "https://dealer.example.com/car", "This VIN shows only among the other cars on the page"],
    ["cards in another order, no heading between", own(OTHER) + card(MINE) + card(THIRD), "https://dealer.example.com/car", "The page shows several cars and doesn't make clear which one it's about"],
    ["my VIN in the text, another in the final address", own(MINE), `https://dealer.example.com/car/${OTHER}`, "The page shows several cars and doesn't make clear which one it's about"],
    ["no VIN at all", own(MINE).replace(/VIN .*\n/, ""), "https://dealer.example.com/car", "The page doesn't show this VIN"],
  ])("%s is set aside, with the reason", (_, text, url, why) => {
    expect(facts(text, url)).toEqual({ ok: false, why });
  });
  it("the same VIN under another car's heading is set aside", () => {
    expect(pageAside(pageCar({ text: own(MINE), html: html(own(MINE), "2015 Toyota Camry LE") }), want)).toBe("The page's heading names another car (2015 Toyota Camry)");
  });
  it("other cars' cards in any order change nothing", () => {
    const at = (cards: string[]) => facts(own(MINE, undefined, "A $399 documentation fee is added.") + "Similar vehicles\n" + cards.join(""));
    expect(at([card(OTHER, "Dealer fee $299"), card(THIRD, "Branded title")])).toEqual(at([card(THIRD, "Branded title"), card(OTHER, "Dealer fee $299")]));
  });
  it("a report link that names another VIN is dropped", () => {
    const text = own(MINE);
    expect(facts(text, undefined, `${html(text)}<a href="https://www.carfax.com/vehiclehistory/ar20/${OTHER}">CARFAX</a>`)).toMatchObject({ ok: true, report: null });
  });
});

const row = (id: number, v: string, o: { history?: object; url?: string; price?: number; terms?: object } = {}): Reviewed =>
  ({
    id, searchId: 1, url: o.url ?? `https://dealer${id}.example.com/car`, vin: v, price: o.price ?? 12_500, prices: [], cost: 12_500, below: 900, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good",
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 13_400, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: NOW.toISOString(), firstSeen: NOW.toISOString(), checkedAt: NOW.toISOString(), track: null, budget: 15_000,
    car: { vin: v, year: 2017, make: "Honda", model: "Accord", hybrid: true, miles: 88_210, seller: "dealer", dealer: `Dealer ${id}`, state: "NJ", ...(o.history ? { history: o.history } : {}) },
  }) as unknown as Reviewed;

describe("dealers' pages read for the board", () => {
  it("late replies, in any order, reach only the car they were asked for", async () => {
    const pages: Record<string, [string, number]> = {
      "https://dealer1.example.com/car": [own(MINE, undefined, "A $111 documentation fee is added."), 30],
      "https://dealer2.example.com/car": [own(OTHER, undefined, "A $222 documentation fee is added."), 5],
      // A redirect: the third car's address answers with the first car's page.
      "https://dealer3.example.com/car": [own(MINE, undefined, "A $333 documentation fee is added.\nThis car has a rebuilt title."), 1],
    };
    net.get.mockImplementation((u: string) => new Promise((ok) => setTimeout(() => ok(readDealerPage({ text: pages[u][0], html: html(pages[u][0]), url: u, at: NOW })), pages[u][1])));
    const rows = [row(1, MINE), row(2, OTHER), row(3, THIRD)];
    const aside = new Map<number, string>();
    const got = await dealerFindings({ id: 1, name: "s" }, rows, aside);
    expect([...got].map(([id, x]) => [id, x.fee]).sort()).toEqual([[1, { amount: 111 }], [2, { amount: 222 }]]);
    expect([...aside]).toEqual([[3, `The page is about another car (VIN ${MINE})`]]);
    // Nothing of the rejected page is on the third car: not its decision, its report's facts or its price.
    const [, , after] = withPageFees(rows, new Map([...got].map(([k, x]) => [k, x.fee])), new Map([...got].flatMap(([k, x]) => (x.terms ? [[k, x.terms] as const] : []))));
    expect(after).toEqual(rows[2]);
    const of = (r: Reviewed) => decide(r, { now: NOW, deep: deepOk(r, NOW) });
    expect(of({ ...after, pageAside: aside.get(3) })).toEqual(of(rows[2]));
    const rep = carReport({ r: { ...after, pageAside: aside.get(3) }, decision: of(after), now: NOW });
    expect(rep.topics.find((t) => t.id === "dealer")!.rows).toContainEqual({ label: "The dealer's own page", value: `Not used. The page is about another car (VIN ${MINE}).` });
    expect(JSON.stringify(rep)).not.toMatch(/\$333|rebuilt/);
  });
});

describe("the collector's reads", () => {
  const url = "https://dealer.example.com/inventory/77";
  it("a link naming one VIN that opens another car's page is dropped, with the reason", () => {
    const x = { u: `https://market.example.com/listing/${MINE}/`, t: own(OTHER, undefined, "No accidents reported") };
    expect(cardAside(x)).toBe(`its page is about another car (VIN ${OTHER})`);
    expect(carsOf([{ ...x, p: 1 }])).toEqual([]);
    expect(cardAside({ ...x, t: own(MINE) })).toBeNull();
    expect(carsOf([{ u: x.u, t: own(MINE), p: 1 }])).toHaveLength(1);
  });
  it("a page with two cars' VINs in its main part gives neither its history nor its fee", () => {
    const c = cardToCar({ u: url, t: own(MINE, undefined, "A $399 documentation fee is added.") + card(OTHER, "4 accidents reported\nCARFAX") }, "dealer", NOW)!;
    expect(c.history).toBeUndefined();
    expect(c.fee?.source).not.toBe("ad");
  });
  it("an address used again for another car keeps nothing of the old one; the same car keeps its bad news", () => {
    const old = { url, car: { ...cardToCar({ u: url, t: own(OTHER) }, "dealer", NOW)!, accident: "reported", titleBranded: true, history: { accidents: 3, provider: "AutoCheck" } } as unknown as MarketCar };
    const next = (v: string) => cardToCar({ u: url, t: `2017 Honda Accord Hybrid EX-L\n$12,500\n88,210 miles\nVIN ${v}` }, "dealer", NOW)!;
    const [other] = keepPageReads([{ url, car: next(MINE), vin: MINE }], [old]);
    expect(other).toEqual({ url, car: next(MINE), vin: MINE });
    const [same] = keepPageReads([{ url, car: next(OTHER), vin: OTHER }], [old]);
    expect(same.car).toMatchObject({ accident: "reported", titleBranded: true, history: { accidents: 3 } });
  });
});

describe("the deep check's page and his pastes", () => {
  const read = (t: string) => pageAgainstCard({ vin: MINE, price: 12_500 }, pageIdentity(t));
  it("this VIN only among other cars, or beside another's, isn't this car's page", () => {
    expect(read(own(MINE) + "Similar vehicles\n" + card(OTHER))).toEqual({ otherVin: null, price: null });
    expect(read(own(OTHER) + "Similar vehicles\n" + card(MINE))).toMatchObject({ otherVin: OTHER });
    expect(read(own(MINE) + card(OTHER))).toMatchObject({ unsure: expect.stringMatching(/several cars/) });
    expect(read(own(MINE).replace(/VIN .*\n/, "") + "Similar vehicles\n" + card(MINE))).toMatchObject({ unsure: expect.stringMatching(/only among the other cars/) });
  });
  it("another car's words below aren't read as this one's", () => {
    const p = readPage(own(MINE) + "Similar vehicles\n" + card(OTHER), [`https://www.carfax.com/vehiclehistory/ar20/${OTHER}`], { vin: MINE, price: 12_500, state: "NJ" });
    expect(p).toMatchObject({ feeTerms: null, docFee: null });
    expect(JSON.stringify(p)).not.toContain(OTHER);
  });
  it("a paste naming two cars is refused; one naming only his is kept", () => {
    const text = (v: string) => `AutoCheck\n${v}\n4 accidents reported\n2 owners\nTaxi use\n`;
    expect(readPaste(text(MINE), { ownVin: MINE, now: NOW }).ok).toBe(true);
    expect(readPaste(`${text(OTHER)}Also see ${MINE}`, { ownVin: MINE, now: NOW })).toMatchObject({ ok: false, message: expect.stringMatching(/^This names 2 cars/) });
  });
});

describe("one VIN on several sites", () => {
  const CAMRY = "4T1BD1FK2EU110362";
  const h = (o: object = {}) => ({ accidents: 4, owners: 2, title: "clean", use: ["personal"], provider: "AutoCheck", asOf: "2026-10-24", channel: "history-section", vin: CAMRY, ...o });
  const at = (id: number, site: string, history: object, price = 11_278) => row(id, CAMRY, { url: `https://www.${site}/listing/${id}`, history, price });
  it("three sites printing AutoCheck are one source, and accidents are never added up", () => {
    const rows = [at(1, "truecar.com", h()), at(2, "edmunds.com", h()), at(3, "cars.com", h())];
    const d = decide(rows[0], { now: NOW, twins: rows, deep: deepOk(rows[0], NOW) });
    expect(d.accident).toMatchObject({ state: "reported", count: 4 });
    expect(d.accident.sources).toHaveLength(1);
  });
  it("the Camry: four accidents and the taxi flag from matching Edmunds evidence, on every listing and in any order", () => {
    const rows = [at(1, "truecar.com", h()), at(2, "edmunds.com", h({ use: ["taxi"] }), 10_900)];
    for (const [r, twins] of [[rows[0], rows], [rows[1], rows], [rows[0], [...rows].reverse()]] as const) {
      const d = decide(r, { now: NOW, twins: [...twins], deep: deepOk(r, NOW) });
      expect(d).toMatchObject({ outcome: "review", code: "accident", use: { taxiFrom: "AutoCheck", conflict: true } });
      expect(d.concerns.join(" ")).toMatch(/4 accidents reported.*AutoCheck flags taxi use/);
    }
  });
  it("another VIN's listing among them is never counted", () => {
    const rows = [at(1, "truecar.com", h({ accidents: 0, asOf: "2026-12-20" })), row(9, OTHER, { history: h({ accidents: 6, vin: OTHER }), price: 9_000 })];
    const d = decide(rows[0], { now: NOW, twins: rows, deep: deepOk(rows[0], NOW) });
    expect(d.accident.state).toBe("none");
    expect(d.price.offers).toHaveLength(1);
  });
});
