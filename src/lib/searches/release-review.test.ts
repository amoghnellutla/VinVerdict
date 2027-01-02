/**
 * The release review of df3fd7a (2026-12-24), its cases at the layer that decides them. The Westchester Camry's five
 * stages: capture, parsing, storage, eligibility and rendering, each checked on its own; who said it (`Channel`);
 * freshness at each boundary; prices with charges and conditions; one VIN seen by two searches; queued notes at
 * delivery. The signed-in app is exercised apart (docs/ARCHITECTURE.md, "Checked end to end").
 *
 * fixtures/edmunds-110362.txt is the reviewer's own transcription of what the Edmunds page showed, a line per fact,
 * not a captured page: edmunds.com's robots.txt keeps automated readers off its VIN pages, so no code here or in the
 * collector fetches one. No report date was given, so none is made up.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { readPriceTerms } from "@/lib/deal/price-terms";
import { readHistoryFacts, type HistoryFacts } from "@/lib/evidence/history-facts";
import { readPaste, sourceLink } from "@/lib/evidence/paste";
import { recommends, withdrawnIds, type DueRow } from "@/lib/push/policy";
import { boardGroups, bestAcross, checkSummary, finishChecking, movedPicks } from "./best";
import { carReport, reviewCard } from "./car-report";
import { ageOf, decide as decideFor, twinsByVin, type DecideContext } from "./eligibility";
import { allDeep, deepOk } from "./fixtures/deep-ok";
import { ledgerOf, listedKey } from "./listed";
import { readsHistory, recheckPlan } from "./listed-plan";
import { keepPageReads, type SavedSearch, type Track } from "./match";
import { phoneNotes } from "./phone";
import type { PriceModel } from "./price-model";
import { reviewFound, VIN_MATCH_TEXT, type Reviewed, type VinInfo } from "./review";
import { vinCheckDigit } from "@/lib/vin";
import { notBacked, runView, withdrawn } from "./run-view";
import { foundFrom, type FoundRow } from "./store";
// These tests are about how a page that shows a history is re-read. TrueCar's were the only ones, and its robots.txt closes them
// (./closed-pages, 2027-01-01): the rule is lifted here so the re-reading stays tested. closed-pages.test.ts tests the rule.
vi.mock("./closed-pages", () => ({ closedSite: () => null }));

/** Another 2014 Camry Hybrid's VIN with a correct check digit (synthetic). */
const OTHER = (() => {
  const v = "4T1BD1FK0EU900001";
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
})();
const NOW = new Date("2026-12-24T18:00:00Z");
/** The rules under test here come before the last gate, the deep check: every car has a complete one (lib/searches/deep-complete). */
const decide = (r: Reviewed, ctx: DecideContext) => decideFor(r, { deep: deepOk(r, ctx.now!), ...ctx });
const VIN = "4T1BD1FK2EU110362";
const TC = `https://www.truecar.com/used-cars-for-sale/listing/${VIN}/2014-toyota-camry/`;
const EDMUNDS = `https://www.edmunds.com/toyota/camry-hybrid/2014/vin/${VIN}/`;
const EDMUNDS_TEXT = readFileSync("src/lib/searches/fixtures/edmunds-110362.txt", "utf8");
const CARD = ["2014 Toyota Camry", "Hybrid XLE", "Used · 106,055 mi · 40/38 MPG", "ADVERTISED PRICE", "$11,278", "Dealer fees/add-ons included", "Clean title", "NextDrive Chicago - Westchester, IL", `VIN: ${VIN}`].join("\n");
const SECTION = (words: string, date = "12/20/2026", vin = VIN) => `Vehicle history (this car):\nVehicle history\n${words}\nVIN ${vin}\n¹Vehicle history data provided by Autocheck on ${date}.\nEnd of vehicle history (this car).\n`;
const PERSONAL = SECTION("Personal use\nClean title", "10/24/2026");

const SEARCH: SavedSearch = {
  id: 1, name: "Camry Hybrid 2013–2020, up to $15,000", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000,
  maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540", active: true, lastDealerRun: null, lastCollectorRun: null, market: null,
};
const MODEL: PriceModel = {
  n: 400, left: 0, errorPct: 8, trims: [], coef: [Math.log(12_300), 0, 0, 0, 0, 0, 0], features: ["base", "per year of age", "per 10,000 miles", "Northeast", "Midwest", "West", "private seller"],
  trainedAt: "2026-12-20T00:00:00Z", coverage: { years: { 2013: 60, 2014: 80, 2015: 80, 2016: 60 }, miles: [20_000, 220_000] },
};

