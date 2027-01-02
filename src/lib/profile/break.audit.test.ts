/**
 * The brief's 13 ways to break the workflow, each followed from the collector's request to the phone. Everything here is
 * made up (./fixtures/world is the database, NHTSA and the phone); nothing is a live lookup.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createSupabase: async () => (await import("./fixtures/world")).client() }));
vi.mock("@/lib/auth/session", () => ({ currentUser: async () => { const { w } = await import("./fixtures/world"); return w.login ? { id: w.login } : null; }, currentLogin: async () => null }));
vi.mock("web-push", () => ({ default: { setVapidDetails: () => {}, sendNotification: async (to: { endpoint: string }, body: string) => (await import("./fixtures/world")).send(to, body) } }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (v: string[]) => (await import("./fixtures/world")).vinInfo(v) }));
vi.mock("@/lib/nhtsa/client", async (real) => ({ ...(await real<object>()), decodeVin: async (v: string) => (await import("./fixtures/world")).decodeVin(v) }));
vi.mock("@/lib/fuel/client", async (real) => ({ ...(await real<object>()), getFuelPrices: async () => ({ regular: 3 }), findFuelEconomy: async () => null }));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => true }));
// A stand-in maker's schedule when a test names one: the real ones hold items no history report can show (./schedules).
vi.mock("./schedules", async (real) => { const m = await real<typeof import("./schedules")>(); const { w } = await import("./fixtures/world"); return { ...m, scheduleFor: (c: Parameters<typeof m.scheduleFor>[0]) => w.schedule ?? m.scheduleFor(c) }; });
// The collector's own standing of every offer, kept for the test to read.
vi.mock("./alert-run", async (real) => { const m = await real<typeof import("./alert-run")>(); const { w } = await import("./fixtures/world"); return { ...m, standingsOf: (o: Parameters<typeof m.standingsOf>[0]) => (w.standing = m.standingsOf(o)) }; });
vi.stubGlobal("fetch", async () => { throw new Error("no network in tests"); });
process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "p";
process.env.VAPID_PRIVATE_KEY = "k";

import { listingKey } from "@/lib/searches/run-view";
import { groupEvents, independentOrigins } from "./evidence";
import { evidenceOf } from "./evidence";
import { adText, cardOf, HOUR, HYBRID, likeCards, maker, mazdaVin, OIL_ONLY, pageOf, reportText, withHistory } from "./fixtures/ads";
import { ask, attach, deepNow, find, flush, pasted, run, standingOf, surfaces, type Card, type Said } from "./fixtures/surfaces";
import { KEY, MARKER, OTHER, OWNER, reset, secondOwner, T0, w } from "./fixtures/world";
import { proven } from "./facts";
import type { GateId } from "./types";

const U = "https://dealer1.example/used/1";
/** The deep checks the PC holds and sends with every request. */
let held: object[] = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: T0 }); reset(); held = []; });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const told = () => w.phone.map((n) => n.title.replace(/:.*/, ""));
const go = () => run(held);
const checkAll = async (urls: string[]) => { held = [...held, ...(await deepNow(urls))]; };
const FROM_THE_AD: GateId[] = ["identity", "year", "body", "transmission", "mpg"];

type Surface = "storage" | "route" | "decision" | "manual" | "board" | "ai" | "report" | "phone";
const SURFACES: Surface[] = ["storage", "route", "decision", "manual", "board", "ai", "report", "phone"];
/** Where a case doesn't reach a surface, why. Every other surface is asserted by `same`, or by the case itself. */
type Why = Partial<Record<Surface, string>>;
const reached: Record<string, Set<Surface>> = {};
const NAMES: Record<string, Why> = {};
let now = "";
const hit = (...s: Surface[]) => s.forEach((x) => (reached[now] ??= new Set()).add(x));

/**
 * One car on every surface: the stored row, the collector's standing, the board, the printed report, the AI's facts and the
 * pasted ad, all with the same VIN, offer, policy version, evidence version, status and amounts. `ad`: the page he'd paste.
 */
async function same(url: string, ad?: string): Promise<Said> {
  const s = await surfaces(url);
  const b = s.board!;
  expect(b, "on the board").not.toBeNull();
  const row = w.found.find((r) => listingKey(r.url) === b.offer && r.user_id === OWNER)!;
  expect([(row.vin ?? row.car.vin)?.toUpperCase() ?? null, listingKey(row.url)]).toEqual([b.vin, b.offer]);
  // The collector reads the same rows through its own key.
  await flush(held);
  await go();
  const st = standingOf(url);
  expect(st?.said, "the collector's standing").toEqual(b);
  expect(s.report!.identity[0].value).toBe(b.vin);
  expect(s.report!.basis.join(" ")).toContain(b.cash);
  expect(s.report!.basis.join(" ")).toContain(b.delivered);
  expect(s.report!.status).toMatch({ best: /^Passed every check/, checking: /^Pending/, review: /^Pending/, excluded: /^Excluded/, unavailable: /^No longer/ }[b.status]!);
  expect(!!s.report!.pending).toBe(b.status === "checking" || b.status === "review");
  // The AI is given facts of this VIN only, can't cite one it wasn't given, and can't change a number.
  const { lines, read } = s.ai!;
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.every((l) => !l.o.vin || l.o.vin === b.vin)).toBe(true);
  const l = lines.find((x) => typeof x.o.value === "number") ?? lines[0];
  const said = { text: "This record speaks to the car.", field: l.o.field, value: l.o.value, unit: l.o.unit ?? null, date: l.o.effectiveAt?.slice(0, 10) ?? null, polarity: l.o.adverse ? "against" : "for", scope: l.o.scope, cites: [l.ref], opposing: [] };
  expect(read({ observations: [said] })?.added).toHaveLength(1);
  for (const wrong of [{ ...said, value: 987_654 }, { ...said, cites: ["E99"] }, { ...said, text: "It costs $4,321 and is safe to buy." }]) expect(read({ observations: [wrong] })).toBeNull();
  hit("storage", "route", "decision", "board", "report", "ai", "phone");
  if (ad) {
    const m = (await pasted(ad))!;
    expect(m.decision.policyRev).toBe(b.policy);
    for (const g of FROM_THE_AD) expect(`${g} ${m.gates[g]}`).toBe(`${g} ${b.gates[g]}`);
    expect(m.decision.outcome).not.toBe("best");
    hit("manual");
  }
  return b;
}
const row = (n: number, name: string, why: Why, f: () => Promise<void>) => {
  const id = `${n}. ${name}`;
  NAMES[id] = why;
  it(id, async () => { now = id; await f(); expect(SURFACES.filter((s) => !reached[id]?.has(s) && !why[s]), "neither asserted nor explained").toEqual([]); }, 60_000);
};

