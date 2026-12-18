/**
 * AS-05, AS-06 and AS-09: the boundaries, each side of every documented line, through the real selectors. Expected
 * values come from the documented rules (lib/deal/title-risk.ts: 15% under typical; review.ts: Great needs 20+ cars,
 * a dealer pattern needs 4 cars and 3 in 4 under; price-model.ts: 40 listings, 15% error, 10% past its miles), never
 * from the function under test. Run: npx vitest run src/lib/searches/replay
 */
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { costOf } from "@/lib/deal/rank";
import { writeXlsx } from "@/lib/xlsx";
import { matches } from "../match";
import { MIN_LISTINGS, modelUsable, outsideModel, trainPriceModel, type Obs as TrainObs } from "../price-model";
import { cleanTitleWords, DEALER_PATTERN_FLAG, reviewFound, TITLE_RISK_FLAG, type Reviewed } from "../review";
import { foundFrom } from "../store";
import { searchWorkbook } from "../workbook";
import { apply, arrival, at, base, fakeDecode, keyOf, recommended, recordBackedClean, REFERENCE, replay, rowFor, SEARCHES, synthVin, type Ev, type Obs } from "./harness";

const NOW = at("09:00");
const ev = (o: Obs): Ev => ({ kind: "obs", obs: o });
/** One car seen at 08:00, as search A stores and reviews it. */
const one = (id: string, price: number, car: Partial<MarketCar> = {}, extra: Partial<Obs> = {}) => base({ id, price, car: { vin: synthVin(Number(id.replace(/\D/g, ""))), ...car }, observed: at("08:00"), ...extra });
const reviewOf = (o: Obs) => rowFor(replay([ev(o)], { now: NOW }), "A", o.car!.vin!)!;
const titleFlag = (r: Reviewed) => r.flags.find((f) => f.text.startsWith(TITLE_RISK_FLAG))?.text ?? null;
const FB = (n: number) => `https://www.facebook.com/marketplace/item/80000${n}/`;

describe("AS-05: 15% under a typical price ($16,000), each side of the line", () => {
  // 15% of $16,000 is $2,400: $13,600 is exactly on the line ("15% or more" is a title question).
  it("no title stated: $13,599 and $13,600 are title questions, $13,601 isn't", () => {
    const at13599 = reviewOf(one("v501", 13_599, { cleanTitle: null }));
    const at13600 = reviewOf(one("v502", 13_600, { cleanTitle: null }));
    const at13601 = reviewOf(one("v503", 13_601, { cleanTitle: null }));
    expect([at13599.titleRisk, at13600.titleRisk, at13601.titleRisk]).toEqual([true, true, false]);
    // The flag's own basis: the dollars under typical, and the share.
    expect(titleFlag(at13600)).toMatch(/about 15% \(\$2,400\) under a typical price/);
    expect(titleFlag(at13599)).toMatch(/about 15% \(\$2,401\) under a typical price/);
    expect(titleFlag(at13601)).toBeNull();
    // A title question is never a deal label, nor recommended anywhere.
    expect(at13600.tier).toBeNull();
    const x = replay([ev(one("v502", 13_600, { cleanTitle: null }))], { now: NOW });
    const r = recommended(x);
    expect([...r.top, ...r.workbookPick, ...r.positiveAlerts, ...r.aiWinner]).not.toContain(synthVin(502));
  });

  it("a clean title on record (Carfax via the dealer feed, or his own history check) is no title question at $13,600", () => {
    const carfax = reviewOf(one("v504", 13_600, { cleanTitle: true }));
    expect(carfax.titleRisk).toBe(false);
    expect(recordBackedClean(carfax)).toBe(true);
  });

  it("the ad's own 'clean title' (a private seller on Facebook) clears it today: the documented contract, flagged as MISSING strict mode", () => {
    const ad = reviewOf(one("v505", 13_600, { cleanTitle: true, seller: "private", dealer: null }, { url: FB(505), source: "facebook" }));
    // Current contract (c34d077, Dec 6: "the listing's word or your own History check"): not a title question.
    expect(ad.titleRisk).toBe(false);
    // And it's said as the seller's word, not as on record.
    expect(cleanTitleWords("listing")).toBe("the ad says clean title, not on record yet");
    // The brief's strict reading (record-backed only) would hold it: MISSING as a product setting.
    expect(recordBackedClean(ad)).toBe(false);
  });

  it("a mandatory fee counts: $12,800 + $800 is $13,600 (on the line), $12,801 + $800 isn't, and an included fee is the price", () => {
    const fee = (amount: number, source: "ad" | "included") => ({ fee: { amount, source }, feesIncluded: source === "included" }) as Partial<MarketCar>;
    const withFee = reviewOf(one("v506", 12_800, { cleanTitle: null, ...fee(800, "ad") }));
    const justOver = reviewOf(one("v507", 12_801, { cleanTitle: null, ...fee(800, "ad") }));
    const included = reviewOf(one("v508", 13_600, { cleanTitle: null, ...fee(0, "included") }));
    expect([withFee.cost, justOver.cost, included.cost]).toEqual([13_600, 13_601, 13_600]);
    expect([withFee.titleRisk, justOver.titleRisk, included.titleRisk]).toEqual([true, false, true]);
    expect(titleFlag(withFee)).toMatch(/\(\$2,400\)/);
  });
});

