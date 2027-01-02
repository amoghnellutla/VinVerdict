/** "Have a look" (2026-12-30): where each car goes, what its row says, and that no price or status is borrowed. Every car here is made up. */
import { describe, expect, it } from "vitest";
import { readPage } from "@/lib/buyer-report/page";
import { markedPending, PENDING_TEXT } from "./ad-words";
import { decideAll, type Grouped } from "./best";
import { deepTurns } from "./deep-plan";
import type { DeepShown } from "./deep-result";
import { deepOk } from "./fixtures/deep-ok";
import { classifyListingPage, cleanLedger, ledgerOf, listedKey, nextEntry, type ListedEntry } from "./listed";
import { recheckPlan } from "./listed-plan";
import { emptyBest, lookView, type LookInput } from "./look";
import { exactListing, placeOf } from "./place";
import { pageAsk } from "./page-ask";
import { obs } from "./replay/fixtures";
import { apply, arrival, at, base, fakeDecode, REFERENCE, SEARCHES, synthVin, type Obs } from "./replay/harness";
import { reviewFound, type Reviewed } from "./review";
import { foundFrom } from "./store";

const NOW = new Date(at("09:00"));
const url = (n: number, site = "dealer") => `https://www.${site}.example.com/inventory/${synthVin(n)}`;
/** A dated record of its title, and nothing about accidents: on its own this was enough for "Have a look" until 2027-01-01. */
const titled = { title: "clean" as const, provider: "Carfax" as const, asOf: "2026-12-14", channel: "history-section" as const };
const car = (n: number, o: Partial<Obs["car"]> = {}, more: Partial<Obs> = {}): Obs =>
  base({ id: `L${n}-${more.source ?? "dealer"}`, url: url(n), source: "dealer", price: 15_000, observed: at("08:30"), car: { vin: synthVin(n), miles: 90_000 + n, feesIncluded: true, cleanTitle: null, accident: null, history: titled as never, ...o } as Obs["car"], ...more });
const review = (xs: Obs[], now = NOW): Reviewed[] => {
  // Stored under the search's own limit, then asking what the test says: his limit isn't what these tests are about.
  const asks = new Map(xs.map((x) => [x.url, x.price]));
  const found = [...apply(arrival(xs.map((x) => obs({ ...x, price: Math.min(x.price, 15_000) })))).rows.get(1)!.values()].map(foundFrom).map((f) => ({ ...f, price: asks.get(f.url)!, car: { ...f.car, price: asks.get(f.url)! }, prices: [{ p: asks.get(f.url)!, at: f.firstSeen }] }) as typeof f);
  return reviewFound(found, { ...SEARCHES.A, maxPrice: 40_000 }, { vins: fakeDecode(found.map((f) => f.vin!).filter(Boolean)), sightings: [], now, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} })
    // The reference prices know no top quarter: anything over $20,000 is said to be in it.
    .map((r) => (r.price > 20_000 ? { ...r, tier: "overpay" as const } : r));
};
/** The same record also says no accidents were reported. */
const clean = { ...titled, accidents: 0 };
const good = (n: number, o: Partial<Obs["car"]> = {}, more: Partial<Obs> = {}) => car(n, { history: clean as never, ...o }, more);
const checked = (o: Partial<DeepShown> = {}) => (r: Reviewed) => deepOk(r, NOW, o);
/** Everything but the paid price check, which runs last: so the car isn't a pick, and nothing about it is missing. */
const almost = (o: Partial<DeepShown> = {}) => (r: Reviewed) => deepOk(r, NOW, { priced: false, done: { ...deepOk(r, NOW).done!, priced: false }, ...o });
const decided = (xs: Obs[], deep: ((r: Reviewed) => DeepShown | undefined) | undefined = checked(), now = NOW): Grouped[] => decideAll([{ search: { id: 1, name: "A" }, reviewed: review(xs, now) }], deep, { now });
const view = (d: Grouped[], o: Partial<LookInput> = {}) => lookView({ decided: d, now: NOW, where: () => ({ place: "Raleigh, NC", away: 420, home: null }), ...o });
const at_ = (d: Grouped[], now = NOW) => d.map((x) => placeOf(x, now).section);