const camryHybrid = (year: number, letter: string) => maker(`4T1BD1FK0${letter}U`, { year, make: "TOYOTA", model: "Camry", ...HYBRID });
const accordHybrid = maker("1HGCR6F50EA", { year: 2014, make: "HONDA", model: "Accord", ...HYBRID, displacementL: 2 });

describe("the 13 cases", () => {
  row(1, "a 2013 Camry's page that recommends a 2026 Subaru Outback", {}, async () => {
    const camry = maker("4T1BD1FK0DU", { year: 2013, make: "TOYOTA", model: "Camry", ...HYBRID, displacementL: 2.5, cylinders: 4 });
    const outback = maker("4S4BTGND0T3", { year: 2026, make: "SUBARU", model: "Outback", body: "Wagon", doors: 5, displacementL: 2.5, cylinders: 4 });
    const other = ["Recommended for you", "2026 Subaru Outback Premium", "$38,995", "12 miles", `VIN: ${outback(1)}`, "Rebuilt title", "Example Subaru - Marion, IL"];
    const page = pageOf(U, { title: "2013 Toyota Camry Hybrid LE Sedan", fuel: "Hybrid", price: 8_900, miles: 98_000, vin: camry(1), more: other });
    await find([page]);
    const c = w.found[0];
    expect(w.found).toHaveLength(1);
    expect([c.car.year, c.car.make, c.car.model, c.price, c.car.miles, c.vin]).toEqual([2013, "Toyota", "Camry", 8_900, 98_000, camry(1)]);
    expect(c.car.titleBranded).toBeUndefined();
    const b = await same(U, page.t);
    expect(b.gates.identity).toBe("pass");
    expect(b.gates.title).not.toBe("fail");
    // The page's own VIN is the Outback's: two identities, kept apart, and nothing goes on.
    const V = "https://dealer2.example/used/2";
    const mixed = pageOf(V, { title: "2013 Toyota Camry Hybrid LE Sedan", fuel: "Hybrid", price: 8_900, miles: 98_000, vin: outback(2) });
    await find([mixed]);
    const m = await same(V, mixed.t);
    const s = await surfaces(V);
    expect([s.x!.r.car.make, s.x!.r.car.model, m.gates.identity]).toEqual(["Toyota", "Camry", "conflict"]);
    expect(["excluded", "review"]).toContain(m.status);
    expect(s.row!.name).toContain("Toyota Camry");
    expect(JSON.stringify(s.row)).not.toMatch(/Toyota Outback|Subaru Camry/);
    expect(w.phone).toEqual([]);
  });

  row(2, "clean badges of other cars beside VIN 4T1BD1FK2EU110362; four accidents put in by hand", {}, async () => {
    const vin = "4T1BD1FK2EU110362";
    w.decodes[vin] = { year: 2014, make: "TOYOTA", model: "Camry", transmission: "Automatic", transmissionKind: "automatic", ...HYBRID };
    const badges = ["Recommended for you", "2014 Honda Civic", "$13,190", "No accidents", "Clean title", "One owner", "Example Honda - Doylestown, PA"];
    const page = pageOf(U, { title: "2014 Toyota Camry Hybrid XLE", price: 11_278, miles: 106_055, vin, fuel: "Hybrid", more: badges });
    await find([page]);
    const b = await same(U, page.t);
    expect([b.gates.accidents, b.gates.title, b.gates.owners, b.status]).toEqual(["pending", "pending", "pending", "checking"]);
    expect((await surfaces(U)).ai!.lines.some((l) => /accident|title|owner/.test(l.o.field))).toBe(false);
    // Injected for this test: not a lookup of the real car.
    expect(attach(U, reportText({ vin, car: "2014 Toyota Camry Hybrid", accident: ["4 accidents reported", "11/24/2023    Accident reported: minor damage"] })).ok).toBe(true);
    const a = await same(U, page.t);
    expect([a.gates.accidents, a.status]).toEqual(["fail", "excluded"]);
    expect((await surfaces(U)).report!.reasons.join(" ")).toMatch(/4 accidents/);
  });

  row(3, "$14,876 + $85 + $37, a $14,998 total said twice, $214 a month and other cars", {}, async () => {
    const vin = camryHybrid(2016, "G")(1);
    const ad = { title: "2016 Toyota Camry Hybrid LE Sedan", vin, miles: 80_000, fuel: "Hybrid", price: "$14,998", fees: "Price breakdown\nVehicle price $14,876\nDocumentation fee $85\nElectronic filing fee $37\nTotal price $14,998\nPrice includes all dealer fees\nEst. $214/mo", more: ["Total price $14,998", "Recommended for you", "2019 Toyota Camry SE", "$18,500", "$305/mo", "Example Toyota - Trenton, NJ"] };
    const page = pageOf(U, ad);
    await find([page]);
    const b = await same(U, page.t);
    expect(b.cash).toBe("$14,998 cash");
    // A dealer's own charge can be named like the state's: the printed total still stands.
    const V = "https://dealer2.example/used/2";
    await find([pageOf(V, { ...ad, vin: camryHybrid(2016, "G")(2), price: "$15,998", fees: "Sale Price $14,825\nDoc Fee + $999\nPrivate Tag - Electronic Filing + $174\nTotal Price $15,998", more: [] })]);
    expect((await surfaces(V)).board!.cash).toBe("$15,998 cash");
    const m = (await surfaces(U)).facts!.money!;
    expect(m.lines.filter((l) => l.amount && [85, 37, 122, 214].includes(l.amount.low))).toEqual([]);
    await find([pageOf(U, { ...ad, more: [...ad.more, ""].slice(0, 1).concat("Accident reported", ...ad.more.slice(1)) })]);
    const a = await same(U);
    expect([a.cash, a.gates.accidents, a.status]).toEqual(["$14,998 cash", "fail", "excluded"]);
  });

  row(4, "$11,966, then a required $999 found on a later page", {}, async () => {
    const title = "2014 Honda Accord Hybrid EX-L Sedan";
    const ad = { title, vin: accordHybrid(1), price: 11_966, miles: 90_000, fuel: "Hybrid" };
    // 11:30 at night: the note waits for 7 AM.
    vi.setSystemTime(Date.parse("2026-12-28T04:30:00Z"));
    await find([...likeCards(accordHybrid, { title, miles: 90_000, fuel: "Hybrid" }, -600), pageOf(U, ad)]);
    const before = await same(U, pageOf(U, ad).t);
    expect(before.cash).toBe("$11,966 cash");
    expect([standingOf(U)!.flag, w.inbox.length, w.phone.length]).toEqual(["lead", 1, 0]);
    vi.setSystemTime(Date.parse("2026-12-28T06:00:00Z"));
    const page = pageOf(U, { ...ad, fees: "A mandatory dealer fee of $999 is not included in the price" });
    await find([page]);
    const b = await same(U, page.t);
    expect(b.cash).toBe("$12,965 cash");
    expect((await surfaces(U)).facts!.money!.lines.filter((l) => l.amount?.low === 999)).toHaveLength(1);
    vi.setSystemTime(Date.parse("2026-12-28T12:05:00Z"));
    await flush(held);
    await go();
    // What reaches the phone is today's cost, never the one from before the fee.
    expect(w.phone.filter((n) => n.body.includes(before.delivered.split(" ")[0]))).toEqual([]);
    expect(told()).toEqual(["Promising, still checking"]);
    expect(w.phone[0].body).toContain((await surfaces(U)).board!.delivered);
  });

  row(5, "no miles, then 183k in the words, then a feed's zero", {}, async () => {
    const vin = mazdaVin(1);
    await find([cardOf(U, { vin, miles: null, price: 6_500 })]);
    expect(w.found[0].car.miles).toBeNull();
    const page = pageOf(U, { vin, miles: null, price: 6_500, more: ["Description", "Well kept, 183k miles, runs great"] });
    later(HOUR);
    await find([page]);
    const zero = "https://www.cars.com/vehicledetail/syn-zero/";
    later(HOUR);
    await find([cardOf(U, { vin, miles: 0, price: 6_500 }), cardOf(zero, { vin, miles: 0 }), ...likeCards()]);
    expect(w.found[0].car.miles).toBe(183_000);
    const b = await same(U, page.t);
    const s = await surfaces(U);
    expect(s.row!.miles).toContain("183,000");
    expect(s.x!.decision.gates!.find((g) => g.id === "value")!.state).not.toBe("pass");
    expect(b.status).not.toBe("best");
    // The zero-mile copy is no bargain either: its miles are said as not known.
    const z = await surfaces(zero);
    expect(z.board!.gates.offer).not.toBe("pass");
    expect(z.row!.miles).not.toMatch(/^0 /);
    expect(w.phone).toEqual([]);
  });

  row(6, "a 29 MPG Corolla, automatic and manual, beside a 30+ MPG sedan and a 50 MPG hatch", {}, async () => {
    const corolla = maker("2T1BU4EE0DC", { year: 2013, make: "TOYOTA", model: "Corolla", displacementL: 1.8, cylinders: 4 });
    const stick = maker("2T1BU4EE0DC", { year: 2013, make: "TOYOTA", model: "Corolla", displacementL: 1.8, cylinders: 4, transmission: "Manual", transmissionKind: "manual" });
    const prius = maker("JTDKN3DU0D5", { year: 2013, make: "TOYOTA", model: "Prius", body: "Hatchback/Liftback/Notchback", doors: 5, ...HYBRID, displacementL: 1.8 });
    const at = (n: number) => `https://dealer${n}.example/used/${n}`;
    const pages: Card[] = [
      pageOf(at(1), { title: "2013 Toyota Corolla LE Sedan", vin: corolla(1), price: 8_000 }),
      pageOf(at(2), { title: "2013 Toyota Corolla LE Sedan", vin: stick(2), price: 7_500, gearbox: "5-speed manual" }),
      pageOf(at(3), { vin: mazdaVin(3), price: 9_500 }),
    ];
    await find(pages);
    const gone = await find([pageOf(at(4), { title: "2013 Toyota Prius Two", vin: prius(4), price: 8_000, fuel: "Hybrid" })]);
    // Its year has no Corolla at 30, so it never reaches the list; pasted, his answer says why.
    const auto = await surfaces(at(1));
    expect(auto.board === null || auto.board.status === "excluded").toBe(true);
    const said = await pasted(pages[0].t);
    expect([said!.gates.transmission, said!.gates.mpg, said!.answer.status]).toEqual(["pass", "fail", "Ruled out"]);
    const man = await surfaces(at(2));
    // Known at the page: a manual never reaches the list, and the listing he pastes says why.
    expect(man.board === null || man.board.status === "excluded").toBe(true);
    expect((await pasted(pages[1].t))!.gates.transmission).toBe("fail");
    const ok = await same(at(3), pages[2].t);
    expect([ok.gates.body, ok.gates.mpg, ok.gates.transmission, ok.status]).toEqual(["pass", "pass", "pass", "checking"]);
    expect(JSON.stringify([gone.left, gone.out])).toMatch(/sedan|body/);
    const hatch = await pasted(pageOf(at(4), { title: "2013 Toyota Prius Two", vin: prius(4), price: 8_000, fuel: "Hybrid" }).t);
    expect([hatch!.gates.body, hatch!.gates.mpg, hatch!.answer.status]).toEqual(["fail", "pass", "Ruled out"]);
    expect((await surfaces(at(4))).board?.status ?? "excluded").toBe("excluded");
  });

  row(7, "three previous owners, four in all, four previous", { manual: "a pasted ad carries no report: the owner count is asserted from the attached one" }, async () => {
    const at = (n: number) => `https://dealer${n}.example/used/${n}`;
    const say = ["3 previous owners", "4 total owners", "4 previous owners", "4 owners"];
    await find(say.map((_, k) => pageOf(at(k + 1), { vin: mazdaVin(k + 1), dealer: `Lot ${k + 1}` })));
    say.forEach((owners, k) => expect(attach(at(k + 1), reportText({ vin: mazdaVin(k + 1), owners })).ok).toBe(true));
    const got: string[] = [];
    for (let k = 0; k < say.length; k++) { const b = await same(at(k + 1)); got.push(`${say[k]}: ${b.gates.owners}, ${b.status}`); }
    expect(got).toEqual(["3 previous owners: pass, checking", "4 total owners: pending, checking", "4 previous owners: fail, excluded", "4 owners: pending, checking"]);
  });

  row(8, "one Carfax on three sites against the original that disagrees", { manual: "the check reads one page at a time, so copies can't meet there" }, async () => {
    const vin = mazdaVin(1);
    const clean = ["CARFAX", "No accidents reported", "Clean title", "1 owner", "Vehicle history data provided by Carfax on 12/20/2026."];
    const sites = ["https://www.cars.com/vehicledetail/syn-1/", "https://www.truecar.com/used-cars-for-sale/listing/syn-1/", "https://www.autotrader.com/cars-for-sale/vehicle/syn-1"];
    const pages = sites.map((u) => withHistory(pageOf(u, { vin }), clean));
    const origins = async (u: string) => { const s = await surfaces(u); const o = evidenceOf(s.x!.r, { now: new Date(), twins: s.p!.input.decided.map((x) => x.r) }).observations; return { by: independentOrigins(o, "accidents"), groups: groupEvents(o).filter((g) => g.field === "accidents").length }; };
    await find(pages.slice(0, 1));
    const one = await same(sites[0]);
    const alone = await origins(sites[0]);
    await find(pages);
    const three = await same(sites[0]);
    // Two more copies prove nothing more.
    expect(alone.by).toEqual(["carfax"]);
    expect(await origins(sites[0])).toEqual(alone);
    expect(three.gates).toEqual(one.gates);
    expect(attach(sites[0], reportText({ vin, accident: ["1 accident reported", "11/24/2023    Accident reported: minor damage"] })).ok).toBe(true);
    const b = await same(sites[0]);
    expect((await origins(sites[0])).by).toEqual(["carfax"]);
    expect(["fail", "conflict"]).toContain(b.gates.accidents);
    expect(["excluded", "review"]).toContain(b.status);
    expect((await surfaces(sites[0])).row!.conflicts.join(" ")).toMatch(/Accidents:/);
    // The same on the copies: the original is about the VIN, not about one site.
    for (const u of sites.slice(1)) expect((await surfaces(u)).board!.gates.accidents).toBe(b.gates.accidents);
  });

  row(9, "the PC sleeps, the cloud takes over, the PC's old job comes back, and a job is sent twice", { manual: "nothing is saved by a pasted ad, so no worker can race it" }, async () => {
    const vin = mazdaVin(1);
    w.token = 1;
    await find([...likeCards(), pageOf(U, { vin, price: 13_000 })], { token: 1 });
    w.token = 2;
    later(HOUR);
    await find([pageOf(U, { vin, price: 12_900 })], { token: 2 });
    const was = JSON.stringify(w.found);
    const old = await find([pageOf(U, { vin, price: 9_000 })], { token: 1 });
    expect([old.status, old.stale, JSON.stringify(w.found) === was]).toEqual([409, true, true]);
    const runs = w.runs.length;
    expect((await run(held, { token: 1 })).status).toBe(409);
    expect([w.runs.length, w.phone.length, w.outbox.length]).toEqual([runs, 0, 0]);
    for (let k = 0; k < 2; k++) { await find([pageOf(U, { vin, price: 12_900 })], { token: 2 }); await run(held, { token: 2 }); }
    expect(w.found.filter((r) => r.url === U)).toHaveLength(1);
    expect(w.found.find((r) => r.url === U)!.prices.map((p) => p.p)).toEqual([13_000, 12_900]);
    await same(U);
    expect(told()).toEqual(["Promising, still checking"]);
  });

  row(10, "bad news between the note's making and its sending, and after it", { manual: "a pasted ad queues no note" }, async () => {
    const vin = mazdaVin(1);
    const hurt = reportText({ vin, accident: ["1 accident reported", "11/24/2023    Accident reported: minor damage"] });
    vi.setSystemTime(Date.parse("2026-12-28T04:30:00Z"));
    await find([...likeCards(), pageOf(U, { vin, price: 13_000 })]);
    await go();
    expect([w.inbox.length, w.phone.length]).toEqual([1, 0]);
    attach(U, hurt);
    vi.setSystemTime(Date.parse("2026-12-28T12:05:00Z"));
    await flush(held);
    await same(U);
    expect(w.phone).toEqual([]);
    // Another car: told first, then the news. One correction, however often the PC asks.
    const V = "https://dealer2.example/used/2", vin2 = mazdaVin(2);
    await find([pageOf(V, { vin: vin2, price: 13_100, dealer: "Second Motors" })]);
    await go();
    expect(told()).toEqual(["Promising, still checking"]);
    attach(V, reportText({ vin: vin2, accident: ["1 accident reported", "11/24/2023    Accident reported: minor damage"] }));
    for (let k = 0; k < 3; k++) { later(HOUR); await go(); await flush(held); }
    await same(V);
    expect(told()).toEqual(["Promising, still checking", "Correction"]);
    expect(w.phone[1].body).toMatch(/1 accident/);
  });

  row(11, "151 VINs, a page that breaks off, a restart and the pages in reverse", { manual: "one pasted ad has no order" }, async () => {
    const cars = Array.from({ length: 151 }, (_, k) => pageOf(`https://lot${k}.example/used/${k}`, { vin: mazdaVin(k + 1), price: k === 77 ? 13_300 : 14_000 + (k % 19) * 100, miles: 45_000 + (k === 77 ? 0 : k % 13) * 700, dealer: `Lot number ${String.fromCharCode(65 + (k % 26))}${String.fromCharCode(65 + Math.floor(k / 26))}` }));
    const win = cars[77].u;
    const pages = Array.from({ length: 4 }, (_, k) => cars.slice(k * 40, k * 40 + 40));
    const all = async (order: Card[][]) => {
      reset();
      w.schedule = OIL_ONLY;
      for (const p of order) await find(p);
      attach(win, reportText({ vin: mazdaVin(78) }));
      held = await deepNow([win]);
      await go();
      const s = await same(win);
      const { p, row: r } = await surfaces(win);
      return { stored: w.found.map((x) => x.vin).sort(), eligible: p!.input.decided.map((x) => `${x.r.vin} ${x.decision.outcome} ${x.decision.reason}`).sort(), best: p!.board.best?.key, why: r!.answers.map((a) => a.a), s, notes: w.phone.map((n) => `${n.title} ${n.body}`) };
    };
    const once = await all(pages);
    const broken = await all([pages[0], pages[1].slice(0, 7), ...[...pages].reverse().map((p) => [...p].reverse())]);
    expect(new Set(once.stored).size).toBe(151);
    expect(once.best).toBe(mazdaVin(78));
    expect(broken).toEqual(once);
  });

  row(12, "a documented car passes once, damage takes it back at once, a blank refresh changes nothing", {}, async () => {
    const vin = mazdaVin(1), page = pageOf(U, { vin, price: 13_000 });
    w.schedule = OIL_ONLY;
    await find([...likeCards(), page]);
    attach(U, reportText({ vin }));
    await checkAll([U]);
    await go();
    const b = await same(U, page.t);
    expect(b.status).toBe("best");
    const s = await surfaces(U);
    expect(s.p!.board.best?.key).toBe(vin);
    for (const g of s.x!.decision.gates!) if (g.state === "pass") expect(`${g.id} ${proven(g, s.facts!.evidence, vin)}`).toBe(`${g.id} true`);
    for (let k = 0; k < 3; k++) { later(HOUR); await find([cardOf(U, { vin, price: 13_000 })]); await go(); await flush(held); }
    expect(told()).toEqual(["Passed every check"]);
    later(HOUR);
    attach(U, reportText({ vin, days: 1, accident: ["Damage Report", "12/20/2026    Damage reported: minor damage"] }));
    await go();
    const d = await same(U, page.t);
    expect([d.status, d.gates.accidents, (await surfaces(U)).p!.board.best]).toEqual(["excluded", "fail", null]);
    expect(told()).toEqual(["Passed every check", "Correction"]);
    // Blank: the card again, the page without a history, a clean copy on another site, and a clean report of an older day.
    for (const c of [[cardOf(U, { vin, price: 13_000 })], [page], [withHistory(pageOf("https://www.cars.com/vehicledetail/syn-1/", { vin, price: 13_000 }), ["CARFAX", "No accidents reported", "Clean title", "Vehicle history data provided by Carfax on 12/27/2026."])]]) {
      later(HOUR);
      await find(c);
      await checkAll([U]);
      await go();
      const x = await same(U);
      expect([x.status, x.gates.accidents]).toEqual(["excluded", "fail"]);
    }
    attach(U, reportText({ vin, days: 6 }));
    expect((await same(U)).status).toBe("excluded");
    expect(told()).toEqual(["Passed every check", "Correction"]);
  });

  row(13, "no owner, no phone, another car's paper, another account's report", { manual: "asserted signed out below: it answers from the ad alone and reads nobody's rows" }, async () => {
    const vin = mazdaVin(1);
    secondOwner();
    w.schedule = OIL_ONLY;
    await find([...likeCards(), pageOf(U, { vin, price: 13_000 })]);
    attach(U, reportText({ vin }));
    // Another account can't file on his listing, nor he with another car's report; and nobody's key is nobody's data.
    expect(attach(U, reportText({ vin }), OTHER).ok).toBe(false);
    const before = JSON.stringify(w.found);
    expect(attach(U, reportText({ vin: mazdaVin(2) }))).toMatchObject({ ok: false, message: expect.stringContaining("not this car's VIN") });
    expect(JSON.stringify(w.found)).toBe(before);
    expect((await ask({ op: "run", key: `vvc_${"c".repeat(48)}`, report: {} })).status).toBe(401);
    expect((await ask({ op: "add", search: MARKER, items: [pageOf(U, { vin, price: 1_000 })] }, OTHER)).status).toBe(404);
    expect(JSON.stringify(w.found)).toBe(before);
    // The same car in the other account: its own row, without his report.
    await find([pageOf(U, { vin, price: 13_000 })], {}, OTHER);
    await checkAll([U]);
    await go();
    const mine = await same(U);
    const theirs = await surfaces(U, OTHER);
    expect([mine.gates.accidents, theirs.board!.gates.accidents, theirs.board!.status]).toEqual(["pass", "pending", "checking"]);
    expect(JSON.stringify([theirs.report, theirs.ai!.lines])).not.toMatch(/No accidents|1 previous owner|attached|paste[d ]+report/i);
    await run([], {}, OTHER);
    expect(w.phone.filter((n) => n.to === OTHER)).toEqual([]);
    // Signed out, the report's data is nobody's: no car, no board.
    w.login = null;
    const out = await surfaces(U, null as unknown as string);
    expect([out.board, out.report]).toEqual([null, null]);
    expect(await pasted(adText({ vin }))).toBeNull();
    w.login = OWNER;
    // No phone: nothing is said to be sent, and nothing counts as told.
    reset();
    w.schedule = OIL_ONLY;
    w.devices = [];
    await find([...likeCards(), pageOf(U, { vin: mazdaVin(1), price: 13_000 })]);
    expect((await run([])).pushed).toBeNull();
    expect([w.phone, w.outbox, w.inbox]).toEqual([[], [], []]);
    expect(KEY[OWNER]).not.toBe(KEY[OTHER]);
  });
});