type Db = Map<string, FoundRow>;
/** One read, merged and stored the way app/api/collector does (`keepPageReads`, then an upsert by link). */
function save(db: Db, car: MarketCar, at: string, source = "truecar.com") {
  const [m] = keepPageReads([{ url: car.url!, car, vin: car.vin }], [...db.values()].map((r) => ({ url: r.url, car: r.car })));
  const was = db.get(car.url!);
  // The id comes from the link, so the order pages arrive in can't change it.
  db.set(car.url!, was ? { ...was, car: m.car, price: Math.round(m.car.price), vin: m.vin ?? was.vin, last_seen: at > was.last_seen ? at : was.last_seen }
    : { id: car.url!.length, search_id: 1, url: car.url!, source, car: m.car, price: Math.round(m.car.price), vin: m.vin, prices: [{ p: Math.round(m.car.price), at }], first_seen: at, last_seen: at, track: null });
}
const read = (t: string, u = TC, now = NOW) => cardToCar({ u, t }, "truecar", now)!;
/** His paste through the action's own reader, saved on the row like `addReport`. */
function paste(db: Db, url: string, text: string, from: string | undefined, now = NOW) {
  const row = db.get(url)!;
  const p = readPaste(text, { ownVin: row.vin ?? null, from, now });
  if (!p.ok) return p;
  const old: Track = row.track ?? { status: null, quote: null, note: "", at: now.toISOString() };
  db.set(url, { ...row, track: { ...old, reports: [p.report, ...(old.reports ?? [])].slice(0, 5) } });
  return p;
}
function look(db: Db, now = NOW, s: Partial<SavedSearch> = {}) {
  const rows = [...db.values()].map(foundFrom);
  const vins: Record<string, VinInfo> = Object.fromEntries(rows.map((r) => r.vin).filter((v): v is string => !!v).map((v) => [v, { valid: true, status: "decoded", year: 2014, make: "Toyota", model: "Camry" }]));
  const sightings = rows.filter((f) => f.vin).map((f) => ({ vin: f.vin!, url: f.url, price: f.price, source: f.source, miles: f.car.miles, firstSeen: f.firstSeen, track: f.track }));
  const reviewed = reviewFound(rows, { ...SEARCH, ...s }, { vins, sightings, now, model: MODEL, askModel: MODEL });
  const items = [{ search: { id: 1, name: SEARCH.name }, reviewed }];
  const subject = reviewed.find((r) => r.url === TC || r.alsoOn.some((a) => a.url === TC))!;
  const twins = twinsByVin(items).get(VIN);
  const decision = subject && decide(subject, { now, twins });
  const notes = phoneNotes(reviewed.map((r) => deepOk(r, now)), runView(rows.map((r) => ({ url: r.url, label: r.url, where: "truecar", search: SEARCH.name })), reviewed, undefined, allDeep(now)), "2026-12-01T00:00:00Z");
  return { items, reviewed, subject, decision, twins, notes, best: bestAcross(items, 8, allDeep(now), { now }), groups: boardGroups(items, allDeep(now), { now }) };
}
const start = () => {
  const db: Db = new Map();
  save(db, read(CARD), "2026-12-24T12:00:00Z");
  return db;
};