describe("where a car goes", () => {
  it("a deep-checked car with no accidents reported, its title on record and a fair price is worth a look, and never a pick for it", () => {
    const d = decided([good(301)], almost());
    expect(d[0].r.tier).toBe("fair");
    expect(d[0].decision.outcome).not.toBe("best");
    expect(at_(d)).toEqual(["look"]);
    expect(placeOf(d[0], NOW)).toMatchObject({ group: null, needs: [{ code: "price-check" }] });
  });
  it("the same car with its accident history unknown isn't: it's listed as unconfirmed, still investigated (was \"look\" until 2027-01-01)", () => {
    const d = decided([car(301)]);
    expect(placeOf(d[0], NOW)).toMatchObject({ section: "investigating", group: "unconfirmed", needs: [{ code: "accidents-open", text: "Accident history unconfirmed" }] });
  });
  it("the same car: not checked yet, only the seller's word, a fee not said, or too dear", () => {
    expect(at_(decided([car(301)], () => undefined))).toEqual(["investigating"]);
    expect(at_(decided([car(301, { history: undefined, cleanTitle: true } as never, { source: "autotrader" })]))).toEqual(["investigating"]);
    expect(at_(decided([car(301, { feesIncluded: null })]))).toEqual(["investigating"]);
    expect(at_(decided([car(301, {}, { price: 23_500 })]))).toEqual(["waiting"]);
  });
  it("a deep check that never read its page, or read another car there, hasn't checked it", () => {
    for (const done of [{ pageRead: false }, { pageAgrees: false }, { vinDecoded: false }, { milesAgree: false }]) {
      expect(at_(decided([car(301)], (r) => deepOk(r, NOW, { done: { ...deepOk(r, NOW).done!, ...done } })))).toEqual(["investigating"]);
    }
  });
  it("known bad news leaves it out of both lists, whatever the price", () => {
    expect(at_(decided([car(301, { history: { ...titled, accidents: 1 } as never })]))).toEqual(["excluded"]);
    expect(at_(decided([car(301, { history: { ...titled, detail: { previousOwners: 4 } } as never })]))).toEqual(["excluded"]);
    expect(at_(decided([car(301, { history: { ...titled, detail: { auctions: [{ date: "2024-01-01", sold: true }] } } as never })]))).toEqual(["excluded"]);
    // Four owners in all can be three before the seller.
    expect(at_(decided([car(301, { history: { ...clean, detail: { totalOwners: 4 } } as never })], almost()))).toEqual(["look"]);
  });
  it("\"don't buy it as listed\" holds a car for bad news, and only sorts it when it was about the money", () => {
    const said = (because?: "price" | "better-car") => decided([good(301)], checked({ report: { call: "not-as-listed", saved: true, ...(because ? { because } : {}) } }));
    expect(at_(said())).toEqual(["investigating"]);
    expect(at_(said("price"))).toEqual(["waiting"]);
    expect(at_(said("better-car"))).toEqual(["look"]);
  });
  it("a price a day old isn't today's: a page that shows the same price renews it, one that shows another doesn't", () => {
    const [x] = decided([good(301)], almost());
    const later = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
    expect(placeOf(x, later(30)).section).toBe("investigating");
    const open = { ...x, r: { ...x.r, stillAt: later(28).toISOString() } };
    expect(placeOf(open, later(30)).section).toBe("investigating");
    const asks = (price: number) => placeOf({ ...open, r: { ...open.r, pageAsk: { price, at: later(28).toISOString() } } }, later(30));
    expect(asks(x.r.price).section).toBe("look");
    expect(asks(x.r.price + 500)).toMatchObject({ section: "investigating", group: "pending" });
    expect(asks(x.r.price + 500).needs[0].code).toBe("not-confirmed");
  });
  it("a price read this morning isn't today's once its own page shows another", () => {
    const [x] = decided([car(301)]);
    const p = placeOf({ ...x, r: { ...x.r, pageAsk: { price: x.r.price - 700, at: NOW.toISOString() } } }, NOW);
    expect(p).toMatchObject({ section: "investigating" });
    expect(p.needs[0].code).toBe("not-confirmed");
    expect(p.needs[0].text).toContain("$14,300");
  });
  it("a car the searches lost sight of keeps every doubt about it, even when its page shows it's still for sale", () => {
    const lost = (o: Partial<Reviewed>) => {
      const [r] = review([good(301)]).map((y) => ({ ...y, maybeSold: true, stillAt: NOW.toISOString(), ...o }));
      const [x] = decideAll([{ search: { id: 1, name: "A" }, reviewed: [r] }], almost(), { now: NOW });
      expect(x.decision.code).toBe("not-confirmed");
      // Held, and in neither small group: a doubt about the car isn't a missing piece.
      if (placeOf(x, NOW).section === "investigating" && !o.titleRisk) expect(placeOf(x, NOW).group).toBeNull();
      return placeOf(x, NOW).section;
    };
    expect(lost({})).toBe("look");
    expect(lost({ titleRisk: true })).toBe("investigating");
    expect(lost({ research: { verdict: "damage", headline: "Photos of it damaged at an auction" } as never })).toBe("investigating");
    expect(lost({ stop: true, flags: [...review([car(301)])[0].flags, { level: "stop", text: "A serious warning" }] as never })).toBe("excluded");
    expect(lost({ track: { status: "passed", quote: null, note: "", at: NOW.toISOString() } })).toBe("excluded");
  });
  it("only an address that names the car", () => {
    for (const u of ["https://d.example.com/", "https://d.example.com/used-cars/", "https://d.example.com/inventory", "javascript:alert(1)", "https://me:pw@d.example.com/car/1", "not a link"]) expect(exactListing(u), u).toBe(false);
    for (const u of [url(1), "https://d.example.com/used-cars/2015-toyota-camry-1234", "https://d.example.com/inventory?vin=4T1BF1FK5HU123456", "https://d.example.com/details.aspx?id=88123"]) expect(exactListing(u), u).toBe(true);
  });
});