describe("an ordinary day with nothing to recommend", () => {
  it("ten real-looking ads without papers: no pick, no note, and the board says why", async () => {
    await find(Array.from({ length: 10 }, (_, k) => pageOf(`https://lot${k}.example/used/${k}`, { vin: mazdaVin(k + 1), price: 14_000 + k * 150, dealer: `Lot ${"ABCDEFGHIJ"[k]}`, fees: null })));
    await run([]);
    const { p } = await surfaces("https://lot0.example/used/0");
    expect([p!.board.best, p!.board.others.length, p!.board.counts.best, p!.board.total, w.phone.length]).toEqual([null, 0, 0, 10, 0]);
    expect(p!.board.empty).toBeTruthy();
    expect(p!.board.groups.reduce((n, g) => n + g.total, 0)).toBe(10);
  });
});

describe("counterexamples from the code itself", () => {
  it("a price in Canadian dollars or pesos is no US price, on a card, a page and a pasted ad", async () => {
    const money = ["CAD $13,000", "C$13,000", "$13,000 CAD", "$13,000 Canadian", "MXN $214,000", "$214,000 MXN"];
    await find(money.map((price, k) => pageOf(`https://lot${k}.example/used/${k}`, { vin: mazdaVin(k + 1), price })));
    expect(w.found.map((r) => r.price)).toEqual([]);
    for (const price of money) expect((await pasted(adText({ vin: mazdaVin(1), price })))?.gates.offer ?? "none", price).not.toBe("pass");
    // The control: a dealer in California, and "US$", are dollars.
    await find([pageOf(U, { vin: mazdaVin(9), price: "Riverside, CA $13,000" }), pageOf("https://lot9.example/used/9", { vin: mazdaVin(10), price: "US$13,000" })]);
    expect(w.found.map((r) => r.price)).toEqual([13_000, 13_000]);
  });

  it("an ad that never says its fuel is compared like any other once NHTSA's record settles it", async () => {
    const page = pageOf(U, { vin: mazdaVin(1), price: 13_000, fuel: null });
    await find([...likeCards(), page]);
    const b = await same(U);
    expect((await surfaces(U)).x!.r.car.hybrid ?? null).toBeNull();
    expect([b.gates.value, standingOf(U)!.flag]).toEqual(["pass", "lead"]);
  });

  it("a listing whose VIN is corrected after its note: the note is taken back, and the old car's paper doesn't move to the new VIN", async () => {
    const [a, z] = [mazdaVin(1), mazdaVin(2)];
    await find([...likeCards(), pageOf(U, { vin: a, price: 13_000 })]);
    attach(U, reportText({ vin: a }));
    await go();
    expect(told()).toEqual(["Promising, still checking"]);
    later(HOUR);
    await find([pageOf(U, { vin: z, price: 13_000 })]);
    const b = await same(U);
    expect([b.vin, b.gates.accidents, b.gates.owners]).toEqual([z, "pending", "pending"]);
    for (let k = 0; k < 2; k++) { later(HOUR); await go(); await flush(held); }
    expect(told().filter((x) => x === "Correction")).toHaveLength(1);
    expect(w.phone.find((n) => n.title.startsWith("Correction"))!.body).toMatch(/another VIN/);
  });

  it("a car near home at the usual price, the others far away: the board and the phone say the same", async () => {
    await find([...likeCards().map((c) => ({ ...c, g: [34.05, -118.24] as [number, number], t: c.t.replace("Newark, NJ", "Los Angeles, CA") })), pageOf(U, { vin: mazdaVin(1), price: 14_050 })]);
    const b = await same(U);
    expect(b.gates.identity).toBe("pass");
    // Far away and dear, but with its Carfax attached: the same car on both.
    const far = "https://like6.example/used/6";
    attach(far, reportText({ vin: mazdaVin(56) }));
    expect((await same(far)).gates).toMatchObject({ identity: "pass", accidents: "pass" });
  });

  it("miles in kilometers are turned into miles or not known, never read as miles", async () => {
    const say = ["Mileage: 150,000 km", "150,000 kilometers", "Odometer: 150,000 KM", "150,000 kms", "150 000 km", "150k km"];
    await find(say.map((x, k) => pageOf(`https://lot${k}.example/used/${k}`, { vin: mazdaVin(k + 1), miles: null, more: [x] })));
    const got = w.found.map((r) => r.car.miles);
    expect(got).toHaveLength(say.length);
    for (const [k, m] of got.entries()) expect(m === null || Math.abs(m! - 93_206) < 200, `${say[k]}: ${m}`).toBe(true);
  });

  it("the rules paused while notes are being sent: the batch in hand ends, and nothing after it goes out", async () => {
    vi.setSystemTime(Date.parse("2026-12-28T04:30:00Z"));
    await find([...likeCards(), ...[1, 2, 3].map((k) => pageOf(`https://dealer${k}.example/used/${k}`, { vin: mazdaVin(k), price: 13_000 + k * 20, dealer: `Dealer ${"ABC"[k - 1]}` }))]);
    await go();
    const queued = w.inbox.length;
    vi.setSystemTime(Date.parse("2026-12-28T12:05:00Z"));
    w.onSend = () => { w.searches.forEach((s) => { if (s.id === MARKER) s.active = false; }); };
    await flush(held);
    const sent = w.phone.length;
    expect([queued, sent]).toEqual([3, 3]);
    const fourth = pageOf("https://dealer4.example/used/4", { vin: mazdaVin(4), price: 12_400, dealer: "Dealer D" });
    expect((await find([fourth])).status).not.toBe(200);
    await go();
    await flush(held);
    expect(w.phone.length).toBe(sent);
    // On again: only the car nobody was told about.
    w.onSend = null;
    w.searches.forEach((s) => { s.active = true; });
    later(HOUR);
    await find([fourth]);
    await go();
    expect(w.phone.slice(sent).map((n) => n.title)).toEqual([expect.stringContaining("$12,400")]);
  });
});