describe("AS-05: a dealer's pattern (4+ cars, 3 in 4 or more 15%+ under)", () => {
  const LOT = "Synthetic Lot Nine";
  // 20% under ($12,800) and 7.5% under ($14,800); Carfax says clean, which a feed's clean title doesn't clear here.
  const lotCar = (n: number, under: boolean, url?: string, source?: string) =>
    one(`v${600 + n}`, under ? 12_800 : 14_800, { dealer: LOT, cleanTitle: true }, url ? { url, source } : {});
  const patternIn = (obs: Obs[]) => {
    const x = replay(obs.map(ev), { now: NOW });
    return x.reviewed.A.map((r) => r.flags.find((f) => f.text.startsWith(DEALER_PATTERN_FLAG))?.text).find(Boolean) ?? null;
  };
  const lot = (under: number, total: number) => Array.from({ length: total }, (_, i) => lotCar(i + 1, i < under));

  it.each([
    ["2 of 3", 2, 3, null],
    ["3 of 3 (under 4 cars)", 3, 3, null],
    ["2 of 4", 2, 4, null],
    ["3 of 4", 3, 4, "4 cars"],
    ["3 of 5", 3, 5, null],
    ["4 of 5", 4, 5, "5 cars"],
  ] as const)("%s under", (_, under, total, said) => {
    const p = patternIn(lot(under, total));
    if (said == null) expect(p).toBeNull();
    else expect(p).toContain(`(${said},`);
  });

  it("one car syndicated on four sites is one car, never a pattern", () => {
    const vin = synthVin(650);
    const sites: [string, string][] = [
      ["https://dealer-lot9.example/inventory/650", "dealer"],
      ["https://www.cars.com/vehicledetail/syn-650/", "cars.com"],
      ["https://www.autotrader.com/cars-for-sale/vehicle/650", "autotrader"],
      ["https://www.cargurus.com/Cars/inventorylisting/650", "cargurus"],
    ];
    const copies = sites.map(([url, source], i) => base({ id: `S${i}`, url, source, price: 12_800, car: { vin, dealer: LOT, cleanTitle: true }, observed: at("08:00") }));
    expect(patternIn(copies)).toBeNull();
    // Three more of the lot's cars, all under: four cars, counted once each.
    expect(patternIn([...copies, lotCar(1, true), lotCar(2, true), lotCar(3, true)])).toContain("(4 cars,");
  });
});