describe("the rows", () => {
  it("none for Best and seven fair cars: all seven there, and no winner made up", () => {
    const v = view(decided([1, 2, 3, 4, 5, 6, 7].map((n) => good(310 + n)), almost()));
    expect(v.counts).toEqual({ best: 0, look: 7, waiting: 0, investigating: 0, excluded: 0 });
    expect(v.rows.map((r) => r.section)).toEqual(Array(7).fill("look"));
    expect(new Set(v.rows.map((r) => r.url)).size).toBe(7);
    expect(emptyBest(v)).toBe("No verified bargains yet. 7 cars with no accidents reported are worth comparing below.");
    expect(JSON.stringify(v.rows)).not.toMatch(/great deal|good deal|bargain/i);
    expect(v.rows[0].words.map((w) => w.text)).toEqual(["No accidents reported", "Title documented", "Fair price"]);
    expect(v.rows[0].answers.map((a) => a.q)).toEqual(["Why it stands out", "Why it missed Best", "What's on record", "Why this order?", "What happens next"]);
  });
  it("the closed row says the most important open question; what a photo may show is on the open one", () => {
    const row = view(decided([car(301)], checked({ photoSigns: { hold: [], look: ["Possible dent, photo 2"] } }))).rows[0];
    expect(row.words[0]).toEqual({ text: "History unconfirmed", tone: "warn" });
    expect(row.answers[1].a).toContain("Accident history unconfirmed. Possible dent, photo 2.");
    // With a clean report and too few cars to compare: what's missing is on the closed row, not the guess from a photo.
    const [x] = decided([good(302)], almost({ photoSigns: { hold: [], look: ["Possible dent, photo 2"] } }));
    const waits = view([{ ...x, r: { ...x.r, tier: null, typical: null, below: null } }]).rows[0];
    expect(waits.group).toBe("pending");
    expect(waits.words[1].text).toBe("Price uncertain: too few similar cars");
  });
  it("one car from two sellers is one row; each offer keeps its own price and address", () => {
    const d = decided([car(301), car(301, {}, { url: url(301, "other"), source: "other", price: 15_100 })]);
    const v = view(d);
    expect(v.rows).toHaveLength(1);
    expect(Object.values(v.counts).reduce((a, b) => a + b)).toBe(1);
    const all = [{ url: v.rows[0].url, money: v.rows[0].total }, ...v.rows[0].others.map((o) => ({ url: o.url, money: o.money }))];
    expect(all).toEqual(expect.arrayContaining([{ url: url(301), money: "$15,000" }, { url: url(301, "other"), money: "$15,100" }]));
  });
  it("two sellers far apart on one VIN is a question for them: one car, held, in neither small group", () => {
    const v = view(decided([good(301), good(301, {}, { url: url(301, "other"), source: "other", price: 16_400 })], almost()));
    expect(v.counts).toMatchObject({ look: 0, investigating: 1 });
    expect([v.rows.length, v.groups.pending, v.groups.unconfirmed, v.records.length]).toEqual([0, 0, 0, 1]);
    expect(v.records[0].where).toBe("Held: records disagree");
  });
  it("a car without a dated accident report comes after one with it", () => {
    const v = view(decided([car(301), good(302)], almost()));
    expect(v.rows.map((r) => [r.key, r.cleanHistory])).toEqual([[synthVin(302), true], [synthVin(301), false]]);
  });
  it("the ones to wait for go by how far they are from their target; one without a target says why, and comes last", () => {
    const d = decided([car(301, {}, { price: 23_500 }), car(302, {}, { price: 23_600 }), car(303, {}, { price: 23_700 })]);
    const v = view(d, { target: (x) => (x.r.price === 23_500 ? { withheld: "too few similar cars" } : { price: x.r.price === 23_600 ? 16_000 : 18_000, drop: 1, text: "Price would need to fall" }) });
    expect(v.rows.map((r) => r.price)).toEqual([23_700, 23_600, 23_500]);
    expect(v.rows[2].target).toBeNull();
    expect(v.rows[2].answers[1].a).toContain("No target price: too few similar cars.");
  });
  it("a target is asked for only when a car asks too much, the nearest to passing first", () => {
    const asked: number[] = [];
    const target = (x: Grouped) => { asked.push(x.r.price); return { withheld: "only the nearest are worked out" }; };
    view(decided([car(301), car(302, { feesIncluded: null }), car(303, { history: { ...titled, accidents: 2 } as never })]), { target });
    expect(asked).toEqual([]);
    const d = decided([car(301, {}, { price: 23_700 }), car(302, {}, { price: 23_500 }), car(303, {}, { price: 23_600 })]).map((x) => ({ ...x, r: { ...x.r, cuts: [14_000, 18_000] } }));
    const v = view(d, { target });
    expect(asked).toEqual([23_500, 23_600, 23_700]);
    expect(v.rows.every((r) => r.target === null && r.answers[1].a.includes("No target price: only the nearest are worked out."))).toBe(true);
  });
  it("counts each car once by its first reason, and keeps the reason of a car that may leave the page", () => {
    const v = view(decided([car(301), car(302, { feesIncluded: null }), car(303, { history: undefined } as never), car(304, { history: { ...titled, accidents: 2 } as never })]));
    expect(v.blockers.reduce((a, b) => a + b.n, 0)).toBe(v.counts.investigating + v.counts.excluded);
    expect(v.left[synthVin(304)]).toMatch(/accident/i);
    expect(v.left[synthVin(301)]).toBeUndefined();
    expect(v.groups).toMatchObject({ unconfirmed: 3, pending: 0 });
  });
  it("the price alone is never given as what's open about a car", () => {
    const row = view(decided([car(301, { history: { ...titled, accidents: 0 } as never })], checked({ open: ["Asking $15,000", "Asking $15,000 + $499 dealer fee"], priced: false, done: { ...deepOk(decided([car(301)])[0].r, NOW).done!, priced: false } }))).rows[0];
    expect(row.section).toBe("look");
    expect(row.answers[1].a).toContain("Its full price check hasn't run.");
    expect(JSON.stringify(row.answers)).not.toContain("Asking $15,000");
  });
  it("what happens next is what VinVerdict does by itself, not a chore: his steps come only when nothing else is left", () => {
    const d = decided([car(301)]).map((x) => ({ ...x, decision: { ...x.decision, gates: [{ id: "title" as const, state: "pass" as const, text: "Clean title on record", next: null, ids: [] }, { id: "recalls" as const, state: "pending" as const, text: "No dated recall check", next: "Look its VIN up at nhtsa.gov/recalls and paste the result on this car's report page", ids: [] }] } }));
    const next = view(d as never).rows[0].answers.at(-1)!.a;
    expect(next).toContain("Every search looks for a dated report.");
    expect(next).not.toContain("Look its VIN up");
    // A verified one has no step of his own to take, so a chore would be seen at once.
    const sure = view(decided([good(302)], almost()).map((x) => ({ ...x, decision: { ...x.decision, gates: [{ id: "recalls" as const, state: "pending" as const, text: "No dated recall check", next: "Look its VIN up at nhtsa.gov/recalls and paste the result", ids: [] }] } })) as never).rows[0];
    expect(sure).toMatchObject({ section: "look" });
    expect(sure.answers.at(-1)!.a).toBe("A later search runs it.");
  });
  it("a watched car says what changed since, and nothing about it changes its place", () => {
    const [x] = decided([car(301)]);
    const eye = { ...x, r: { ...x.r, track: { status: null, quote: null, note: "", at: at("08:00"), watch: { at: at("08:00"), price: 15_500 } } } };
    const v = view([eye]);
    expect(v.rows[0].watch?.text).toMatch(/\$500 lower now$/);
    expect({ ...v.rows[0], watch: null, rev: "" }).toEqual({ ...view([x]).rows[0], watch: null, rev: "" });
  });
});

