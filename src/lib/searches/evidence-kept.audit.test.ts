/**
 * Nothing known about a car is lost on the way to the decision: lists are read to their end (or said not to be), and bad
 * news about a VIN counts wherever it was read: a listing outside the search, in a paused one, not seen for weeks, or
 * saved under another link. Each has its control: the same car without it is a pick. Made-up VINs; no network.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vinCheckDigit } from "@/lib/vin";
import { decide, twinsByVin } from "./eligibility";
import { deepOk } from "./fixtures/deep-ok";
import { collectorFound, readAll } from "./read-all";
import { profileSearchInput } from "@/lib/profile/policy";
import { reviewFound, sightingsOf, VIN_MATCH_TEXT, type Reviewed, type Sighting } from "./review";
import { reviewForUrls } from "./review-urls";
import { backing } from "./run-view";
import type { FoundListing, FoundRow } from "./store";
import { readPage } from "@/lib/buyer-report/page";
import { parseListing } from "@/lib/listing/parse";
import { keepPageReads, type SavedSearch } from "./match";

// Supabase faked as it answers: at most 1,000 rows a request, whatever the limit asked for.
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], failAt: 0, failFrom: 0, calls: 0, updates: [] as Record<string, unknown>[] }));
vi.mock("@/lib/supabase/server", () => {
  const query = () => {
    let rows = [...db.rows];
    let limit = 1_000;
    let count = false;
    let update: Record<string, unknown> | null = null;
    const q: Record<string, unknown> = {
      select: (_: string, o?: { count?: string }) => ((count = o?.count === "exact"), q),
      eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
      in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
      gte: (k: string, v: string) => ((rows = rows.filter((r) => Date.parse(String(r[k])) >= Date.parse(v))), q),
      gt: (k: string, v: number) => ((rest = (r) => Number(r[k]) > v), q),
      lt: (k: string, v: number) => ((rest = (r) => Number(r[k]) < v), q),
      ilike: () => q,
      order: (k: string, o?: { ascending?: boolean }) => (rows.sort((a, b) => (o?.ascending === false ? -1 : 1) * (Number(a[k]) - Number(b[k]))), q),
      limit: (n: number) => ((limit = Math.min(n, 1_000)), q),
      range: (a: number, b: number) => ((rows = rows.slice(a, b + 1)), q),
      update: (x: Record<string, unknown>) => ((update = x), q),
      insert: async () => ({ error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok: (x: unknown) => unknown) => {
        db.calls++;
        if (update) return db.updates.push(update), ok({ data: rows, error: null });
        if (db.failAt === db.calls || (db.failFrom && db.calls >= db.failFrom)) return ok({ data: null, error: { code: "57014", message: "timeout" } });
        const total = rows.length;
        // The sightings' own columns, as their select names them.
        const data = rows.filter(rest).slice(0, limit).map((r) => ({ ...r, firstSeen: r.first_seen, lastSeen: r.last_seen, ...((c) => ({ miles: c.miles, history: c.history, accident: c.accident, titleBranded: c.titleBranded }))((r.car ?? {}) as Record<string, unknown>) }));
        return ok({ data, error: null, count: count ? total : null });
      },
    };
    let rest: (r: Record<string, unknown>) => boolean = () => true;
    return q;
  };
  return { createSupabase: async () => ({ from: query }) };
});
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("./vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, OK])) }));
const { addReport, listFound, upsertFound, vinSightings } = await import("./store");

const OK = { valid: true, status: "decoded" as const, year: 2016, make: "TOYOTA", model: "Camry" };
const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const vinAt = (n: number) => {
  const v = `4T1BD1FK0GU${200_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const clean = { accidents: 0, title: "clean" as const, provider: "AutoCheck" as const, asOf: ago(3).slice(0, 10), channel: "history-section" as const };
const SEARCH = { id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2017, maxPrice: 15_000, maxMiles: 130_000, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540", active: true, lastDealerRun: null } as unknown as SavedSearch;
const row = (n: number, o: Partial<Omit<FoundListing, "car">> & { car?: object } = {}): FoundListing =>
  ({
    id: n, searchId: 1, url: `https://site${n}.example.com/car/${n}`, source: "cars.com", price: 12_000 + n * 50, vin: vinAt(n), prices: [{ p: 12_000 + n * 50, at: ago(1) }], firstSeen: ago(2), lastSeen: ago(0.1), track: null,
    ...o,
    car: { year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 90_000 + n * 100, seller: "dealer", dealer: `Dealer ${n} Motors`, feesIncluded: true, cleanTitle: null, accident: null, state: "NJ", history: clean, ...(o.car ?? {}), vin: o.vin === undefined ? vinAt(n) : o.vin },
  }) as unknown as FoundListing;
const lot = Array.from({ length: 12 }, (_, k) => row(k + 1));
const VINS = Object.fromEntries(Array.from({ length: 40 }, (_, k) => [vinAt(k), OK]));
/** Car 1 as the board judges it: every row, its sightings, its twins, a finished deep check. */
const judge = (rows: FoundListing[], extra: Sighting[] = [], o: { unread?: boolean; deep?: null } = {}) => {
  const reviewed = reviewFound(rows, SEARCH, { vins: VINS, sightings: [...sightingsOf(rows), ...extra], now: NOW, unread: o.unread });
  const r = reviewed.find((x) => (x.vin ?? "") === vinAt(1))!;
  return { r, reviewed, d: decide(r, { now: NOW, twins: twinsByVin([{ reviewed }]).get(vinAt(1)), deep: o.deep === null ? undefined : deepOk(r, NOW) }) };
};
const raw = (f: FoundListing): Record<string, unknown> => ({ ...f, search_id: f.searchId, first_seen: f.firstSeen, last_seen: f.lastSeen }) as unknown as Record<string, unknown> & FoundRow;