describe("AS-06: comparable-count gates", () => {
  /** n dealer cars, $14,000 up by $20 (all 12.5% or less under $16,000: no title question), different dealers. */
  const pool = (n: number, first = 14_000, step = 20) => Array.from({ length: n }, (_, i) => one(`v${700 + i}`, first + i * step));

  it("Great (the top 1%) needs 20 cars in the generation: the cheapest of 19 is Good, of 20 Great", () => {
    const of19 = replay(pool(19).map(ev), { now: NOW });
    const of20 = replay(pool(20).map(ev), { now: NOW });
    expect(rowFor(of19, "A", synthVin(700))!.tier).toBe("good");
    expect(rowFor(of20, "A", synthVin(700))!.tier).toBe("great");
    expect(rowFor(of20, "A", synthVin(701))!.tier).toBe("good");
  });

  it("two cars at the same price and miles get the same deal label, in any arrival order", () => {
    const cars = pool(20);
    cars[1] = one("v701", 14_000); // tied with v700
    const fwd = replay(cars.map(ev), { now: NOW });
    const rev = replay([...cars].reverse().map(ev), { now: NOW });
    const tiers = (x: typeof fwd) => [rowFor(x, "A", synthVin(700))!.tier, rowFor(x, "A", synthVin(701))!.tier];
    // Tied cars share their middle place (0.5 of 19 steps, about 3%): a tie at the top isn't the top 1%, so both Good.
    expect(tiers(fwd)).toEqual(["good", "good"]);
    expect(tiers(rev)).toEqual(["good", "good"]);
    // Two identical cars alone (the middle place, half way): both Fair, never one Good and the other Overpay.
    const pair = [one("v710", 14_500), one("v711", 14_500)];
    for (const order of [pair, [...pair].reverse()]) {
      const x = replay(order.map(ev), { now: NOW });
      expect([rowFor(x, "A", synthVin(710))!.tier, rowFor(x, "A", synthVin(711))!.tier]).toEqual(["fair", "fair"]);
    }
  });

  it("reordering never moves the winner: Best so far, the workbook pick and Worth asking about", () => {
    const pair = [one("v720", 14_500), one("v721", 14_500), one("v722", 14_900)];
    const first = (x: ReturnType<typeof replay>) => [keyOf(x.top[0].r), keyOf(x.workbookPick.A!), keyOf(x.view.worth[0].r!)];
    const a = first(replay(pair.map(ev), { now: NOW }));
    const b = first(replay([...pair].reverse().map(ev), { now: NOW }));
    expect(b).toEqual(a);
    // The tie goes to one of the two tied cars, never the dearer one.
    expect(a.every((k) => k === synthVin(720) || k === synthVin(721))).toBe(true);
  });

  it("the trained model needs 40 listings: 39 learn nothing", () => {
    const obs = (n: number): TrainObs[] =>
      Array.from({ length: n }, (_, i) => {
        const year = 2018 + (i % 7);
        const miles = 20_000 + ((i * 7_919) % 110_000);
        const noise = 1 + (((i * 37) % 11) - 5) / 200;
        return { year, miles, trim: "LE", state: "NJ", seller: "dealer", price: Math.round(26_000 * Math.pow(0.92, 2026 - year) * Math.pow(0.97, miles / 10_000) * noise) };
      });
    expect(MIN_LISTINGS).toBe(40);
    const now = new Date(NOW);
    expect(trainPriceModel(obs(39), now)).toBeNull();
    const m = trainPriceModel(obs(40), now);
    expect(m?.n).toBe(40);
  });

  it("a model is used up to 15% tested error, and from 40 listings", () => {
    const m = (n: number, errorPct: number) => ({ ...REFERENCE, n, errorPct });
    expect([modelUsable(m(39, 8)), modelUsable(m(40, 8))]).toEqual([false, true]);
    expect([modelUsable(m(400, 14.99)), modelUsable(m(400, 15)), modelUsable(m(400, 15.01))]).toEqual([true, true, false]);
  });

  it("the model prices up to 10% past the miles it learned from (10,000-140,000: 9,000 to 154,000), not beyond", () => {
    const car = (miles: number) => ({ year: 2020, miles });
    expect(outsideModel(REFERENCE, car(154_000))).toBeNull();
    expect(outsideModel(REFERENCE, car(154_001))).toMatch(/past what it learned from/);
    expect(outsideModel(REFERENCE, car(9_000))).toBeNull();
    expect(outsideModel(REFERENCE, car(8_999))).toMatch(/under what it learned from/);
  });

  it("without a model, a car 25,000+ miles past every other car in the search has no typical price", () => {
    const at = (miles: number) => {
      const cars = [one("v731", 14_000, { miles: 60_000 }), one("v732", 14_200, { miles: 70_000 }), one("v733", 13_000, { miles })];
      const st = apply(arrival(cars.map(ev)));
      const found = [...st.rows.get(SEARCHES.A.id)!.values()].map((r) => foundFrom(r));
      const out = reviewFound(found, SEARCHES.A, { vins: fakeDecode(cars.map((c) => c.car!.vin!)), sightings: [], now: new Date(NOW) });
      return out.find((r) => r.vin === synthVin(733))!.typical;
    };
    // Others span 60,000-70,000: up to 95,000 and down to 35,000 is near enough.
    expect(at(95_000)).not.toBeNull();
    expect(at(95_001)).toBeNull();
    expect(at(35_000)).not.toBeNull();
    expect(at(34_999)).toBeNull();
  });
});