describe("a car with its title on record gets its check, at an ordinary price too", () => {
  const board = review([car(301), car(302, { history: undefined } as never), car(303, {}, { price: 23_500 })]);
  const plan = (o = {}) => deepTurns({ board, run: [], done: new Map(), answers: [], paid: false, now: NOW, ...o });
  it("the fairly priced one first, the dear one behind the other cars in line", () => {
    const t = plan();
    expect(t.map((x) => [x.r.id, x.why])).toEqual([[board[0].id, "titled"], [board[1].id, expect.any(String)], [board[2].id, "titled"]]);
    expect(t.every((x) => x.free)).toBe(true);
  });
  it("once checked it isn't asked for again", () => {
    expect(plan({ answers: [deepOk(board[0], NOW)], done: new Map() }).map((x) => x.r.id)).toEqual([board[1].id, board[2].id]);
  });
  it("its page is opened again once its price is most of a day old, and not before", () => {
    const later = new Date(NOW.getTime() + 21 * 3_600_000);
    const at2 = (now: Date, seen: ListedEntry[] = []) => recheckPlan([{ search: { id: 1, name: "A" }, reviewed: review([car(301)], now) }], ledgerOf([seen]), 6, now);
    expect(at2(NOW)).toEqual([]);
    expect(at2(later)).toMatchObject([{ url: url(301), read: "page", search: 1 }]);
    const e: ListedEntry = { key: listedKey(url(301)), url: url(301), state: "unknown", at: NOW.toISOString(), misses: 1 };
    expect(at2(later, [e])).toEqual([]);
  });
});