beforeEach(() => Object.assign(db, { rows: [], failAt: 0, failFrom: 0, calls: 0, updates: [] }));

it("control: car 1 with nothing against it anywhere is a pick", () => expect(judge(lot).d).toMatchObject({ outcome: "best" }));

it("a VIN that NHTSA says is another car, or that fails its check digit, is never a pick, whatever else is clean", () => {
  const as = (info: object) => reviewFound(lot, SEARCH, { vins: { ...VINS, [vinAt(1)]: { ...OK, ...info } }, sightings: sightingsOf(lot), now: NOW }).find((x) => x.vin === vinAt(1))!;
  const codeOf = (r: Reviewed) => decide(r, { now: NOW, deep: deepOk(r, NOW) }).code;
  expect(codeOf(as({}))).toBe("best");
  for (const info of [{ year: 2012 }, { make: "HONDA" }, { model: "Corolla" }, { valid: false }]) expect(codeOf(as(info))).toBe("stop");
  expect(codeOf(as({ year: null, make: null, model: null, status: "no-answer" }))).toBe("vin-no-answer");
});

describe("bad news about a VIN counts wherever it was read", () => {
  const accident = { accidents: 1, provider: "AutoCheck", asOf: "2026-06-01", channel: "history-section" };
  it("a listing of it that's over his price: its accident counts, its good words don't, its price is no other offer", () => {
    const over = (history: object) => row(30, { vin: vinAt(1), price: 17_900, car: { history, miles: 90_100 } });
    expect(judge([...lot, over(accident)]).d).toMatchObject({ outcome: "review", code: "accident" });
    // Control, and good news isn't carried over: with no history of its own, car 1 isn't cleared by the other listing's.
    const bare = lot.map((x) => (x.id === 1 ? row(1, { car: { history: undefined } }) : x));
    expect(judge([...bare, over(clean)]).d).toMatchObject({ outcome: "checking", code: "history-missing" });
  });
  it("his sixth attached report never pushes out one with bad news", async () => {
    const report = (n: number, accidents: number) => ({ facts: { accidents, provider: "Carfax" as const }, at: ago(n), label: `report ${n}`, vin: vinAt(1) });
    db.rows = [raw(row(1, { track: { status: null, quote: null, note: "", at: ago(1), reports: [report(1, 0), report(2, 0), report(3, 0), report(4, 0), report(5, 0), report(6, 2)] } as never }))];
    await addReport(1, report(0, 0));
    expect((db.updates[0].track as { reports: { label: string }[] }).reports.map((x) => x.label)).toEqual(["report 0", "report 1", "report 2", "report 3", "report 4", "report 6"]);
  });
  it("one seen weeks ago, or in a paused search: an accident, a branded title, an odometer problem, his report on it", () => {
    const old = (o: object) => ({ ...sightingsOf([row(30, { vin: vinAt(1), price: 12_050, lastSeen: ago(60), firstSeen: ago(70), car: { miles: 80_000, ...o } })])[0] });
    expect(judge(lot, [old({ history: clean })]).d.outcome).toBe("best");
    expect(judge(lot, [old({ history: accident })]).d.code).toBe("accident");
    expect(judge(lot, [old({ history: undefined, accident: "reported" })]).d.code).toBe("accident");
    expect(judge(lot, [old({ titleBranded: true })]).d.code).toBe("branded");
    expect(judge(lot, [old({ history: { odometerProblem: true, provider: "Carfax" } })]).d.code).toBe("odometer");
    const report = { facts: { accidents: 2, provider: "Carfax" as const }, at: ago(60), label: "your attached Carfax", vin: vinAt(1) };
    expect(judge(lot, [{ ...old({ history: undefined }), track: { history: null, nicb: null, status: null, reports: [report] } }]).d.code).toBe("accident");
    expect(judge(lot, [{ ...old({ history: undefined }), track: { history: null, nicb: null, status: null, reports: [{ ...report, vin: vinAt(2) }] } }]).d.outcome).toBe("best");
  });
});

