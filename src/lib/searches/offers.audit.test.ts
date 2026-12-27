/**
 * One car at two prices (2026-12-26): a 2017 Accord Hybrid at $11,966 on its dealer's site, after a $2,000 discount and
 * before a $999 Virginia fee, and at $12,861 on TrueCar with the fees included. The dealer's name and the pages' wording
 * are made up; the numbers are the case's. The path is the real one: pages become cars, the dealer page's fee and terms
 * are added, the cars are reviewed and decided, and the words are what the held list and the car's report show.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceCardLines } from "@/components/reports/PriceCardLines";
import { carOfCard } from "@/lib/deal/cards";
import { pageFacts, readDealerPage } from "@/lib/deal/page-facts";
import type { MarketCar } from "@/lib/deal/market";
import type { PriceTerms } from "@/lib/deal/price-terms";
import { bestAcross, boardGroups } from "./best";
import { carReport, reviewCard } from "./car-report";
import { withPageFees } from "./dealer-pages";
import { decide, twinsByVin } from "./eligibility";
import { allDeep, deepOk } from "./fixtures/deep-ok";
import type { SavedSearch } from "./match";
import { newGoodDeals, reviewFound, type Reviewed } from "./review";
import type { FoundListing } from "./store";

const VIN = "JHMCR6F57HC009392";
const NOW = new Date("2026-12-26T15:00:00Z");
const DEALER = "https://www.harbor-motors.example.com/vd/650932";
const TRUECAR = `https://www.truecar.com/used-cars-for-sale/listing/${VIN}/`;
const FEES = "The processing fee in Virginia is $999 and in Maryland is $500 (not required by law).";
const FEES_REVERSED = "The processing fee in Maryland is $500 and in Virginia is $999 (not required by law).";
const DATED = "This advertised price is valid from 10:00 AM, Monday, February 13, 2023, for one 24 hour period.";
const PRINTED = "Print this page and present it at the store to receive the internet price. Financing may be required on some vehicles.";
const page = (o: { fees?: string; place?: string; terms?: string } = {}) =>
  [
    "2017 Honda Accord Hybrid EX-L", "Stock # 009392", `VIN ${VIN}`, "121,221 miles", o.place ?? "Fredericksburg, VA", "Retail Price $13,966", "Internet Discount -$2,000", "Internet Price $11,966",
    o.terms ?? `${PRINTED}\n${DATED}`, o.fees ?? FEES, `Equipment: ${"heated seats, sunroof, backup camera, Bluetooth, ".repeat(12)}`,
  ].join("\n");
const TC = `2017 Honda Accord\nHybrid EX-L\nUsed · 121,221 mi\nADVERTISED PRICE\n$12,861\nDealer fees/add-ons included\nClean title\nHarbor Motors - Fredericksburg, VA\nVIN: ${VIN}`;
const SEARCH: SavedSearch = {
  id: 1, name: "Accord Hybrid", make: "Honda", model: "Accord", hybrid: true, minYear: 2014, maxYear: 2020, maxPrice: 12_900, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540", active: true,
  lastDealerRun: null, lastCollectorRun: null, market: null,
};
const history = (now: Date) => ({ accidents: 0, title: "clean" as const, owners: 1, provider: "AutoCheck" as const, asOf: new Date(now.getTime() - 5 * 86_400_000).toISOString().slice(0, 10), channel: "history-section" as const, vin: VIN });

/** Both listings, in the order given, with everything but the price in place (history, title, deep check). */
function run(o: { dealer?: string; reverse?: boolean; budget?: number; only?: "dealer"; now?: Date; typical?: number; tier?: Reviewed["tier"] } = {}) {
  const now = o.now ?? NOW;
  const text = o.dealer ?? page();
  const [d, t] = [carOfCard({ u: DEALER, t: text, g: null })!, carOfCard({ u: TRUECAR, t: TC, g: null })!];
  const row = (id: number, car: MarketCar): FoundListing =>
    ({ id, searchId: 1, url: car.url!, source: id === 1 ? "harbor-motors.example.com" : "truecar.com", car: { ...car, history: history(now) }, price: car.price, vin: car.vin, prices: [], firstSeen: now.toISOString(), lastSeen: now.toISOString(), track: null }) as unknown as FoundListing;
  const rows = o.only ? [row(1, d)] : o.reverse ? [row(2, t), row(1, d)] : [row(1, d), row(2, t)];
  // The dealer's own page, read again for the board: the same fee and terms arrive a second time.
  const f = pageFacts(readDealerPage({ html: "", text, url: DEALER, at: now }), { vin: VIN, year: 2017, make: "Honda", model: "Accord", price: d.price, state: d.state });
  if (!f.ok) throw new Error(f.why);
  const found = withPageFees(rows, new Map(f.fee ? [[1, f.fee]] : []), new Map(f.terms ? [[1, f.terms]] : []));
  const reviewed = reviewFound(found, { ...SEARCH, maxPrice: o.budget ?? (o.only ? 13_000 : 12_900) }, { vins: { [VIN]: { valid: true, status: "decoded", year: 2017, make: "Honda", model: "Accord" } }, sightings: [], now });
  // What similar cars ask is another test's subject.
  for (const r of reviewed) Object.assign(r, { typical: o.typical ?? 14_500, below: 1_500, tier: o.tier ?? "good", titleRisk: false });
  const twins = twinsByVin([{ reviewed }]).get(VIN);
  const decided = reviewed.map((r) => ({ r, d: decide(r, { now, twins, deep: deepOk(r, now) }) }));
  return { reviewed, decided, at: (url: string) => decided.find((x) => x.r.url === url)!, now };
}
const CARD = {
  head: "Confirm the cash price before traveling.",
  estimate: "Dealer estimate $12,965 before tax and registration. TrueCar shows $12,861 with dealer fees included.",
  why: "The internet discount has conditions. The two prices differ by $104.",
  ask: "Ask for a written quote",
};