describe("nothing here makes a pick", () => {
  it("the board's own picks are the same cars whether or not the rest is looked at", () => {
    const d = decided([car(301), car(302, { history: { ...titled, accidents: 0 } as never }), car(303, {}, { price: 23_500 })]);
    const before = JSON.stringify(d);
    const v = view(d);
    expect(JSON.stringify(d)).toBe(before);
    expect(v.counts.best).toBe(d.filter((x) => x.decision.outcome === "best").length);
    expect(v.rows.some((r) => r.key === synthVin(302))).toBe(false);
  });
  it("what VinVerdict does next is its own work, not a list of errands", () => {
    const a = view(decided([good(301, { feesIncluded: null })], almost())).rows[0].answers.at(-1)!.a;
    expect(a).not.toMatch(/\bAsk\b/);
    expect(a).toContain("Its page is read again for it.");
    // Something to settle with the seller is said as a reason it missed, not handed to him while there's work VinVerdict does itself.
    const open = view(decided([good(301)], checked({ open: ["Asking $15,000: high for cars like it"] }))).rows[0].answers;
    expect(open[1].a).toMatch(/Asking \$15,000/);
    expect(open.at(-1)!.a).not.toMatch(/Ask/);
  });
  it("a title only the seller vouches for is counted apart and never called documented", () => {
    const v = view(decided([car(301, { history: undefined, cleanTitle: true } as never, { source: "autotrader" })]));
    expect(v.saidClean).toBe(1);
    expect(v.counts.look).toBe(0);
    expect(v.rows.map((r) => [r.group, r.titled, r.cleanHistory])).toEqual([["unconfirmed", false, false]]);
    expect(JSON.stringify(v.rows[0])).not.toMatch(/Title documented|No accidents reported/);
  });
  it("a car with no address of its own stays in research", () => {
    const [x] = decided([car(301)]);
    expect(placeOf({ ...x, r: { ...x.r, url: "https://www.dealer.example.com/used-cars/" } }, NOW)).toMatchObject({ section: "investigating", group: null });
    expect(placeOf({ ...x, r: { ...x.r, url: "https://www.dealer.example.com/used-cars/" } }, NOW).needs[0].code).toBe("link");
  });
});