describe("one listing saved under two links is one listing", () => {
  const again = (o: Parameters<typeof row>[1] = {}) => row(31, { vin: vinAt(1), url: "https://site1.example.com/car/1?sid=abc", lastSeen: ago(4), firstSeen: ago(9), price: 14_200, ...o, car: { miles: 90_100, ...(o.car ?? {}) } });
  it("its older price isn't another offer, and its history goes on", () => {
    const before = again();
    const { r, d } = judge([...lot, before]);
    expect(d).toMatchObject({ outcome: "best" });
    expect(d.price.offers).toHaveLength(1);
    expect(r).toMatchObject({ price: 12_050, firstSeen: before.firstSeen });
    // Edited since to fewer miles, it still says so: the same listing had 3,000 more.
    expect(judge([...lot, again({ car: { miles: 93_100 } })]).d.code).toBe("odometer");
  });
  it("control: another site at that price is another offer", () => expect(judge([...lot, again({ url: "https://other.example.com/x" })]).d.outcome).not.toBe("best"));
  it("what the older read reported stays, and so does Not interested, on the row he marked", () => {
    expect(judge([...lot, again({ car: { accident: "reported" } })]).d.code).toBe("accident");
    const passed = judge([...lot, again({ track: { status: "passed", quote: null, note: "", at: ago(4) } })]);
    expect(passed.d.code).toBe("passed");
    expect(passed.r).toMatchObject({ id: 31, price: 12_050 });
  });
});