describe("the Westchester Camry, stage by stage", () => {
  it("1. TrueCar blocked, nothing else: Checking; a challenge page is neither a sale nor a clean history", () => {
    const db = start();
    // The bot check has no car in it, so it makes no row and changes none.
    expect(cardToCar({ u: TC, t: "Access to this page has been denied\nPress & Hold to confirm you are a human (and not a bot).\nReference ID 123" }, "truecar", NOW)).toBeNull();
    const x = look(db);
    expect(x.decision).toMatchObject({ outcome: "checking", code: "history-missing" });
    expect(x.decision.checks.find((c) => c.id === "listed")?.status).toBe("ok");
    expect(x.best).toEqual([]);
    expect([...x.notes.urgent.map((n) => n.title), ...x.notes.digest.map((d) => d.line)].filter(recommends)).toEqual([]);
    // Pasting the challenge page saves nothing and says why.
    expect(paste(db, TC, "Just a moment... Verify you are human by completing the action below. VIN " + VIN, EDMUNDS)).toMatchObject({ ok: false, message: expect.stringMatching(/bot check.*Nothing was saved/) });
  });

  it("2a. capture and parsing: the pasted Edmunds page gives separate facts bound to the VIN, no invented date, the link without its tracking", () => {
    const p = readPaste(EDMUNDS_TEXT, { ownVin: VIN, from: `${EDMUNDS}?utm_source=x&session=abc#photos`, now: NOW });
    expect(p).toMatchObject({ ok: true, report: { vin: VIN, label: "AutoCheck summary you pasted from edmunds.com",
      facts: { accidents: 4, owners: 2, title: "clean", use: ["taxi"], provider: "AutoCheck", asOf: null, channel: "listing-text", vin: VIN },
      offer: { url: EDMUNDS, site: "edmunds.com", price: 10_900, miles: 106_055, feesIncluded: null } } });
    expect(sourceLink("javascript:alert(1)")).toBeNull();
    expect(readPaste(EDMUNDS_TEXT.replace(VIN, OTHER), { ownVin: VIN, from: EDMUNDS, now: NOW }).ok).toBe(false);
  });

  it("2b. storage: only facts are kept, never the page's text", () => {
    const db = start();
    paste(db, TC, `${EDMUNDS_TEXT}\nMARKER-7f3a private words of the page`, EDMUNDS);
    const stored = JSON.stringify([...db.values()]);
    expect(stored).not.toMatch(/MARKER-7f3a|private words|Stock: 110362/);
    expect(stored).toContain('"accidents":4');
  });

  it("2c. eligibility and rendering: Needs review with the count and the taxi flag everywhere, the title apart, never a favorable note", () => {
    const db = start();
    paste(db, TC, EDMUNDS_TEXT, EDMUNDS);
    save(db, read(PERSONAL + CARD), "2026-12-24T13:00:00Z");
    const x = look(db);
    expect(x.decision).toMatchObject({ outcome: "review", code: "accident", accident: { state: "reported", count: 4 }, use: { labels: ["personal", "taxi"], conflict: true, taxiFrom: "AutoCheck" } });
    expect([...x.notes.urgent, ...x.notes.digest]).toEqual([]);
    expect(x.best).toEqual([]);
    const card = reviewCard({ r: x.subject, decision: x.decision, twins: x.twins });
    expect(card).toMatchObject({
      concern: "Hold off on traveling. 4 accidents reported.",
      use: "AutoCheck also flags taxi use. Prior-use labels differ across sites.",
      title: "Clean title reported (AutoCheck, Oct 24, 2026): over 30 days old, so it's history, not proof of today's title. Check it again. Accident severity and repair quality unknown.",
      price: "$10,900 before undisclosed charges. Another listing showed $11,278 with dealer fees included.",
      action: "Ask for the full history, collision repairs, use timeline and itemized cash quote.",
    });
    const rep = carReport({ r: x.subject, decision: x.decision, twins: x.twins, now: NOW });
    const hist = rep.topics.find((t) => t.id === "history")!;
    expect(hist.rows.some((r) => /4 accidents reported; 2 owners; taxi use; clean title reported \(owner reviewed, not independently verified\)/.test(r.value))).toBe(true);
    // The quick PDF keeps the decision, history, budget and message topics: count, flag and title are in them.
    const quick = JSON.stringify(rep.topics.filter((t) => ["decision", "history"].includes(t.id)));
    expect(quick).toMatch(/4 accidents reported/);
    expect(quick).toMatch(/AutoCheck flags taxi use/);
    expect(quick).toMatch(/Clean title reported/);
    // The message says the listings differ only when they do; one site's taxi flag alone asks when and how.
    expect(rep.message).toContain("how the car was used before (the listings differ)");
    const alone = carReport({ r: x.subject, decision: { ...x.decision, use: { ...x.decision.use, conflict: false } }, twins: x.twins, now: NOW });
    expect(alone.message).toContain("when and how the car was used before");
    expect(alone.message).not.toContain("differ)");
    // One price on every site: nothing to explain, so neither the note nor the question appears.
    const same = carReport({ r: { ...x.subject, price: 11_278, track: null, alsoOn: x.subject.alsoOn.map((a) => ({ ...a, price: 11_278 })) }, decision: x.decision, twins: x.twins?.map((t) => ({ ...t, price: 11_278, track: null })), now: NOW });
    expect(rep.message).toContain("What explains the difference?");
    expect(same.message).not.toContain("What explains the difference?");
    // Every number is a stated one: no accident count was added up across sites.
    expect(JSON.stringify(rep)).not.toMatch(/[5-9] accidents|1[0-9] accidents/);
  });

  it("2d. his 'no accidents' rule: excluded, with the count and its report kept", () => {
    const db = start();
    paste(db, TC, EDMUNDS_TEXT, EDMUNDS);
    const x = look(db);
    expect(decide(x.subject, { now: NOW, rules: { noAccidents: true, cleanTitle: true } })).toMatchObject({ outcome: "excluded", code: "accident-rule", accident: { count: 4 } });
  });

  it("3. a personal-use label, then a blank refresh: the disagreement stays, and the use timeline is asked for", () => {
    const db = start();
    paste(db, TC, EDMUNDS_TEXT, EDMUNDS);
    save(db, read(PERSONAL + CARD), "2026-12-24T13:00:00Z");
    save(db, read(CARD), "2026-12-24T14:00:00Z");
    const { decision } = look(db);
    expect(decision.use).toMatchObject({ conflict: true, taxiFrom: "AutoCheck" });
    expect(decision.accident.count).toBe(4);
    expect(decision.action).toMatch(/use timeline/);
  });

  it("4. a suspicious repost: its price and claims stay its own", () => {
    const db = start();
    paste(db, TC, EDMUNDS_TEXT, EDMUNDS);
    const before = look(db);
    const url = "https://www.facebook.com/marketplace/item/999000111";
    const text = ["2014 Toyota Camry Hybrid XLE", "$6,900", "Listed 2 hours ago in Westchester, IL", "Driven 106,055 miles", `VIN ${VIN}`, "Clean title, no accidents, rental use only! One owner.", "I'm out of town. Send a $500 deposit by Zelle to hold it before you see it.", "x".repeat(600)].join("\n");
    save(db, cardToCar({ u: url, t: text }, "facebook", NOW)!, "2026-12-24T15:00:00Z", "facebook");
    const x = look(db);
    const scam = x.reviewed.find((r) => r.url === url)!;
    expect(scam.stop).toBe(true);
    expect(x.decision.use.labels).toEqual(before.decision.use.labels);
    expect(x.decision.price.offers.map((o) => o.price)).not.toContain(6_900);
    expect(x.decision).toMatchObject({ outcome: "review", accident: before.decision.accident });
    expect(JSON.stringify(reviewCard({ r: x.subject, decision: x.decision, twins: x.twins }))).not.toMatch(/6,900/);
    expect(decide(scam, { now: NOW, twins: x.twins }).outcome).toBe("excluded");
  });

  it("5. any order of arrival, a restart and a reopened report: identical facts, decision, revision and digest", () => {
    const steps: ((db: Db) => void)[] = [
      (db) => save(db, read(PERSONAL + CARD), "2026-12-24T13:00:00Z"),
      (db) => save(db, read(CARD), "2026-12-24T13:00:00Z"),
      (db) => save(db, cardToCar({ u: "https://www.cars.com/vehicledetail/syn-110362/", t: ["2014 Toyota Camry Hybrid XLE", "$10,900", "106,055 mi.", "Accident or damage reported", "Non-personal use reported", "History report provided by AutoCheck", `VIN: ${VIN}`].join("\n") }, "cars.com", NOW)!, "2026-12-24T13:00:00Z", "cars.com"),
      (db) => void paste(db, TC, EDMUNDS_TEXT, EDMUNDS),
    ];
    const orders = [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1], [1, 3, 0, 2], [3, 0, 2, 1], [2, 3, 1, 0]];
    const runs = orders.map((o) => {
      let db = start();
      for (const k of o) {
        steps[k](db);
        // Restart: everything back from its stored JSON.
        db = new Map(JSON.parse(JSON.stringify([...db])) as [string, FoundRow][]);
      }
      const x = look(db);
      const rep = carReport({ r: x.subject, decision: x.decision, twins: x.twins, now: NOW });
      return JSON.stringify({ decision: x.decision, revision: rep.revision, again: carReport({ r: x.subject, decision: x.decision, twins: x.twins, now: new Date("2026-12-24T18:30:00Z") }).revision, digest: x.notes });
    });
    for (const r of runs) expect(r).toBe(runs[0]);
    expect(runs[0]).toMatch(/"digest":\{"urgent":\[\],"digest":\[\]\}/);
  });
});