describe("the two-price case", () => {
  it("shows what each source says, the same from either listing and in either order", () => {
    const [a, b] = [run(), run({ reverse: true })];
    for (const { d } of [...a.decided, ...b.decided]) {
      expect(d.price.card).toMatchObject(CARD);
      expect(d.price.card).toEqual(a.decided[0].d.price.card);
    }
    const say = (x: ReturnType<typeof run>) => x.decided.map(({ r, d }) => [r.url, d.outcome, d.code, d.reason, reviewCard({ r, decision: d, twins: x.reviewed }).message]).sort();
    expect(say(b)).toEqual(say(a));
    // One car on the held list, led by the same listing whichever was read first.
    const held = (x: ReturnType<typeof run>) => boardGroups([{ search: { id: 1, name: "s" }, reviewed: x.reviewed }], allDeep(NOW), { now: NOW }).checking.map((y) => y.r.url);
    expect(held(a)).toHaveLength(1);
    expect(held(b)).toEqual(held(a));
  });

  it("the arithmetic, the times, the restrictions and the links", () => {
    expect(run().at(DEALER).d.price.card!.rows).toEqual([
      { label: "The dealer's site (harbor-motors.example.com)", value: "$13,966 less the $2,000 internet discount = $11,966 (the discount is already taken off) + $999 Virginia dealer fee = $12,965. Read Dec 26, 10:00 AM", href: DEALER },
      { label: "Its conditions", value: "The price needs a printed copy of the page. The page says some cars or offers need dealer financing: ask if this one does. The page dates the price Feb 13, 2023. That has passed, and reading the page again doesn't renew it." },
      { label: "Fee not used", value: "The page also lists $500 in Maryland. This car is sold in Virginia." },
      { label: "TrueCar", value: "$12,861 with dealer fees included: nothing is added. Read Dec 26, 10:00 AM", href: TRUECAR },
      { label: "The difference", value: "$12,965 less $12,861 = $104. No page explains it, so it isn't put down to any fee." },
      { label: "Price rating", value: "On hold: $12,861 is within your $12,900 limit and $12,965 isn't." },
    ]);
  });

  it("the discount is never taken off twice, no fee is added to TrueCar, and nothing is averaged", () => {
    const all = JSON.stringify(run().decided.map((x) => [x.d.price, x.r.cost]));
    for (const wrong of ["9,966", "10,965", "13,860", "13,361", "12,466", "12,913", "12,414"]) expect(all).not.toContain(wrong);
    expect(run().at(TRUECAR).r.cost).toBe(12_861);
    expect(run().at(DEALER).r.cost).toBe(12_965);
  });

  it("the $895 between the asking prices is never said, let alone called a fee", () => {
    for (const { r, d } of run().decided) {
      const rep = carReport({ r, decision: d, twins: run().reviewed, now: NOW });
      expect(JSON.stringify([rep, reviewCard({ r, decision: d })])).not.toContain("$895");
    }
  });

  it("neither listing is a pick or a favorable alert, and the price rating is on hold", () => {
    const x = run();
    for (const { r, d } of x.decided) {
      expect(d.outcome).toBe("checking");
      expect(d.price.held).toMatch(/^On hold/);
      const rep = carReport({ r, decision: d, now: NOW });
      expect(JSON.stringify(rep)).not.toMatch(/typical price for its year/);
    }
    expect(bestAcross([{ search: { id: 1, name: "s" }, reviewed: x.reviewed }], 8, allDeep(NOW), { now: NOW })).toEqual([]);
    expect(newGoodDeals(x.reviewed, "2026-12-25T00:00:00Z", allDeep(NOW), NOW)).toEqual([]);
  });

  it("its fee takes it past the limit: $11,966 plus $999 is over $12,900, unless the same dealer's other ad fits it", () => {
    const plain = page({ terms: "Ask us about this car.", fees: "Our processing fee is $999." });
    expect(run({ dealer: plain, only: "dealer", budget: 12_900 }).decided[0].d).toMatchObject({ outcome: "review", code: "charges-over-limit", reason: expect.stringContaining("$12,965, over your $12,900 limit") });
    expect(run({ dealer: plain, budget: 12_900 }).at(DEALER).d).toMatchObject({ outcome: "checking", code: "price-unsettled" });
  });

  it("control: the same car at one settled price is a pick", () => {
    const { decided } = run({ dealer: page({ terms: "Ask us about this car.", fees: "Our processing fee is $999." }), only: "dealer" });
    expect(decided[0].d).toMatchObject({ outcome: "best", price: { card: null, held: null } });
  });

  it("asks the dealer about the discount, the fee and the quote", () => {
    const x = run();
    const rep = carReport({ r: x.at(DEALER).r, decision: x.at(DEALER).d, twins: x.reviewed, state: "NJ", now: NOW });
    expect(rep.message).toBe(
      `Hi, is stock 009392 (VIN ${VIN}) available for a cash purchase? Your site shows $11,966 plus the $999 Virginia dealer fee, and TrueCar shows $12,861 including dealer fees. Can you send an itemized cash out-the-door quote for NJ registration and confirm whether the discount requires financing, a trade-in or a printed page, and still applies? Would you allow an independent hybrid inspection?`,
    );
    expect(rep.price).toMatchObject(CARD);
  });

  it("the held list and the report show that text, with the sources in one section that opens", () => {
    const html = renderToStaticMarkup(createElement(PriceCardLines, { card: run().at(DEALER).d.price.card!, sources: true }));
    for (const t of [CARD.estimate, CARD.why, CARD.ask, "<summary", "Compare sources", "Fee not used"]) expect(html).toContain(t);
    expect(html.match(/<details/g)).toHaveLength(1);
    expect(html.match(/rel="[^"]*noopener noreferrer/g)).toHaveLength(2);
  });
});