/** Saved, so a failure can be run again: BREAK_SEED=<number> tries another, BREAK_ORDERS=<number> more of them. */
const SEED = Number(process.env.BREAK_SEED ?? 20261230);
const ORDERS = Number(process.env.BREAK_ORDERS ?? 8);
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
const shuffled = <T,>(xs: T[], roll: () => number) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(roll() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const RANK = { best: 4, checking: 3, review: 2, excluded: 1, unavailable: 0 } as Record<string, number>;

describe(`any order (seed ${SEED})`, () => {
  const vin = () => mazdaVin(1);
  const NAME = "2016 Mazda Mazda3 i Touring Sedan";
  const COPY = "https://www.cars.com/vehicledetail/syn-1/";
  const CLEAN = ["CARFAX", "No accidents reported", "Clean title", "1 owner", "Vehicle history data provided by Carfax on 12/20/2026."];
  /** What the PC knows of the listing's page, sent with every run. */
  let listed: object[] = [];
  const see = async (status: number, main = "") => { listed = ((await ask({ op: "listed", listed, checks: [{ url: U, status, final: U, title: NAME, h1: NAME, main, n: 4_000, expect: { year: 2016, model: "Mazda3", vin: vin() } }] })) as { entries?: object[] }).entries ?? []; };
  const step = () => run(held, { listed }, OWNER, { listed });

  it("price, reports, bad news, blank reads, a copy, gone, back and retries: one final answer, and bad news never undone", async () => {
    const roll = dice(SEED);
    const damage = ["Damage Report", "12/20/2026    Damage reported: minor damage"];
    const events: Record<string, () => Promise<unknown> | unknown> = {
      "price down": () => find([pageOf(U, { vin: vin(), price: 12_900 })]),
      "price back up": () => find([cardOf(U, { vin: vin(), price: 13_000 })]),
      "clean report, older": () => attach(U, reportText({ vin: vin(), days: 9 })),
      "damage report, newer": () => attach(U, reportText({ vin: vin(), days: 1, accident: damage })),
      "blank card": () => find([cardOf(U, { vin: vin(), price: 13_000, miles: null })]),
      "clean copy": () => find([withHistory(pageOf(COPY, { vin: vin(), price: 13_000 }), CLEAN)]),
      "gone": () => see(410),
      "deep check": () => checkAll([U]),
      "retry": async () => { await step(); await step(); },
    };
    const finals = new Map<string, string>();
    let toldFirst = 0;
    for (let n = 0; n < ORDERS; n++) {
      vi.setSystemTime(T0);
      reset();
      [held, listed] = [[], []];
      w.schedule = OIL_ONLY;
      await find([...likeCards(), pageOf(U, { vin: vin(), price: 13_000 })]);
      const order = shuffled(Object.keys(events), roll);
      let bad = false;
      for (const e of order) {
        later(HOUR / 4);
        await events[e]();
        await step();
        bad ||= e === "damage report, newer";
        const s = await surfaces(U);
        if (bad) expect([s.board!.gates.accidents, ["excluded", "unavailable"].includes(s.board!.status)], `after ${e} in ${order.join(" > ")}`).toEqual(["fail", true]);
      }
      // The same last facts whatever came before: listed again, at $13,000, and its deep check made again on them.
      later(HOUR);
      await see(200, `${NAME}\n$13,000\nVIN: ${vin()}`);
      await find([pageOf(U, { vin: vin(), price: 13_000 })]);
      await checkAll([U]);
      await step();
      finals.set(JSON.stringify((await surfaces(U)).board), order.join(" > "));
      expect(standingOf(U)!.said!.status).toBe("excluded");
      const heads = told();
      expect(heads.filter((h) => h === "Correction").length, order.join(" > ")).toBeLessThanOrEqual(1);
      if (heads.some((h) => h !== "Correction")) { toldFirst++; expect(heads.at(-1), order.join(" > ")).toBe("Correction"); }
    }
    expect([...finals.keys()], [...finals.values()].join("\n")).toHaveLength(1);
    // He was told of it first in some orders, so taking it back was tried.
    expect(toldFirst).toBeGreaterThan(0);
  }, 120_000);

  it("good evidence taken away one piece at a time never makes a car stand better", async () => {
    const roll = dice(SEED + 1);
    const good: [string, RegExp][] = [["owners", /previous owner/], ["use", /personal vehicle/], ["accidents", /No Issues Reported|No accidents or damage/], ["title", /^(?:Guaranteed|No Problem|Damage Brands|Salvage \|)/], ["recalls", /No open recalls/], ["service", /Oil and filter/], ["date", /as of \d/]];
    const seen = async (without: string[]) => {
      reset();
      held = [];
      w.schedule = OIL_ONLY;
      await find([...likeCards(), pageOf(U, { vin: vin(), price: 13_000 })]);
      attach(U, reportText({ vin: vin() }).split("\n").filter((l) => !good.some(([k, re]) => without.includes(k) && re.test(l))).join("\n"));
      await checkAll([U]);
      await go();
      return (await surfaces(U)).board!;
    };
    for (let n = 0; n < 4; n++) {
      const order = shuffled(good.map(([k]) => k), roll);
      let was = await seen([]);
      expect(was.status).toBe("best");
      for (let k = 1; k <= order.length; k++) {
        const is = await seen(order.slice(0, k));
        const why = `without ${order.slice(0, k).join(", ")}`;
        expect(RANK[is.status], why).toBeLessThanOrEqual(RANK[was.status]);
        for (const g of Object.keys(is.gates) as GateId[]) if (is.gates[g] === "pass") expect(was.gates[g], `${g} ${why}`).toBe("pass");
        was = is;
      }
      expect(was.status).not.toBe("best");
    }
  }, 120_000);

  it("copies of one report never count as more sources, and a required fee never makes a saving bigger", async () => {
    const roll = dice(SEED + 2);
    const sites = shuffled([COPY, "https://www.truecar.com/used-cars-for-sale/listing/syn-1/", "https://www.autotrader.com/cars-for-sale/vehicle/syn-1", "https://www.cargurus.com/details/123456789"], roll);
    await find([...likeCards(), withHistory(pageOf(U, { vin: vin(), price: 13_000 }), CLEAN)]);
    const at = async () => { const s = await surfaces(U); return { by: independentOrigins(evidenceOf(s.x!.r, { now: new Date(), twins: s.p!.input.decided.map((x) => x.r) }).observations, "accidents"), gates: s.board!.gates }; };
    const first = await at();
    for (const u of sites) { await find([withHistory(pageOf(u, { vin: vin(), price: 13_000 }), CLEAN)]); expect(await at(), u).toEqual(first); }
    const cost = async (fee: number) => {
      reset();
      await find([...likeCards(), pageOf(U, { vin: vin(), price: 13_000, ...(fee ? { fees: `A mandatory dealer fee of $${fee.toLocaleString("en-US")} is not included in the price` } : {}) })]);
      const m = (await surfaces(U)).facts!.money!;
      return { low: m.delivered.low, high: m.delivered.high ?? Infinity, strong: m.comps.strong };
    };
    const base = await cost(0);
    let lost = false;
    for (const fee of Array.from({ length: 8 }, () => 100 + Math.floor(roll() * 2_900)).sort((a, b) => a - b)) {
      const x = await cost(fee);
      // A fee too large for the fee reader to take at its word leaves the cost open ("or more"), never lower.
      expect([x.low >= base.low, x.high >= base.high + fee - 1, x.strong && (lost || !base.strong)], `$${fee}: ${JSON.stringify([base, x])}`).toEqual([true, true, false]);
      lost ||= !x.strong;
    }
    expect([base.strong, lost]).toEqual([true, true]);
  }, 120_000);
});