// ------------------------------------------------------------------------------------------ one car, one fact at a time
const V1 = OTHER;
const at = "2026-12-24T12:00:00Z";
const zero = (o: Partial<HistoryFacts> = {}): HistoryFacts => ({ accidents: 0, title: "clean", provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section", vin: V1, ...o });
/** A car with everything a pick needs, its history from a marketplace's own section, unless `o` takes something away. */
const car = (o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id: 1, searchId: 1, url: "https://d1.example.com/car", vin: V1, price: 12_000, cost: 12_000, below: 800, perYear: 9_000, stop: false, titleRisk: false, maybeSold: false, tier: "good", budget: 15_000,
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 12_800, research: null, dealerReport: null, source: "truecar.com", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(), track: null,
    ...o,
    car: { vin: V1, year: 2015, make: "Toyota", model: "Camry", miles: 100_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", history: zero(), ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const track = (o: Partial<Track>): Track => ({ status: null, quote: null, note: "", at, ...o });

describe("who said it: 'AutoCheck, 12/20/2026: no accidents' by where it was captured", () => {
  const words = "AutoCheck report dated 12/20/2026: no accidents reported, clean title.";
  const block = `Vehicle history (this car):\nNo accidents reported\nClean title\n¹Vehicle history data provided by AutoCheck on 12/20/2026.\nEnd of vehicle history (this car).\n`;
  const listing = "2015 Toyota Camry Hybrid XLE\n$12,000\n100,000 miles\nDealer fees included\n";
  const from = (t: string) => cardToCar({ u: "https://www.truecar.com/used-cars-for-sale/listing/x/", t }, "truecar", NOW)!.history;

  it("inside the dealer's remarks: a claim, never a clear", () => {
    const h = from(`${listing}${words}`)!;
    expect(h).toMatchObject({ accidents: 0, provider: "AutoCheck", asOf: "2026-12-20", channel: "listing-text" });
    const d = decide(car({ car: { history: h } }), { now: NOW });
    expect(d).toMatchObject({ outcome: "checking", code: "history-missing", accident: { state: "unknown", confidence: null } });
    expect(d.accident.text).toMatch(/the listing says "no accidents", but no history report confirms it/);
  });
  it("the marketplace's own history section: independent, with provider, VIN, report date and read time kept apart", () => {
    const h = from(`${block}${listing}`)!;
    expect(h).toMatchObject({ channel: "history-section", provider: "AutoCheck", asOf: "2026-12-20", seenAt: NOW.toISOString() });
    expect(decide(car({ car: { history: h } }), { now: NOW })).toMatchObject({ outcome: "best", accident: { state: "none", confidence: "independent" } });
  });
  it("a section naming another VIN isn't this car's", () => {
    const t = `${SECTION("No accidents reported\nClean title", "12/20/2026", "4T1BD1FK0EU900001")}${listing}VIN: ${VIN}`;
    expect(from(t)?.channel).not.toBe("history-section");
  });
  it("his paste naming the VIN: owner reviewed, said so, never 'independent'", () => {
    const p = readPaste(`${words} VIN ${VIN}`, { ownVin: VIN, now: NOW });
    if (!p.ok) throw new Error("not read");
    const d = decide(car({ vin: VIN, car: { vin: VIN, history: undefined }, track: track({ reports: [p.report] }) }), { now: NOW });
    expect(d.accident).toMatchObject({ state: "none", confidence: "owner-reviewed" });
    expect(d.accident.text).toBe("No accidents reported by your attached AutoCheck as of Dec 20, 2026 (owner reviewed)");
  });
  it("a paste naming no VIN needs his word, and still only adds bad news", () => {
    expect(readPaste(words, { ownVin: VIN, now: NOW })).toMatchObject({ ok: false, confirm: true });
    const p = readPaste(words, { ownVin: VIN, noVinOk: true, now: NOW });
    if (!p.ok) throw new Error("not read");
    expect(p.report).toMatchObject({ vin: null, facts: { channel: "owner-paste-novin" } });
    expect(p.summary).toMatch(/can't clear the car: it names no VIN/);
    expect(decide(car({ car: { history: undefined }, track: track({ reports: [p.report] }) }), { now: NOW }).accident.state).toBe("unknown");
  });
  it("a pasted ad (a listing's page): its 'no accidents' never clears, its bad news counts", () => {
    const good = readPaste(`${listing}${words} VIN ${VIN}`, { ownVin: VIN, from: EDMUNDS, now: NOW });
    if (!good.ok) throw new Error("not read");
    expect(decide(car({ vin: VIN, car: { vin: VIN, history: undefined }, track: track({ reports: [good.report] }) }), { now: NOW }).accident.state).toBe("unknown");
  });
  it("an owner's note is plain text: it says nothing to the decision", () => {
    expect(decide(car({ car: { history: undefined }, track: track({ note: words }) }), { now: NOW }).accident.state).toBe("unknown");
  });
  it("his 'clean' mark can't clear an independent warning: a conflict, for review", () => {
    const d = decide(car({ car: { history: zero({ accidents: 2 }) }, track: track({ history: "clean", at }) }), { now: NOW });
    expect(d).toMatchObject({ outcome: "review", accident: { state: "conflict", count: 2 } });
  });
  it("a feed's or the deep check's own 'none' never clears", () => {
    const deep = { key: "x", at, decision: "strong", reasons: [], fit: { accident: { status: "none", from: "your history report" } } } as never;
    expect(decide(car({ car: { history: undefined, accident: "none" } }), { now: NOW, deep }).accident.state).toBe("unknown");
  });
});

describe("freshness: just before, at and after each limit", () => {
  const H = 3_600_000;
  const D = 24 * H;
  const iso = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  it.each([["just before", 24 * H - 1, "best"], ["at", 24 * H, "checking"], ["just after", 24 * H + 1, "checking"]] as const)("the offer %s 24 hours", (_n, age, want) => {
    const d = decide(car({ lastSeen: iso(age) }), { now: NOW });
    expect(d.outcome).toBe(want);
    if (want === "checking") expect(d.code).toBe("offer-stale");
    expect(d.checks.find((c) => c.id === "listed")!.text).toMatch(/onfirmed Dec 23/);
  });
  it.each([["just before", 30 * D - 1, "none"], ["at", 30 * D, "stale"], ["just after", 30 * D + 1, "stale"]] as const)("a 'no accidents' %s 30 days", (_n, age, want) => {
    const r = car({ car: { history: undefined }, track: track({ history: "clean", at: iso(age) }) });
    expect(decide(r, { now: NOW }).accident.state).toBe(want);
  });
  it("a bare date counts from its start: Nov 24 has expired by Dec 24, Nov 25 hasn't", () => {
    expect(decide(car({ car: { history: zero({ asOf: "2026-11-24" }) } }), { now: NOW }).accident.state).toBe("stale");
    expect(decide(car({ car: { history: zero({ asOf: "2026-11-25" }) } }), { now: NOW }).accident.state).toBe("none");
  });
  it("a future or missing date never clears", () => {
    expect(decide(car({ car: { history: zero({ asOf: "2027-01-02" }) } }), { now: NOW }).accident.state).toBe("stale");
    // Without its own date a section is only a claim.
    expect(decide(car({ car: { history: zero({ asOf: null }) } }), { now: NOW }).accident.state).toBe("unknown");
    const undated = { facts: { accidents: 0, provider: "Carfax" as const }, at, label: "your attached Carfax", vin: V1 };
    expect(decide(car({ car: { history: undefined }, track: track({ reports: [undated] }) }), { now: NOW }).accident).toMatchObject({ state: "stale", text: '"No accidents" from your attached Carfax gives no date, so it can\'t be relied on' });
    expect(ageOf(undefined, NOW)).toBeNull();
    expect(ageOf("not a date", NOW)).toBeNull();
  });
  it("bad news never expires", () => {
    expect(decide(car({ car: { history: zero({ accidents: 1, asOf: "2020-01-01" }) } }), { now: NOW }).outcome).toBe("review");
  });
  it.each([[30 * D - 1, "record", "best"], [30 * D, "stale", "checking"], [90 * D - 1, "stale", "checking"], [90 * D, "stale", "checking"]] as const)("clean-title evidence %i ms old: %s", (age, want, outcome) => {
    const d = decide(car({ car: { history: { accidents: 0, provider: "AutoCheck", asOf: "2026-12-20", channel: "history-section" } }, track: track({ history: "clean", at, historyAt: iso(age) }) }), { now: NOW });
    expect(d).toMatchObject({ outcome, title: { state: want } });
    // Up to 90 days it's still shown, dated, as history; past that only to be checked again.
    if (want === "stale") expect(d.title.text).toMatch(age < 90 * D ? /: over 30 days old, so it's history/ : /: over 90 days old or undated/);
  });
  it("a blocked site keeps the last result until it expires, then says when it was confirmed, never 'sold'", () => {
    const seen = "2026-12-23T19:00:00Z";
    expect(decide(car({ lastSeen: seen }), { now: NOW }).outcome).toBe("best");
    const later = decide(car({ lastSeen: seen }), { now: new Date("2026-12-24T19:00:00Z") });
    expect(later.reason).toBe("Last confirmed Dec 23, 2:00 PM, over 24 hours ago");
    const days = decide(car({ lastSeen: seen, maybeSold: true }), { now: new Date("2026-12-27T19:00:00Z") });
    expect(days).toMatchObject({ outcome: "unavailable", code: "not-confirmed" });
    expect(days.reason).toBe("Not confirmed since Dec 23, 2:00 PM: that doesn't mean it sold");
  });
});

describe("the VIN: what NHTSA's answer does and doesn't settle", () => {
  const review1 = (info: VinInfo | undefined) => {
    const db: Db = new Map();
    save(db, read(SECTION("No accidents reported\nClean title") + CARD), "2026-12-24T13:00:00Z");
    const rows = [...db.values()].map(foundFrom);
    const [r] = reviewFound(rows, SEARCH, { vins: info ? { [VIN]: info } : {}, sightings: [], now: NOW, model: MODEL, askModel: MODEL });
    return decide(r, { now: NOW });
  };
  it("decoded, partial, no answer and mismatch are four different things", () => {
    expect(review1({ valid: true, status: "decoded", year: 2014, make: "Toyota", model: "Camry" }).outcome).toBe("best");
    expect(review1({ valid: true, status: "partial", year: 2014, make: "Toyota", model: null })).toMatchObject({ outcome: "checking", code: "vin-partial" });
    expect(review1({ valid: true, status: "no-answer" })).toMatchObject({ outcome: "checking", code: "vin-no-answer", action: "Nothing to do: the next run asks NHTSA again" });
    expect(review1({ valid: true, status: "decoded", year: 2012, make: "Ford", model: "Focus" })).toMatchObject({ outcome: "excluded", code: "stop" });
    expect(review1({ valid: false, status: "invalid" })).toMatchObject({ outcome: "excluded", code: "stop" });
  });
  it("a match is said as what it is: the maker's attributes, not the owner or the car", () => {
    expect(review1({ valid: true, status: "decoded", year: 2014, make: "Toyota", model: "Camry" }).checks[0].text).toBe("The VIN decodes to the ad's year, make and model (NHTSA)");
  });
});

describe("prices: what the ad adds, conditions, and the same VIN elsewhere", () => {
  it.each([
    ["Price does not include a mandatory $199 electronic filing fee.", { charges: [{ label: "electronic filing fee", amount: 199 }] }],
    ["Plus a required $895 reconditioning fee added to every vehicle.", { charges: [{ label: "reconditioning fee", amount: 895 }] }],
    ["Optional paint protection package $499.", null],
    ["Price includes our $299 dealer prep fee.", null],
    ["Dealer fees/add-ons included", null],
    ["Advertised price requires financing with the dealer.", { condition: "dealer financing" }],
    ["Price only with a qualifying trade-in.", { condition: "a trade-in" }],
    ["No financing required. No trade-in needed.", null],
    ["$2,000 down, $299 per month", null],
  ])("%s", (t, want) => expect(readPriceTerms(t)).toEqual(want));

  it("a $199 mandatory charge on a car $100 under his limit: held, with the arithmetic", () => {
    const d = decide(car({ price: 14_900, cost: 14_900, budget: 15_000, car: { feesIncluded: null, fee: { amount: 0, source: "ad" }, priceTerms: { charges: [{ label: "electronic filing fee", amount: 199 }] } } }), { now: NOW });
    expect(d).toMatchObject({ outcome: "review", code: "charges-over-limit", reason: "$14,900 plus $199 in required charges is $15,099, over your $15,000 limit" });
    // $100 more room and the same charge fits.
    expect(decide(car({ price: 14_800, budget: 15_000, car: { feesIncluded: null, fee: { amount: 0, source: "ad" }, priceTerms: { charges: [{ label: "electronic filing fee", amount: 199 }] } } }), { now: NOW }).outcome).toBe("best");
  });
  it("a price that needs the dealer's financing or a trade-in isn't a cash price", () => {
    expect(decide(car({ car: { priceTerms: { condition: "dealer financing" } } }), { now: NOW })).toMatchObject({ outcome: "checking", code: "conditional-price", action: "Ask for the cash price, itemized" });
  });
  const other = (price: number, o: object = {}, seller = "Good Motors") => car({ id: 2, url: "https://cars.example.com/x", price, track: null, car: { dealer: seller, history: undefined, ...o } });
  const mine = (price: number, o: object = {}) => car({ price, cost: price, car: { dealer: "Good Motors", ...o } });
  it("the same dealer, $378 apart, one with fees and one without a word: not settled, and no fee is assumed", () => {
    const d = decide(mine(11_278), { now: NOW, twins: [other(10_900, { feesIncluded: null })] });
    expect(d).toMatchObject({ outcome: "checking", code: "price-unsettled", price: { unsettled: true } });
    expect(d.reason).toBe("Listed at $10,900 to $11,278 on different sites ($378 apart), fees unclear");
  });
  it("fully explained by the stated fee: said, and not held", () => {
    const d = decide(mine(11_278), { now: NOW, twins: [other(10_900, { feesIncluded: null, fee: { amount: 378, source: "ad" } })] });
    expect(d.outcome).toBe("best");
    expect(d.price).toMatchObject({ unsettled: false, note: "Listed at $10,900 to $11,278: the stated fees explain the difference" });
  });
  it("$200 apart but on both sides of his limit, or of a typical price: held", () => {
    expect(decide(car({ price: 14_900, typical: 16_000, budget: 15_000, car: { dealer: "Good Motors" } }), { now: NOW, twins: [other(15_100)] }).code).toBe("price-unsettled");
    expect(decide(car({ price: 12_700, typical: 12_800, car: { dealer: "Good Motors" } }), { now: NOW, twins: [other(12_900)] }).code).toBe("price-unsettled");
    // $200 apart, same basis, nothing changes: not held.
    expect(decide(mine(12_000), { now: NOW, twins: [other(12_200)] }).outcome).toBe("best");
  });
  it("the same listing in another search, read at an older price, isn't a second price", () => {
    expect(decide(mine(12_000), { now: NOW, twins: [car({ id: 9, searchId: 2, price: 14_500, lastSeen: "2026-12-10T12:00:00Z" })] }).price).toMatchObject({ unsettled: false, note: null });
  });
});

describe("one VIN, two searches, two sets of rules", () => {
  const items = (a: number, b: number) => [
    { search: { id: 1, name: "A" }, reviewed: [car({ budget: a, car: { miss: a < 12_000 ? "price" : undefined } })] },
    { search: { id: 2, name: "B" }, reviewed: [car({ id: 7, searchId: 2, budget: b, car: { miss: b < 12_000 ? "price" : undefined } })] },
  ];
  it("each search judges it by its own limits; the board shows the one that fits, whichever is read first", () => {
    for (const x of [items(10_000, 15_000), items(15_000, 10_000)]) {
      const g = boardGroups(x, allDeep(NOW), { now: NOW });
      expect(g.counts).toMatchObject({ best: 1, excluded: 0 });
      expect(bestAcross(x, 8, allDeep(NOW), { now: NOW })).toHaveLength(1);
      expect(g.every.map((e) => e.decision.outcome).sort()).toEqual(["best", "excluded"]);
    }
  });
  it("his accident rule excludes where it applies and leaves it for review where it doesn't; the facts are the same", () => {
    const r = car({ car: { history: zero({ accidents: 1, use: ["rental"] }) } });
    const [strict, loose] = [true, false].map((noAccidents) => decide(r, { now: NOW, rules: { noAccidents, cleanTitle: true } }));
    expect([strict.outcome, loose.outcome]).toEqual(["excluded", "review"]);
    expect(strict.accident).toEqual(loose.accident);
    expect(strict.use).toEqual(loose.use);
  });
});

describe("queued notes, judged again when they're due", () => {
  const due = (title: string, id = 1): DueRow => ({ id, kind: "digest", title, lines: [], url: "https://d1.example.com/car", created_at: at });
  const gate = (rows: DueRow[], reviewed: Reviewed[]) => {
    const urls = rows.map((r) => r.url!);
    const [why, no] = [withdrawn(urls, reviewed), notBacked(urls, reviewed, allDeep(NOW))];
    return withdrawnIds(rows, (u) => why.get(u), (u) => no.get(u));
  };
  it("a recommendation goes only while the board still backs it; a 'To check' note stays; a legacy one from the old rule is dropped", () => {
    const rows = [due("Worth a look: 2015 Camry, $12,000, clean title (seller says)"), due("To check: 2015 Camry, $12,000, accident history unavailable", 2)];
    expect(gate(rows, [car()])).toEqual([]);
    expect(gate(rows, [car({ car: { history: undefined } })])).toEqual([1]);
    expect(gate(rows, [car({ lastSeen: "2026-12-22T12:00:00Z" })])).toEqual([1]);
  });
  it("his limit lowered after it was queued: dropped, even when his search no longer holds the car at all", () => {
    expect(gate([due("Good deal: 2015 Camry, $12,000")], [])).toEqual([1]);
    expect(gate([due("Deep check: 2015 Camry: Buy it")], [car({ car: { miss: "price" } })])).toEqual([1]);
  });
  it("a delayed worker reading an older clean page can't bring back a car whose damage is known", () => {
    const db: Db = new Map();
    save(db, read(SECTION("No accidents reported\nClean title") + CARD), "2026-12-24T12:00:00Z");
    expect(look(db).decision.outcome).toBe("best");
    save(db, read(SECTION("2 Accidents\nClean title") + CARD), "2026-12-24T14:00:00Z");
    save(db, read(SECTION("No accidents reported\nClean title") + CARD), "2026-12-24T12:30:00Z");
    const x = look(db);
    expect(x.decision).toMatchObject({ outcome: "review", accident: { count: 2 } });
    expect(notBacked([TC], x.reviewed, allDeep(NOW)).get(TC)).toMatch(/^Not recommended now: 2 accidents reported/);
  });
  it("which notes recommend their car", () => {
    for (const t of ["Great deal: x", "Closer look: x", "Strong candidate: x", "Just listed: x", "Deep check: 2015 Camry: Buy it", "Deep check: 2015 Camry: Buy only if these check out"]) expect(recommends(t), t).toBe(true);
    for (const t of ["To check: x", "Deep check: 2015 Camry: Don't buy it as listed"]) expect(recommends(t), t).toBe(false);
  });
});

describe("a useful empty list", () => {
  const c = (id: number, o: Parameters<typeof car>[0]) => car({ id, vin: `TSTVN0000000001${id}`, url: `https://d${id}.example.com/car`, ...o, car: { vin: `TSTVN0000000001${id}`, history: undefined, ...(o?.car ?? {}) } });
  const pool = [c(11, {}), c(12, { car: { feesIncluded: null } }), c(13, { dealerReport: { url: "https://www.carfax.com/x", label: "Carfax" } }), c(14, { flags: [], vinStatus: "no-answer" }), c(15, { car: { history: zero({ vin: null }), feesIncluded: null } })];
  const g = boardGroups([{ search: { id: 1, name: "A" }, reviewed: pool }], allDeep(NOW), { now: NOW });
  it("Finish checking: at most three, the free report first, then the one lacking only a quote; none he can't move", () => {
    expect(g.counts.best).toBe(0);
    expect(g.finish.map((x) => x.r.id)).toEqual([13, 15, 11]);
    expect(g.finish[0]).toMatchObject({ free: { label: "Carfax" } });
    expect(g.finish.every((x) => x.decision.outcome === "checking" && x.decision.action.length > 0)).toBe(true);
    expect(finishChecking(g.checking, 1)).toHaveLength(1);
  });
  it("says what's there and what isn't, never a deal", () => {
    expect(checkSummary(g.finish[1].decision)).toBe("Fees missing. VIN, mileage, title and history checked.");
    expect(g.finish.map((x) => x.summary).join(" ")).not.toMatch(/deal|under/i);
  });
  it("a car an earlier note recommended says when, what was said and why not now", () => {
    const m = movedPicks([{ title: "Worth a look: 2015 Camry", url: "https://d11.example.com/car", at: "2026-12-23T17:00:00Z" }, { title: "Great deal: x", url: "https://d13.example.com/car", at: "2026-11-01T00:00:00Z" }], g.every, NOW);
    expect(m).toEqual([expect.objectContaining({ was: "Worth a look", now: "Accident history unavailable", outcome: "checking" })]);
  });
});

it("reads a taxi flag as a flag, and 'no taxi use' as none", () => {
  expect(readHistoryFacts("Taxi Vehicle").use).toEqual(["taxi"]);
  expect(readHistoryFacts("No taxi or livery use").use).toBeUndefined();
});

describe("what the collector opens next: a listing page that could settle a car", () => {
  const items = (db: Db) => look(db).items;
  it("a car lacking only its history: its page is on the list to be read, for its search", () => {
    const plan = recheckPlan(items(start()), new Map(), 6, NOW);
    expect(plan).toEqual([expect.objectContaining({ url: TC, search: 1, read: "history", expect: { year: 2014, model: "Camry", vin: VIN } })]);
  });
  it("tried within the day (a bot check): it waits, so another car gets the read; a day later it's tried again", () => {
    const at = (h: number) => ledgerOf([[{ key: listedKey(TC), url: TC, state: "unknown", at: new Date(NOW.getTime() - h * 3_600_000).toISOString(), why: "a bot check" }]]);
    expect(recheckPlan(items(start()), at(2), 6, NOW)).toEqual([]);
    expect(recheckPlan(items(start()), at(25), 6, NOW).map((x) => x.url)).toEqual([TC]);
  });
  it("a pick's own page has its history read again on the visit that checks it's still listed", () => {
    const db = start();
    save(db, read(SECTION("No accidents reported\n1 Owner\nPersonal use\nClean title") + CARD), "2026-12-24T15:00:00Z");
    expect(look(db).decision.outcome).toBe("best");
    expect(recheckPlan(items(db), new Map(), 6, NOW)).toEqual([expect.objectContaining({ url: TC, search: 1, read: "history" })]);
  });
  it("only a site whose page has a history section the collector reads", () => {
    expect(["https://www.truecar.com/used-cars-for-sale/listing/x/", "https://www.edmunds.com/toyota/camry/vin/x/", "https://truecar.com.evil.example/", "nonsense"].map(readsHistory)).toEqual([true, false, false, false]);
  });
});