describe("the state's fee", () => {
  it("doesn't depend on the order the page lists the states in", () => expect(run({ dealer: page({ fees: FEES_REVERSED }) }).at(DEALER).d.price.card).toEqual(run().at(DEALER).d.price.card));
  it("where the car is sold unknown: no fee, no total, no comparison, and the buyer's state isn't used", () => {
    const { d, r } = run({ dealer: page({ place: "Call for directions" }) }).at(DEALER);
    expect(r.car.fee?.source).not.toBe("ad");
    expect(d.price.card!.estimate).toBe("The dealer's site shows $11,966; its fee depends on where the car is sold ($500 in Maryland, $999 in Virginia). TrueCar shows $12,861 with dealer fees included.");
    expect(d.price.card!.why).toBe("The internet discount has conditions. The prices can't be compared until every fee is known.");
    expect(d.outcome).not.toBe("best");
  });
  it("sold in Maryland: that state's fee", () => expect(run({ dealer: page({ place: "Laurel, MD" }) }).at(DEALER).d.price.card!.estimate).toMatch(/^Dealer estimate \$12,466 /));
});

describe("the offer's dates and conditions", () => {
  const dated = (t: string) => page({ terms: t });
  const alone = (t: string, now?: Date) => run({ dealer: dated(t), only: "dealer", now }).decided[0].d;
  it("a passed date holds the price, and a new read years later doesn't renew it", () => {
    for (const now of [NOW, new Date("2027-06-01T15:00:00Z")]) expect(alone(DATED, now)).toMatchObject({ outcome: "checking", code: "conditional-price", reason: "The page's own date for this price has passed (Feb 13, 2023)" });
  });
  it("two end dates are said, not picked from", () => expect(alone("Sale price good through 12/31/2026.\nInternet price expires 11/30/2026.").reason).toBe("The page gives dates for this price that disagree (Nov 30, 2026; Dec 31, 2026)"));
  it("a date still to come isn't a reason to hold", () => expect(alone("Sale price good through 12/31/2026.").outcome).toBe("best"));
  it("a printed page or financing it needs is a condition; a discount that may need financing is asked about", () => {
    expect(alone("Print this page and present it at the store to receive the internet price.").reason).toBe("The advertised price needs a printed copy of the page");
    expect(alone("The internet discount requires financing with the dealer.").reason).toBe("The advertised price needs dealer financing");
    expect(alone("Financing may be required on some vehicles.").reason).toBe("The page's discount may need dealer financing");
  });
});

