/**
 * Patient Buyer (2026-12-27): which offer is worth acting on, what it costs at home, and when waiting is the answer.
 * Every car, price and quote here is made up for the test; the $14,400 and $13,900 example is the brief's own.
 */
import { describe, expect, it } from "vitest";
import { type Reviewed } from "@/lib/searches/review";
import { benchmark, cohortOf } from "./benchmark";
import { addDay, bestSeen, cleanDays, dayOf, fitDays, patience, patienceWords, type Choice, type ChoiceDay } from "./history";
import { beforeTrip, cents, totalOf, tripCost, tripLimit, type Amount } from "./money";
import { advise, costed, inOrder, kindOf, pilotSays, termsQuestion, type Costed } from "./policy";
import { NO_PREFS, parsePrefs, type PatientPrefs } from "./prefs";

const NOW = new Date("2026-12-27T17:00:00Z");
const prefs = (o: Partial<PatientPrefs> = {}): PatientPrefs => ({ ...NO_PREFS, ...o });
let n = 0;
const car = (o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed => {
  const id = ++n;
  const price = o.price ?? 14_000;
  return {
    id, searchId: 1, url: `https://dealer${id}.example/used/${id}`, vin: `TSTVN000000${String(id).padStart(6, "0")}`, price, cost: price, typical: 15_000, below: 15_000 - price, perYear: 10_000,
    flags: [], stop: false, titleRisk: false, maybeSold: false, tier: "good", alsoOn: [], source: "dealer", research: null, track: null, lastSeen: "2026-12-27T12:00:00Z", firstSeen: "2026-12-20T12:00:00Z", prices: [],
    ...o,
    car: { year: 2018, make: "Toyota", model: "Camry", hybrid: true, trim: "LE", miles: 80_000, seller: "dealer", feesIncluded: true, dealer: `Dealer ${id}`, accident: null, titleBranded: false, ...(o.car ?? {}) },
  } as unknown as Reviewed;
};
const line = (label: string, low: number, high = low, status: Amount["status"] = "added"): Amount => ({ label, status, low: cents(low), high: cents(high), from: "test" });
/** A pick with its costs set by hand, so each case is about one thing. */
const pick = (name: string, lines: Amount[], trip: Amount, o: { local?: boolean; r?: Reviewed } = {}): Costed => {
  const r = o.r ?? car();
  return { r, kind: kindOf(r), name, away: o.local ? 20 : 800, local: !!o.local, lines, trip, before: totalOf(lines), home: totalOf([...lines, trip]) };
};
const NEAR = () => pick("Nearby Camry", [line("Asking price", 14_400)], line("Getting it home", 0), { local: true });
const FAR = (trip: number) => pick("Distant Camry", [line("Asking price", 12_000), line("Dealer fee", 600), line("Tax, title and registration", 1_000), line("Independent inspection", 200), line("Tires it needs now", 100)], line("Getting it home", trip));
const say = (c: Costed, picks: Costed[], p = prefs(), bench = null as ReturnType<typeof benchmark>) => advise({ car: c, picks, bench, prefs: p, now: NOW });

describe("the trip can undo the bargain", () => {
  it("$13,900 before the trip against $14,400 nearby: breaks even at $500, saves $300 at $200, loses by $350 at $850", () => {
    const before = totalOf(FAR(0).lines);
    expect(before).toEqual({ low: cents(13_900), high: cents(13_900) });
    expect(tripLimit({ before: before.high!, cap: null, local: cents(14_400), savings: cents(300) })).toEqual({ limit: cents(200), breakEven: cents(500), by: "local" });
    const [near, far] = [NEAR(), FAR(850)];
    const a = say(far, [near, far], prefs({ minSavings: 300 }));
    expect(a.action).toBe("wait");
    expect(a.headline).toBe("The nearby car is $350 cheaper once delivered.");
    expect(a.facts).toBe("$14,750 delivered · nearby equivalent $14,400");
    expect(a.change).toBe("Getting it home for under $500 would make it the cheaper car; $200 or less saves the $300 you ask for.");
  });
  it("at $150 it saves $350 and is worth asking about; at $300 it saves less than he asks for", () => {
    const near = NEAR();
    const [good, thin] = [FAR(150), FAR(300)];
    expect(say(good, [near, good], prefs({ minSavings: 300 }))).toMatchObject({ action: "terms", headline: "$350 less than the next car like it, once both are home." });
    expect(say(thin, [near, thin], prefs({ minSavings: 300 }))).toMatchObject({ action: "wait", headline: "Too close to the nearby car to call." });
  });
  it("a trip that could cost $100 or $700 decides nothing yet", () => {
    const [near, far] = [NEAR(), FAR(0)];
    const open = { ...far, trip: line("Getting it home", 100, 700), home: totalOf([...far.lines, line("Getting it home", 100, 700)]) };
    expect(say(open, [near, open])).toMatchObject({ action: "wait", headline: "Too close to the nearby car to call.", facts: "$14,000 to $14,600 delivered · nearby equivalent $14,400" });
  });
  it("a negative limit rules it out on price before any transport quote", () => {
    const near = pick("Nearby", [line("Asking price", 13_800)], line("Getting it home", 0), { local: true });
    const far = FAR(200);
    expect(say(far, [near, far])).toMatchObject({ action: "wait", headline: "A nearby car like it wins before the trip is even paid for." });
  });
  it("with no nearby car only the budget speaks, and it isn't called a saving", () => {
    expect(tripLimit({ before: cents(13_900), cap: cents(15_000), local: null, savings: cents(300) })).toEqual({ limit: cents(1_100), breakEven: null, by: "cap" });
    const far = FAR(500);
    const a = say(far, [far], prefs({ maxHome: 15_000 }));
    expect(a.action).toBe("wait");
    expect(a.change).toContain("this is a budget, not a saving");
    expect(tripLimit({ before: cents(13_900), cap: null, local: null, savings: 0 })).toEqual({ limit: null, breakEven: null, by: null });
  });
  it("the cap and the local car: the tighter one is the limit; the reserve never changes either", () => {
    expect(tripLimit({ before: cents(13_900), cap: cents(14_000), local: cents(14_400), savings: 0 })).toMatchObject({ limit: cents(100), by: "cap" });
    const [near, far] = [NEAR(), FAR(150)];
    const [a, b] = [say(far, [near, far], prefs()), say(far, [near, far], prefs({ reserve: 5_000 }))];
    expect([a.action, a.headline]).toEqual([b.action, b.headline]);
    expect(b.total).toBe("$14,050, and keep $5,000 in reserve");
  });
});

describe("costs: unknown is unknown, and nothing is added twice", () => {
  const lines = (r: Reviewed, o: Partial<Parameters<typeof beforeTrip>[0]> = {}) => beforeTrip({ price: r.price, car: r.car, charges: 0, readAt: r.lastSeen, state: "NJ", prefs: prefs(), now: NOW, ...o });
  const by = (l: Amount[], label: string) => l.find((x) => x.label === label);
  it("a dealer who states no fee leaves the top open, and that alone stops a confident answer", () => {
    const r = car({ price: 10_000, car: { feesIncluded: null, fee: null } });
    expect(by(lines(r), "Dealer fee")).toMatchObject({ status: "unknown" });
    expect(totalOf(lines(r)).high).toBeNull();
    const c = costed({ r, name: "Car", charges: 0, away: 10, state: "NJ", prefs: prefs(), now: NOW });
    const near = NEAR();
    const a = say(c, [c, near], prefs({ minSavings: 300 }));
    expect(a.action).toBe("wait");
    // The most the fee can be, and it's right: a dollar or two more, stated, and it no longer saves what he asks for.
    const most = Number(/^The dealer fee decides this one: it wins at \$([\d,]+) or less\.$/.exec(a.headline)![1].replace(",", ""));
    const stated = (amount: number) => costed({ r: car({ price: 10_000, car: { feesIncluded: null, fee: { amount, source: "ad" } } }), name: "Car", charges: 0, away: 10, state: "NJ", prefs: prefs(), now: NOW });
    const at = (fee: number) => { const x = stated(fee); return say(x, [x, near], prefs({ minSavings: 300 })).action; };
    expect([at(most), at(most + 2)]).toEqual(["terms", "wait"]);
    // With no other car to beat there's no such figure.
    expect(say(c, [c]).headline).toBe("Dealer fee isn't known, and it decides this one.");
  });
  it("a car that's dearer before its unknown fee is even added isn't waiting on that fee", () => {
    const dear = costed({ r: car({ price: 14_500, car: { feesIncluded: null, fee: null } }), name: "Car", charges: 0, away: 10, state: "NJ", prefs: prefs(), now: NOW });
    expect(say(dear, [dear, NEAR()])).toMatchObject({ action: "wait", headline: expect.stringMatching(/^The nearby car is at least \$[\d,]+ cheaper once both are home\.$/) });
    const close = costed({ r: car({ price: 13_300, car: { feesIncluded: null, fee: null } }), name: "Car", charges: 0, away: 10, state: "NJ", prefs: prefs(), now: NOW });
    expect(say(close, [close, NEAR()]).headline).toBe("Too close to the nearby car to call, even with no dealer fee.");
  });
  it("a fee in the price adds nothing; a stated one is added once; a private seller has none", () => {
    expect(by(lines(car()), "Dealer fee")).toMatchObject({ status: "included", low: 0 });
    // The law of the dealer's state gives a fee nobody stated a top: never zero, and taxed as well.
    const ny = lines(car({ car: { feesIncluded: null, state: "NY" } }));
    expect(by(ny, "Dealer fee")).toMatchObject({ status: "added", low: 0, high: cents(175), from: "Not stated; NY law allows up to $175 (2026 figure)" });
    const plain = by(lines(car()), "Tax, title and registration")!;
    expect(by(ny, "Tax, title and registration")).toMatchObject({ low: plain.low, high: plain.high + Math.round(17_500 * 0.06625) });
    expect(by(lines(car({ car: { feesIncluded: null, state: "GA" } })), "Dealer fee")).toMatchObject({ status: "unknown" });
    expect(by(lines(car({ car: { seller: "private", feesIncluded: null, state: "NY" } })), "Dealer fee")).toBeUndefined();
    const stated = lines(car({ car: { feesIncluded: null, fee: { amount: 499, source: "page" } } }));
    expect(by(stated, "Dealer fee")).toMatchObject({ status: "added", low: cents(499) });
    expect(stated.filter((l) => l.low === cents(499))).toHaveLength(1);
    expect(by(lines(car({ car: { seller: "private", feesIncluded: null } })), "Dealer fee")).toBeUndefined();
  });
  it("New Jersey's tax, title and registration are priced; another state's DMV fees and local tax are said as unknown", () => {
    const nj = by(lines(car()), "Tax, title and registration")!;
    expect(nj.status).toBe("added");
    expect(nj.low).toBeGreaterThan(cents(14_000 * 0.06));
    expect(nj.high).toBeGreaterThanOrEqual(nj.low);
    expect(by(lines(car(), { state: "PA" }), "Title and registration")).toMatchObject({ status: "unknown" });
    // The same car after he moves: worked out again for the new state, never the old total.
    expect(by(lines(car(), { state: "PA" }), "Tax, title and registration")).toBeUndefined();
    expect(by(lines(car(), { state: null }), "Tax, title and registration")).toMatchObject({ status: "unknown", from: "Save your home ZIP" });
  });
  it("one trip line: free nearby, priced from his own quote, and unknown without one", () => {
    expect(tripCost(60, prefs())).toMatchObject({ status: "added", high: 0 });
    expect(tripCost(700, prefs())).toMatchObject({ status: "unknown" });
    expect(tripCost(null, prefs({ perMile: { low: 60, high: 90 } }))).toMatchObject({ status: "unknown" });
    expect(tripCost(1_000, prefs({ perMile: { low: 60, high: 90 }, tripFixed: { low: 100, high: 200 } }))).toMatchObject({ status: "added", low: cents(700), high: cents(1_370) });
  });
  it("an open cost elsewhere: missing where the car is, or its page's extras", () => {
    expect(by(lines(car(), { charges: 995 }), "Required extras")).toMatchObject({ status: "added", low: cents(995) });
  });
});

describe("which car, not which badge", () => {
  const at = (price: number, o: object = {}) => { const r = car({ price, cost: price, car: o }); return pick(String((o as { trim?: string }).trim ?? "LE"), [line("Asking price", price)], line("Getting it home", 0), { local: true, r }); };
  it("a plainer trim that costs less, no older and with no more miles, goes above the luxury one", () => {
    const [xle, le] = [at(14_300, { trim: "XLE" }), at(13_600, { trim: "LE" })];
    const all = [xle, le];
    const out = inOrder(all.map((c) => ({ costed: c, advice: say(c, all) })));
    expect(out.map((x) => x.costed.name)).toEqual(["LE", "XLE"]);
    expect(out[1].advice).toMatchObject({ action: "wait", other: "The LE costs less in all. Its trim is the difference, and you haven't said you'd pay for that." });
  });
  it("even when neither is worth acting on", () => {
    const all = [at(14_300, { trim: "XLE" }), at(13_600, { trim: "LE" })];
    const out = inOrder(all.map((c) => ({ costed: c, advice: say(c, all, prefs({ minSavings: 2_000 })) })));
    expect(out.map((x) => [x.costed.name, x.advice.action])).toEqual([["LE", "wait"], ["XLE", "wait"]]);
  });
  it("more miles don't win by being cheaper: that's a trade-off, so the board's own order stays", () => {
    const [low, high] = [at(14_300, { miles: 60_000 }), at(13_600, { miles: 120_000 })];
    const all = [low, high];
    expect(inOrder(all.map((c) => ({ costed: c, advice: say(c, all) }))).map((x) => x.costed)).toEqual([low, high]);
    expect(say(low, all).facts).toContain("no other car like it");
  });
  it("another model is named as a choice, never ranked as if it were the same car", () => {
    const [camry, accord] = [at(14_300), at(12_500, { make: "Honda", model: "Accord" })];
    const a = say(camry, [camry, accord]);
    expect(a.facts).toContain("no other car like it has passed the checks");
    expect(a.other).toMatch(/^Also passed every check: LE, \$12,500\. A different car/);
  });
});

describe("how unusual the price is", () => {
  const market = (prices: number[], o: object = {}) => prices.map((p) => car({ price: p, cost: p, car: o }));
  const NINE = [13_000, 13_500, 14_000, 14_500, 15_000, 15_500, 16_000, 16_500, 17_000];
  it("the subject, its copies, bait, branded, gas, another generation and private sellers aren't in it", () => {
    const me = car({ price: 13_000, cost: 13_000 });
    const copies = Array.from({ length: 20 }, () => car({ vin: me.vin, price: 13_000 }));
    const wrong = [car({ stop: true }), car({ titleRisk: true }), car({ car: { hybrid: false } }), car({ car: { year: 2017 } }), car({ car: { seller: "private" } }), car({ car: { miles: 140_000 } }), car({ car: { accident: "reported" } })];
    const good = market(NINE);
    expect(cohortOf(me, [me, ...copies, ...wrong, ...good])).toHaveLength(9);
    const other = car();
    // One car on 20 sites is one car.
    expect(cohortOf(me, [...good, ...Array.from({ length: 20 }, () => car({ vin: other.vin }))])).toHaveLength(10);
  });
  it("a plain median, how many ask as little, and what it can't see", () => {
    const b = benchmark(car({ price: 13_000, cost: 13_000 }), market(NINE))!;
    expect(b).toMatchObject({ n: 9, median: 15_000, under: 2_000, cheaper: 1, sellers: 9, solid: true });
    expect(b.blind).toContain("condition");
    expect(b.blind.join()).toContain("the accident history of 9");
  });
  it("too few cars says nothing; one seller's lot or a model that disagrees makes it weak", () => {
    expect(benchmark(car(), market(NINE.slice(0, 7)))).toBeNull();
    expect(benchmark(car(), market(NINE, { dealer: "One Lot" }))).toMatchObject({ solid: false, doubts: ["one seller has too many of them"] });
    expect(benchmark(car({ typical: 18_000 }), market(NINE))).toMatchObject({ solid: false, doubts: ["the price model says $18,000"] });
  });
  it("fees with fees: cars whose fees are unknown never set a price that includes them", () => {
    const bare = market([9_000, 9_100, 9_200], { feesIncluded: null, fee: null });
    expect(benchmark(car(), [...market(NINE), ...bare])).toMatchObject({ n: 9, withFees: true });
    expect(benchmark(car({ car: { feesIncluded: null, fee: null } }), [...market(NINE), ...bare])).toMatchObject({ n: 12, withFees: false });
  });
  it("a strong price with no car to compare delivered costs with is worth asking about; a weak comparison isn't", () => {
    const r = car({ price: 12_500, cost: 12_500 });
    const c = pick("Car", [line("Asking price", 12_500)], line("Getting it home", 0), { local: true, r });
    expect(say(c, [c], prefs(), benchmark(r, market(NINE)))).toMatchObject({ action: "terms", headline: "$2,500 under the middle of 9 cars like it." });
    expect(say(c, [c], prefs(), benchmark(r, market(NINE, { dealer: "One Lot" }))).action).toBe("wait");
    expect(say(c, [c]).action).toBe("wait");
  });
  it("the pilot needs 100 cars and the best 5%, and only says so to the log", () => {
    const many = market(Array.from({ length: 110 }, (_, i) => 14_000 + i * 20));
    const cheap = car({ price: 12_000, cost: 12_000 });
    expect(pilotSays(benchmark(cheap, many))).toBe(true);
    expect(pilotSays(benchmark(cheap, many.slice(0, 90)))).toBe(false);
    expect(pilotSays(benchmark(car({ price: 14_900, cost: 14_900 }), many))).toBe(false);
  });
});

describe("a quote he saved", () => {
  const quoted = (at: string, o: object = {}) => car({ track: { status: "replied", quote: 13_000, note: "", at, ...o } as Reviewed["track"] });
  const c = (r: Reviewed) => pick("Quoted", [line("Asking price", 12_000), line("Dealer fee", 0, 0, "unknown")], line("Getting it home", 0), { local: true, r });
  it("recent and still ahead: have it inspected, and pay nothing first", () => {
    const x = c(quoted("2026-12-26T12:00:00Z"));
    const a = say(x, [x, NEAR()]);
    expect(a).toMatchObject({ action: "inspect", headline: "$1,400 less than the next car like it, once both are home." });
    expect(a.change).toContain("Pay nothing before both");
    expect(JSON.stringify(a)).not.toMatch(/\bbuy it\b|deposit/i);
  });
  it("over a week old, or without a VIN, it isn't today's price", () => {
    const [old, bare] = [c(quoted("2026-12-18T12:00:00Z")), c({ ...quoted("2026-12-26T12:00:00Z"), vin: null } as Reviewed)];
    expect(say(old, [old, NEAR()]).action).toBe("wait");
    expect(say(bare, [bare, NEAR()]).action).toBe("wait");
  });
  it("the same offer at a higher quote (financing dropped, say) goes back to waiting", () => {
    const x = c(quoted("2026-12-26T12:00:00Z", { quote: 14_600 }));
    expect(say(x, [x, NEAR()]).action).toBe("wait");
  });
  it("one question, for his ZIP and this VIN, that claims nothing", () => {
    const q = termsQuestion({ name: "2018 Toyota Camry", vin: "TSTVN000000000001", zip: "08540", seller: "dealer" });
    for (const w of ["still available", "itemized out-the-door price for ZIP 08540", "conditions", "independent inspection", "TSTVN000000000001"]) expect(q).toContain(w);
    expect(q.match(/\?/g)).toHaveLength(1);
    expect(termsQuestion({ name: "car", vin: null, zip: null, seller: "private" })).toContain("title in your name");
  });
});

describe("settings", () => {
  it("empty stays empty, and a wrong amount is refused rather than guessed", () => {
    expect(parsePrefs({})).toEqual(NO_PREFS);
    expect(parsePrefs({ maxHome: "$17,000", perMile: { low: 60, high: 90 }, values: ["heated seats", "<b>x"] })).toMatchObject({ maxHome: 17_000, perMile: { low: 60, high: 90 }, reserve: null, values: ["heated seats", "bx"] });
    for (const bad of [null, [], "x", { maxHome: "lots" }, { perMile: { low: 90, high: 60 } }, { maxHome: -5 }]) expect(parsePrefs(bad)).toBeNull();
  });
  it("his years and miles say how far it'd go, and guess no resale value", () => {
    const c0 = NEAR();
    expect(say(c0, [c0], prefs({ keepYears: 6, milesPerYear: 12_000 })).later).toBe("After your 6 years at 12,000 miles it would have about 152,000 miles. What it would sell for then isn't known.");
    expect(say(c0, [c0]).later).toBeNull();
  });
});

describe("what waiting has shown", () => {
  const KIND = "toyota camry hybrid 2018";
  const day = (back: number) => dayOf(new Date(NOW.getTime() - back * 86_400_000));
  const offer = (k: string, p: number, back = 0, o: Partial<Choice> = {}): Choice => ({ k, c: KIND, p, t: 15_000, a: new Date(NOW.getTime() - back * 86_400_000).toISOString(), f: new Date(NOW.getTime() - (back + 1) * 86_400_000).toISOString(), ...o });
  const log = (days: number, offers: (back: number) => Choice[], refused: (back: number) => number = () => 0): ChoiceDay[] =>
    Array.from({ length: days }, (_, i) => days - 1 - i).map((back) => ({ day: day(back), pages: 100, refused: refused(back), offers: offers(back), missed: 0 }));
  const me = { k: "ME", c: KIND, p: 13_000, t: 15_000 };

  it("21 days, or 30 with too few offers, is not enough to say", () => {
    expect(patienceWords(log(21, (b) => [offer(`V${b}`, 14_000, b)]), me, NOW)).toMatch(/^Not enough history yet .*\(21 of the last 30 days searched\)/);
    expect(patience(log(30, (b) => (b % 5 ? [] : [offer(`V${b}`, 14_000, b)])), me, NOW, 30).asGood).toBeNull();
    expect(patienceWords([], me, NOW)).toContain("0 of the last 30 days");
  });
  it("counts each car once, against its own day's prices", () => {
    // A cheaper day for everyone (a typical price of 13,000) doesn't make 12,600 as good as 13,000 against 15,000.
    const l = log(40, (b) => [offer(`V${b % 15}`, b % 15 === 3 ? 12_500 : 14_500, b), offer("SOFT", 12_600, b, { t: 13_000 })]);
    const p = patience(l, me, NOW, 30);
    expect(p.asGood).toEqual({ n: 1, of: 16 });
  });
  it("a day the sites refused is unknown, never a day without bargains", () => {
    const l = log(30, (b) => [offer(`V${b}`, 14_500, b)], (b) => (b < 10 ? 80 : 0));
    expect(patience(l, me, NOW, 30)).toMatchObject({ covered: 20, asGood: null });
  });
  it("separate 30-day waits only, each finished: whether a clearly better one came", () => {
    const l = log(120, (b) => [offer(`BASE${Math.floor(b / 40)}`, 14_500, b), ...(b === 100 ? [offer("GEM", 12_000, b)] : [])]);
    expect(patience(l, me, NOW).better).toEqual({ n: 1, of: 3 });
    expect(patience(log(60, (b) => [offer(`X${b}`, 14_500, b)]), me, NOW).better).toBeNull();
  });
  it("the same car read again, or relisted, is one choice as it first stood; a lower price moves it", () => {
    let l = addDay([], new Date(NOW.getTime() - 86_400_000), { pages: 50, refused: 0, offers: [offer("V", 14_000, 1)], missed: 0 });
    l = addDay(l, NOW, { pages: 50, refused: 0, offers: [offer("V", 14_000, 0)], missed: 1 });
    l = addDay(l, NOW, { pages: 20, refused: 5, offers: [offer("V", 14_000, 0)], missed: 1 });
    expect(l).toHaveLength(2);
    expect(l[1]).toMatchObject({ pages: 70, refused: 5, missed: 1, offers: [{ k: "V", a: l[0].offers[0].a }] });
    const cut = addDay(l, new Date(NOW.getTime() + 86_400_000), { pages: 50, refused: 0, offers: [offer("V", 13_000, 0)], missed: 0 });
    expect(cut[2].offers[0]).toMatchObject({ p: 13_000, a: l[0].offers[0].a });
    expect(bestSeen(cut)).toMatchObject({ k: "V", p: 13_000 });
  });
  it("what the PC sends back is checked, and trimmed by whole days", () => {
    const l = log(3, (b) => [offer(`V${b}`, 14_000, b)]);
    expect(cleanDays(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(cleanDays([{ day: "yesterday" }, null, { day: day(0), pages: -4, offers: [{ k: "<script>", c: KIND, p: 1, t: 1, a: "x", f: "y" }] }])).toEqual([{ day: day(0), pages: 0, refused: 0, offers: [], missed: 0 }]);
    const big = fitDays(log(120, (b) => Array.from({ length: 20 }, (_, i) => offer(`V${b}x${i}`, 14_000, b))));
    expect(JSON.stringify(big).length).toBeLessThanOrEqual(24_000);
    expect(big.at(-1)!.offers).toHaveLength(20);
    expect(big.at(-1)!.day).toBe(day(0));
  });
});