describe("what a page opened again shows", () => {
  const page = (main: string, more: object = {}) => ({ url: url(301), status: 200, final: url(301), title: "2020 Toyota Camry Hybrid", h1: "2020 Toyota Camry Hybrid LE", main, n: main.length, expect: { year: 2020, model: "Camry", vin: synthVin(301) }, ...more });
  const ad = (price: string) => `2020 Toyota Camry Hybrid LE\n${price}\n64,000 miles\nVIN: ${synthVin(301)}\nSold by Brookfield Motors\nTrenton, NJ`;
  it("its price is read only from a page that is one car's, with a price on it", () => {
    expect(pageAsk(page(ad("$15,000")))).toBe(15_000);
    expect(pageAsk(page(ad("Call for price")))).toBeNull();
    expect(pageAsk(page(ad("$249/mo")))).toBeNull();
    expect(pageAsk(page("", { error: "timeout" }))).toBeNull();
    expect(pageAsk(page(""))).toBeNull();
    expect(pageAsk(page(ad("$15,000"), { expect: { year: 2020, model: "Camry", vin: synthVin(302) } }))).toBeNull();
    expect(pageAsk(page(ad("$15,000"), { expect: null }))).toBeNull();
    for (const p of ["$15,000 with $2,000 down", "$15,000 with approved credit"]) expect(pageAsk(page(ad(p))), p).toBeNull();
    expect(pageAsk(page(ad("$15,000\n$249/mo with approved credit")))).toBe(15_000);
    expect(pageAsk(page(`${ad("$15,000")}\nPrice requires financing with the dealer`))).toBeNull();
    expect(pageAsk(page(`${ad("Call for price")}\nSimilar vehicles\n2020 Toyota Camry Hybrid LE\n$15,900\n61,000 miles`))).toBeNull();
  });
  it("a car its own page stamps as sold is gone, price or not; another car's stamp, or a menu's word, says nothing", () => {
    const own = synthVin(301), other = synthVin(302);
    const at = (main: string, vin: string | null = own) => classifyListingPage({ ...page(main), expect: { year: 2020, model: "Camry", vin } }).state;
    const details = (stamp: string) => `2020 Toyota Camry Hybrid LE\nTitle:\nClear\nVIN:\n${own}\nCARFAX:\nBuyback Guarantee\n${stamp}\nSale Price:\n$8,789`;
    for (const s of ["* SOLD! *", "SOLD", "Sold!"]) expect(at(details(s)), s).toBe("gone");
    expect(at(details("* SOLD! *"), null)).toBe("gone");
    for (const s of ["Sold", "Sold as is", "SOLD BY OWNER"]) expect(at(details(s)), s).toBe("listed");
    expect(at(`${details("In stock")}\nSimilar cars\n2019 Toyota Camry\nSOLD\nVIN: ${other}`)).toBe("listed");
    expect(at(`${details("In stock")}\nVIN: ${other}\nSOLD!`)).toBe("listed");
    for (const s of ["You may like\n2019 Honda Accord\nSOLD", "Featured vehicles\nSOLD\n2019 Honda Accord", "SOLD\n2019 Honda Accord", "SOLD\nBY\nBrookfield Motors"]) expect(at(details(s)), s).toBe("listed");
    expect(at(`ALL\nAVAILABLE\nSOLD\n${details("In stock")}`)).toBe("listed");
  });
  it("a listing that was taken down and is back stays known as one, through a failed read and the PC's copy", () => {
    const t = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();
    const gone = nextEntry(null, url(301), { state: "gone", signal: "sold" }, t(0));
    const back = nextEntry(gone, url(301), { state: "listed" }, t(5), 15_000);
    expect(back).toMatchObject({ state: "listed", backAt: t(5), price: 15_000 });
    const failed = nextEntry(back, url(301), { state: "unknown", why: "timeout" }, t(9));
    expect(failed).toMatchObject({ backAt: t(5), price: 15_000, listedAt: t(5) });
    expect(cleanLedger(JSON.parse(JSON.stringify([failed])))[0]).toMatchObject({ backAt: t(5), price: 15_000 });
    expect(nextEntry(failed, url(301), { state: "listed" }, t(12))).toMatchObject({ backAt: t(5) });
    expect(cleanLedger([{ ...back, price: -5, backAt: "soon" }])[0]).not.toHaveProperty("price");
  });
  it("only a price that agrees renews this offer's, and it never replaces it", () => {
    const u = url(301), e = nextEntry(null, u, { state: "listed" }, NOW.toISOString(), 14_000);
    const [r] = reviewFound(review([car(301)]).map((x) => ({ id: x.id, searchId: 1, url: x.url, source: x.source, car: x.car, price: x.price, vin: x.vin ?? null, prices: x.prices, firstSeen: x.firstSeen, lastSeen: x.lastSeen, track: null })), { ...SEARCHES.A, maxPrice: 40_000 }, { vins: fakeDecode([synthVin(301)]), sightings: [], now: NOW, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, listed: ledgerOf([[e]]) });
    expect(r.price).toBe(15_000);
    expect(r.pageAsk).toEqual({ price: 14_000, at: NOW.toISOString() });
  });
});