describe("a line between two plausible prices", () => {
  const plain = page({ terms: "Ask us about this car." });
  it("his limit, a typical price or a deal line in between puts the rating on hold", () => {
    expect(run({ dealer: plain }).at(DEALER).d.price.held).toBe("On hold: $12,861 is within your $12,900 limit and $12,965 isn't.");
    expect(run({ dealer: plain, budget: 15_000, typical: 12_900 }).at(DEALER).d.price.held).toBe("On hold: $12,861 and $12,965 fall on either side of a typical price.");
    expect(run({ dealer: plain, budget: 15_000 }).at(DEALER).d.price.held).toBeNull();
  });
  it("a car isn't left out as overpriced on a price that isn't settled", () => {
    expect(run({ dealer: plain, tier: "overpay" }).at(DEALER).d).toMatchObject({ outcome: "checking", code: "price-unsettled" });
    expect(run({ dealer: plain, tier: "overpay", budget: 15_000 }).at(DEALER).d).toMatchObject({ outcome: "excluded", code: "overpriced" });
  });
  it("prices on the same money that agree are one price", () => {
    const same = run({ dealer: page({ terms: "Ask us about this car.", fees: "Our processing fee is $895." }) });
    expect(same.at(DEALER).d).toMatchObject({ outcome: "best", price: { unsettled: false } });
  });
});

it("terms read twice from one page are one set of terms", () => {
  const t = run().at(DEALER).r.car.priceTerms as PriceTerms;
  expect(t.promo).toEqual({ from: 13_966, off: 2_000, price: 11_966, label: "internet discount" });
  expect(t.dates).toHaveLength(1);
  expect(t.charges ?? []).toEqual([]);
});