describe("one address, another car", () => {
  it("a dealer site that names the car after the ?: two cars stay two", () => {
    const two = [row(1, { url: "https://dealer.example.com/car?id=1" }), row(2, { url: "https://dealer.example.com/car?id=2" }), ...lot.slice(2)];
    const { reviewed } = judge(two);
    expect(reviewed.flatMap((r) => [r, ...(r.merged ?? [])]).map((r) => r.vin).sort()).toEqual(two.map((x) => x.vin).sort());
  });
  it("another VIN at a stored address takes nothing from the car that was there: not its clean history, not its accident, not its VIN", () => {
    const page = (history: object, accident: string | null) => ({ url: "u", car: { ...row(1).car, adText: "its page", history, accident } as never });
    const next = { url: "u", vin: vinAt(2), car: { ...row(2).car, history: undefined } };
    const [fromClean] = keepPageReads([next], [page(clean, null)]);
    expect(fromClean).toMatchObject({ vin: vinAt(2), car: { miles: 90_200 } });
    expect(fromClean.car.history).toBeUndefined();
    expect(keepPageReads([next], [page({ accidents: 1 }, "reported")])[0].car.accident).toBeNull();
    // Control: the same car, or a card that names no VIN, keeps what the page said.
    expect(keepPageReads([{ ...next, vin: vinAt(1), car: { ...next.car, vin: vinAt(1) } }], [page({ accidents: 1 }, "reported")])[0].car.accident).toBe("reported");
    expect(keepPageReads([{ ...next, vin: null, car: { ...next.car, vin: null } }], [page({ accidents: 1 }, "reported")])[0]).toMatchObject({ vin: vinAt(1), car: { accident: "reported" } });
  });
});

describe("a listing page's other cars aren't this one", () => {
  const own = "2021 Toyota Camry LE\nPrice $9,900\n30,000 miles\nVIN 4T1C11AK3MU436772";
  const other = "Similar vehicles\n2019 Toyota Camry SE\n$8,999\n1 accident reported, rebuilt title. One owner, clean Carfax";
  // The collector sends the page line by line (tools/auto_collect.py `cap_text`): joined, the parser can't tell them apart.
  it("their rebuilt title, accident, owner and Carfax are theirs; the car's own count", () => {
    expect(parseListing(`${own}\n${other}`)).toMatchObject({ titleStatus: "unknown", accident: "unknown" });
    expect(parseListing(`${own}\nRebuilt title\n${other}`).titleStatus).toBe("rebuilt");
    expect(readPage(`${own}\n${other}`).claims).toMatchObject({ cleanHistory: null, owners: null });
    expect(readPage(`${own}\nOne owner\n${other}\nAll advertised prices exclude a documentation fee of $499.`)).toMatchObject({ docFee: 499, claims: { owners: 1 } });
    // Under another car, a bare fee line can be that car's: only terms the dealer says of every car count there.
    expect(readPage(`${own}\n${other}\nDocumentation fee $499`).docFee).toBeNull();
  });
});