describe("AS-06: monotonic", () => {
  it("a higher fee never lowers a car's cost or improves its label", () => {
    const rank = { great: 0, good: 1, fair: 2, overpay: 3 } as const;
    const others = [one("v741", 14_200), one("v742", 14_400), one("v743", 14_600), one("v744", 14_800)];
    const seen = [0, 400, 800, 1_600].map((amount) => {
      const x = replay([...others, one("v740", 14_000, { fee: { amount, source: "ad" }, feesIncluded: false })].map(ev), { now: NOW });
      const r = rowFor(x, "A", synthVin(740))!;
      return { cost: r.cost, tier: r.tier ? rank[r.tier] : 9 };
    });
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i].cost).toBeGreaterThan(seen[i - 1].cost);
      expect(seen[i].tier).toBeGreaterThanOrEqual(seen[i - 1].tier);
    }
    expect(costOf({ price: 14_000, fee: { amount: 800 } })).toBe(14_800);
  });

  it("a tighter price or miles limit never adds a match", () => {
    const now = new Date(NOW);
    const cars = [13_000, 14_000, 14_999, 15_000, 15_001].flatMap((price) => [40_000, 100_000, 120_000, 120_001].map((miles) => ({ ...one("v750", price).car!, price, miles }) as MarketCar));
    const fit = (maxPrice: number, maxMiles: number) => new Set(cars.filter((c) => matches(c, { ...SEARCHES.A, maxPrice, maxMiles }, now)).map((c) => `${c.price}/${c.miles}`));
    const loose = fit(15_000, 120_000);
    for (const tight of [fit(14_000, 120_000), fit(15_000, 100_000), fit(13_000, 40_000)]) for (const k of tight) expect(loose.has(k)).toBe(true);
    expect(loose.has("15000/120000")).toBe(true);
    expect(loose.has("15001/120000")).toBe(false);
    expect(loose.has("15000/120001")).toBe(false);
  });
});

describe("AS-09: the spreadsheet never holds a formula, whatever a listing says", () => {
  const nasty = ['=HYPERLINK("https://evil.example","x")', "+cmd|' /C calc'!A0", "-2+3", "@SUM(1+1)", "\t=1+1", "line one\n=line two"];

  it("every listing text is an inline string, escaped, with no formula cell", () => {
    const evs = nasty.map((s, i) => ev(one(`v${800 + i}`, 14_000 + i * 100, { dealer: s, trim: s, adText: s })));
    const x = replay(evs, { now: NOW });
    const rows = x.reviewed.A.map((r) => ({ ...r, otd: null, distance: null, message: nasty[0] }));
    const file = writeXlsx(searchWorkbook({ searchName: "=1+1", rows, site: "https://vinverdict.example", state: "NJ", when: new Date(NOW) }));
    const t = new TextDecoder().decode(file);
    expect(t).not.toMatch(/<f[\s>]/);
    expect(t).not.toMatch(/t="(?:str|e)"/);
    // The words are kept, as text.
    expect(t).toContain("=HYPERLINK(&quot;https://evil.example&quot;,&quot;x&quot;)");
    expect(t).toContain("+cmd|' /C calc'!A0");
    // No hyperlink to anything but http(s).
    for (const m of t.matchAll(/Target="([^"]+)" TargetMode="External"/g)) expect(m[1]).toMatch(/^https?:\/\//);
  });

  it("a long text cut to the cell's limit is still well-formed XML (never half an &amp;)", () => {
    const long = `${"a".repeat(31_998)}&b<c>"d`;
    const t = new TextDecoder().decode(writeXlsx([{ name: "S", widths: [10], rows: [[long]] }]));
    const cell = t.match(/<t xml:space="preserve">([^<]*)<\/t>/)![1];
    // Every & starts a whole entity.
    expect(cell).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
    expect(cell.startsWith("a".repeat(31_998))).toBe(true);
  });
});