describe("what a row says about money", () => {
  const row = (o: Partial<Obs["car"]>, more: Partial<Obs> = {}) => { const [x] = decided([car(301, o, more)]); return { x, row: view([x]).rows.find((q) => q.key === synthVin(301)) }; };
  it("every charge on top is in it, and a state's limit is only the most it can be", () => {
    const { x } = row({});
    const as = (o: object, charges = 0) => view([{ ...x, r: { ...x.r, car: { ...x.r.car, feesIncluded: null, ...o } }, decision: { ...x.decision, price: { ...x.decision.price, charges } } }]).rows[0].money;
    expect(as({ fee: { amount: 899, source: "page" } }, 500)).toBe("$15,000 + $1,399 fees");
    expect(as({ fee: { amount: 175, source: "cap" } })).toBe("$15,000 + up to $175 fees");
    expect(view([x]).rows[0].money).toBe("$15,000");
  });
  it("a car that waits for a better price is never called fairly priced", () => {
    const [x] = decided([car(301)], checked({ report: { call: "not-as-listed", saved: true, because: "price" } }));
    expect(view([x]).rows[0]).toMatchObject({ section: "waiting", words: [{ text: "Overpriced" }, {}, {}] });
  });
  it("a watched listing keeps its own price: another one's lower price isn't a drop, and undo reaches the one he pinned", () => {
    const [x] = decided([car(301)]);
    const pinned = { ...x.r, id: 77, url: url(301, "autotrader"), price: 15_250, merged: undefined, track: { status: null, quote: null, note: "", at: NOW.toISOString(), watch: { at: NOW.toISOString(), price: 15_250 } } } as Reviewed;
    const [r] = view([{ ...x, r: { ...x.r, merged: [pinned] } }]).rows;
    expect(r.id).toBe(77);
    expect(r.watch!.text).toMatch(/same price on /);
  });
  it("a run's first look, which takes only bargains, still finds the ones with a title on record", () => {
    const rs = review([car(301), car(302)]).map((q) => ({ ...q, tier: "great" as const }));
    const turns = deepTurns({ board: rs, run: [], done: new Map(), answers: [], paid: false, now: NOW } as never);
    expect(turns.map((t) => t.why)).toEqual(["great", "great"]);
  });
  it("pages taken down never push out all the ones still up", () => {
    const e = (k: number, state: "gone" | "listed") => ({ key: `k${k}`, url: `https://d.example.com/car/${k}`, state, at: NOW.toISOString(), listedAt: NOW.toISOString(), ...(state === "gone" ? { goneAt: NOW.toISOString(), signal: "sold" } : { price: 15_000 }) });
    const kept = cleanLedger([...Array.from({ length: 160 }, (_, k) => e(k, "gone")), e(900, "listed")]);
    expect(kept.filter((q) => q.state === "gone")).toHaveLength(150);
    expect(kept.at(-1)).toMatchObject({ state: "listed", price: 15_000 });
  });
});