describe("a list that wasn't read to its end is never taken for all of it", () => {
  it("a pick needs every saved listing read; a deep check can still be made", () => {
    expect(judge(lot, [], { unread: true }).d).toMatchObject({ outcome: "checking", code: "records-unread" });
    expect(judge(lot, [], { unread: true, deep: null }).d.code).toBe("deep-needed");
  });
  it("one search that couldn't be read, or was cut, holds the phone notes of the others: they wait", async () => {
    const other = { ...SEARCH, id: 2 };
    const at = (x: { rows: FoundListing[] | null; cut?: boolean }) => reviewForUrls([{ s: SEARCH, rows: lot }, { s: other, ...x }], [lot[0].url], 1_000);
    const deepOf = (r: Reviewed) => deepOk(r, NOW);
    expect(backing([lot[0].url], await at({ rows: [] }), deepOf).size).toBe(0);
    for (const x of [{ rows: null }, { rows: [], cut: true }]) expect(backing([lot[0].url], await at(x), deepOf).get(lot[0].url)).toMatchObject({ wait: true });
  });
  it("nationwide, a car the run didn't name is judged on the same VIN record as on the board; the old searches ask as before", async () => {
    const marker = { ...SEARCH, ...profileSearchInput("08540"), id: 9, active: true } as SavedSearch;
    const says = async (s: SavedSearch) => (await reviewForUrls([{ s, rows: lot }], [], 1_000)).some((r) => r.flags.some((f) => f.text === VIN_MATCH_TEXT));
    expect(await says(marker)).toBe(true);
    expect(await says(SEARCH)).toBe(false);
  });
  it("the collector's 500 cheapest: read on when the function for it is there, else said to be cut", async () => {
    const all = Array.from({ length: 1_300 }, (_, k) => ({ id: k + 1 }));
    const fake = (rows: { id: number }[], paged: boolean) => ({
      rpc: async (fn: string, a: Record<string, unknown>) =>
        fn === "collector_found" ? { data: rows.slice(0, 500), error: null } : paged ? { data: rows.filter((r) => r.id > Number(a.p_after)).slice(0, 1_000), error: null } : { data: null, error: { code: "PGRST202" } },
    });
    expect(await collectorFound(fake(all.slice(0, 499), false), "h", 1)).toMatchObject({ cut: false, rows: { length: 499 } });
    expect(await collectorFound(fake(all, false), "h", 1)).toMatchObject({ cut: true, rows: { length: 500 } });
    expect(await collectorFound(fake(all, true), "h", 1)).toMatchObject({ cut: false, rows: { length: 1_300 } });
    expect(await collectorFound({ rpc: async () => ({ data: null, error: { code: "x" } }) }, "h", 1)).toEqual({ rows: null, cut: true });
  });
  it("a search of 2,300: all of them, in three requests; a page that fails once is read again; one that keeps failing, or too many rows, is an error", async () => {
    db.rows = Array.from({ length: 2_300 }, (_, k) => raw(row(k + 1, { vin: null })));
    const got = await listFound(1);
    expect(got.ok && new Set(got.value.map((x) => x.id)).size).toBe(2_300);
    expect(db.calls).toBe(3);
    Object.assign(db, { calls: 0, failAt: 2 });
    const again = await listFound(1);
    expect(again.ok && new Set(again.value.map((x) => x.id)).size).toBe(2_300);
    Object.assign(db, { calls: 0, failAt: 0, failFrom: 2 });
    expect(await listFound(1)).toEqual({ ok: false, reason: "error" });
    db.failFrom = 0;
    expect((await readAll(async (after) => ({ data: [{ id: (after ?? 0) + 1 }], error: null }), 50)).rows).toBeNull();
  });
  it("a small search costs one request", async () => {
    db.rows = lot.map(raw);
    expect(await listFound(1)).toMatchObject({ ok: true, value: { length: 12 } });
    expect(db.calls).toBe(1);
  });
  it("the VINs' other listings: past 300 VINs, past 1,000 rows, weeks old, with their bad news; any part failing is an error", async () => {
    const vins = Array.from({ length: 450 }, (_, k) => vinAt(1_000 + k));
    db.rows = vins.flatMap((v, k) => [0, 1, 2].map((j) => raw(row(k * 3 + j + 1, { vin: v, lastSeen: ago(60), car: k === 449 && j === 2 ? { history: undefined, accident: "reported" } : {} }))));
    const got = await vinSightings(vins);
    expect(got.ok && got.value.length).toBe(1_350);
    expect(got.ok && got.value.filter((s) => s.news?.accidents === null).map((s) => s.vin)).toEqual([vins[449]]);
    Object.assign(db, { calls: 0, failAt: 3 });
    expect((await vinSightings(vins)).ok).toBe(false);
  });
});

it("the website's dealer search never writes a feed's blank copy over what the listing's page reported", async () => {
  const page = row(1, { car: { adText: "One owner. Accident reported.", accident: "reported", history: { accidents: 1, provider: "Carfax", channel: "history-section" }, miles: 131_000 } });
  db.rows = [raw(page)];
  const feed = row(1, { price: 11_900, car: { history: undefined, accident: "none", miles: 90_000 } });
  expect(await upsertFound(1, [feed])).toEqual({ ok: true, value: 0 });
  expect(db.updates[0]).toMatchObject({ price: 11_900, car: { accident: "reported", miles: 131_000, history: { accidents: 1 } } });
});