describe("a listing its seller has marked Pending (the deep check of Dec 30 went to one and didn't say it)", () => {
  const page = (badge: string) => `Marketplace\nToys & Games\n${badge}2016 Toyota camry hybrid LE Sedan 4D\n$12,000\nListed 22 hours ago in Raleigh, NC\nClean title`;
  const good = { history: { ...titled, accidents: 0 } as never };
  it("can't be a pick or worth a look while it's pending, and isn't called gone", () => {
    const plain = decided([car(301, { ...good, adText: page("") } as never)]);
    expect(plain[0].decision.outcome).toBe("best");
    const d = decided([car(301, { ...good, adText: page("Pending\n · ") } as never)]);
    expect(d[0].decision).toMatchObject({ outcome: "review", code: "pending" });
    expect(at_(d)).toEqual(["investigating"]);
    expect(at_(decided([car(301, { adText: page("Pending\n · ") } as never)]))).toEqual(["investigating"]);
    expect(placeOf(d[0], NOW).needs.map((n) => n.text)).toContain(PENDING_TEXT);
  });
  it("counts when only the deep check's page showed it", () => {
    const d = decided([car(301, good)], checked({ open: [PENDING_TEXT] }));
    expect(d[0].decision.code).toBe("pending");
  });
  it("is the badge on this car, not the word somewhere else", () => {
    expect(markedPending(page("Pending\r\n · "))).toBe(true);
    expect(markedPending("Pending · 2016 Toyota Camry")).toBe(true);
    for (const t of [page(""), "Sale pending on my other car", "2016 Toyota Camry\nTitle pending\n$9,000", "Pending inspection. 2016 Toyota Camry", null]) expect(markedPending(t)).toBe(false);
  });
  it("is read from the page for the report too", () => {
    const read = readPage(page("Pending\n · "));
    expect(read.pending).toBe(true);
    expect(readPage(page("")).pending).toBeUndefined();
  });
});
