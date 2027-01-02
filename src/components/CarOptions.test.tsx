import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MAX_LISTING_CHARS } from "@/lib/listing/parse";
import { looksLikeCar } from "@/lib/listing/looks-like-car";
import { readListingHash } from "@/lib/bookmarklet";
import { carFill, pasteHref } from "@/lib/listing/paste";
import { deepByListing, deepOption, linkedDeep, listingFill } from "@/lib/searches/car-options";
import type { DeepShown } from "@/lib/searches/deep-result";
import { E1, H1, obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, SEARCHES, surfaces } from "@/lib/searches/replay/harness";
import { listingKey } from "@/lib/searches/run-view";
import type { MarketCar } from "@/lib/deal/market";
import type { InboxRow } from "@/lib/push/store";
import type { LiveListing } from "@/lib/live/parse";
import { buildReport, reportAnchor } from "@/lib/buyer-report/report";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import type { ChipGroup } from "@/components/searches/RunControls";
import { CarOptions } from "./CarOptions";
import { AlertsInbox } from "./push/AlertsInbox";
import { LiveFacts } from "./analyzer/LiveListing";
import { BuyerReportView } from "./reports/BuyerReportView";
import { CarReportView } from "./reports/CarReportView";
import { DeepSection } from "./reports/DeepSection";
import { MarketRows } from "./market/MarketRows";
import type { CarReport } from "@/lib/searches/car-report";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
// The chips open on a tap: here every group's cars are drawn with the real chip row's options.
vi.mock("@/components/searches/RunControls", () => ({
  LeftChips: ({ groups }: { groups: ChipGroup[] }) => <ul>{groups.flatMap((g) => g.cars.map((c) => <li key={c.key}><CarOptions car={c.text} url={c.url} place={c.place ?? null} fill={c.fill} deep={c.deepLink ?? null} /></li>))}</ul>,
  NotInterested: () => null,
}));
const { HeldBoard } = await import("./searches/HeldBoard");
const { SearchResults } = await import("./searches/SearchResults");
const { RunFound } = await import("./searches/RunFound");

const NOW = new Date("2026-12-25T18:00:00Z");
const URL1 = "https://www.facebook.com/marketplace/item/123456/?ref=search&x=a%20b#frag";
/** A car with no deep check has the button that runs it. */
const BUTTON = ">Deep check<";
const count = (html: string, s: string) => html.split(s).length - 1;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** Every paste link's text, read the way the checker reads it. */
const pasted = (html: string) => [...html.matchAll(/href="\/(#listing=[^"]*)"/g)].map((m) => readListingHash(m[1], MAX_LISTING_CHARS));
const done = { priced: true, pageRead: true, pageAgrees: true, vinDecoded: true, milesAgree: true, photos: true, ai: true };
const answer = (url: string, o: Partial<DeepShown> = {}): DeepShown => ({
  key: listingKey(url), url, name: "2016 Toyota Camry Hybrid", price: 12_000, at: "2026-12-24T12:00:00Z", decision: "strong", headline: "Strong candidate.", by: "ai", open: [], report: { call: "buy-if", saved: true },
  reasons: [], confirmed: [], assumptions: [], money: null, todo: [], changeMind: [], priced: true, note: null, done, fitNow: null, corrected: null,
  fit: { year: 2016, make: "Toyota", model: "Camry", hybrid: true, price: 12_000, fee: null, color: null, title: { status: "unknown", from: null }, accident: { status: "unknown", from: null } }, ...o,
});
const mapOf = (...d: DeepShown[]) => new Map(d.map((x) => [x.key, x]));
const found = { url: URL1, alsoOn: [], vin: null, price: 12_000, car: { year: 2016, make: "Toyota", model: "Camry", trim: null, hybrid: true, miles: 90_000, vin: null } as unknown as MarketCar } as never as Parameters<typeof deepOption>[0];

describe("the three options on a car", () => {
  it("names the car in every link, and pastes the address when nothing more is known", () => {
    const html = renderToStaticMarkup(<CarOptions place={null} car="2016 Camry <b>" url={URL1} deep={{ href: "/reports/car?vin=X#deep", note: null }} />);
    expect(text(html).trim()).toBe("Location not stated Open the listing : 2016 Camry &lt;b&gt; Deep check results : 2016 Camry &lt;b&gt; Paste in VinVerdict : 2016 Camry &lt;b&gt;");
    expect(pasted(html)).toEqual([URL1]);
  });
  it("no deep check: a button that runs it, never a dead link; an incomplete one is linked and says so", () => {
    const none = renderToStaticMarkup(<CarOptions place={null} car="c" url={URL1} deep={null} />);
    expect(none).toContain(BUTTON);
    expect(none).not.toContain("Deep check results");
    expect(text(renderToStaticMarkup(<CarOptions place={null} car="c" url={URL1} deep={{ href: "/x#deep", note: "incomplete" }} />))).toContain("(incomplete)");
  });
  it("a visitor's page says nothing about deep checks", () => {
    expect(renderToStaticMarkup(<CarOptions place={null} car="c" url={URL1} />)).not.toMatch(/deep/i);
  });
  it("only a web address becomes a link; a taken-down car keeps its options and says so", () => {
    const bad = renderToStaticMarkup(<CarOptions place={null} car="c" url="javascript:alert(1)" deep={null} />);
    expect(bad).not.toContain("<a ");
    expect(bad).not.toContain("javascript");
    const gone = renderToStaticMarkup(<CarOptions place={null} car="c" url={URL1} deep={null} gone />);
    expect(gone).toContain("Taken down");
    expect(count(gone, "<a ")).toBe(2);
  });
});

describe("the paste", () => {
  it.each([
    URL1,
    "https://newyork.craigslist.org/mnh/cto/d/caf%C3%A9-%E2%9C%93/77.html?a=1&b=#x",
    "https://www.example.com/car/100%/\"quoted\"'s & more?x=<script>",
    "http://dealer.example/inventory/Used+2016+Camry?vin=1&#listing=nested",
  ])("comes back exactly as sent: %s", (u) => {
    expect(readListingHash(new URL(pasteHref(u), "https://v.example").hash, MAX_LISTING_CHARS)).toBe(u);
    expect(looksLikeCar(carFill({ name: "2016 Toyota Camry", price: 12_000, miles: 90_000, url: u }))).toBe(true);
  });
  it("an emoji cut in half doesn't break the link", () => {
    expect(readListingHash(pasteHref("Camry \uD83D 🚗").slice(1), 100)).toBe("Camry  🚗");
  });
  it("a listing's own words go in whole, with the VIN and address they don't mention", () => {
    const r = { ...found, vin: "4T1BD1FK5GU123456", car: { ...found.car, adText: "Rebuilt title, runs great" } };
    expect(listingFill(r)).toBe(`Rebuilt title, runs great\nVIN 4T1BD1FK5GU123456\n${URL1}`);
  });
});

describe("a car's deep check link", () => {
  it("is found by the listing or its other listings, and says when it isn't complete", () => {
    expect(deepOption(found, mapOf(answer(URL1)), NOW)).toEqual({ href: `/reports/car?u=${encodeURIComponent(URL1)}#deep`, note: null });
    const other = "https://dealer.example/1";
    expect(deepOption({ ...found, alsoOn: [{ url: other, source: "x", price: 1 }] } as never, mapOf(answer(other)), NOW)?.note).toBeNull();
    expect(deepOption(found, mapOf(answer(URL1, { done: undefined })), NOW)?.note).toBe("incomplete");
    expect(deepOption({ ...found, price: 13_000 }, mapOf(answer(URL1)), NOW)?.note).toBe("out of date");
    expect(deepOption(found, mapOf(answer(URL1, { decision: "skip" })), NOW)?.note).toBe("advises against it");
    expect(deepOption(found, new Map(), NOW)).toBeNull();
  });
  it("lands on a section that always has something", () => {
    const some = renderToStaticMarkup(<DeepSection d={answer(URL1, { done: undefined })} asking={12_000} now={NOW} full={{ href: "/reports#r-1", at: "2026-12-24T12:00:00Z" }} />);
    expect(some).toContain('id="deep"');
    expect(some).toContain("Deep check incomplete");
    expect(some).toContain('href="/reports#r-1"');
    const none = renderToStaticMarkup(<DeepSection d={null} asking={12_000} now={NOW} full={null} />);
    expect(none).toContain('id="deep"');
    expect(none).toContain("Not deep-checked yet");
    expect(none).not.toContain("/reports#");
  });
});

describe("every surface gives every car its options", () => {
  const deepLink = { href: "/reports/car?vin=A#deep", note: null };
  const row = (key: string, o = {}) => ({ key, name: `Car ${key}`, money: "$1", moneyNote: "", meta: "", report: "/reports/car?vin=A", url: `https://e.example/${key}`, fill: `fill ${key}`, ...o });
  it("the held cars: all kinds of row", () => {
    const review = (k: string, o = {}) => ({ ...row(k, o), concern: "c", use: null, title: "t", price: "p", action: "a", sources: null, message: "m" });
    const checking = (k: string) => ({ ...row(k), reason: "r", action: "a", tally: "t" });
    const view = { counts: { best: 0, review: 1, checking: 3, excluded: 3, unavailable: 1 }, total: 8, since: null, coverage: [], picks: [] };
    const html = renderToStaticMarkup(
      <HeldBoard view={view} lists={{
        ask: [{ ...row("ask"), id: 1, track: null, titleFirst: null, message: "m" }], review: [review("review", { deepLink })], hurt: [review("hurt")], said: [],
        checking: [checking("checking")], ready: [checking("ready")], titles: [], finish: [{ ...row("finish"), summary: "s", action: "a", free: null, paste: "/reports/car?vin=A#paste", message: "m" }],
        moved: [{ ...row("moved"), was: "w", on: "o", now: "n" }], ruledOut: [{ ...row("ruled"), why: "w" }], excluded: [{ ...row("excluded"), why: "w" }], gone: [{ ...row("gone"), when: "w", urls: [] }],
        totals: { titles: 0, review: 1, checking: 2, ready: 1, hurt: 1, excluded: 2, said: 0 },
      }} />,
    );
    const keys = ["ask", "review", "hurt", "checking", "ready", "finish", "moved", "ruled", "excluded", "gone"];
    for (const k of keys) {
      expect(html, k).toContain(`href="https://e.example/${k}"`);
      expect(pasted(html), k).toContain(`fill ${k}`);
    }
    expect(count(html, "Deep check results")).toBe(1);
    // One has its answer, and one taken down has nothing left to check.
    expect([count(html, BUTTON), count(html, "Not deep-checked yet")]).toEqual([keys.length - 2, 1]);
    expect(count(html, "Taken down")).toBe(1);
    expect(html).toContain("Paste a report");
  });
  it("a deep check is found from another site's listing of the same VIN, never another car's", () => {
    const vin = "4T1BD1FK9GU912345";
    const links = deepByListing(mapOf(answer(URL1, { vin })), new Date("2026-12-25T12:00:00Z"), [{ vin, url: "https://www.autotrader.com/cars-for-sale/vehicle/1" }, { vin: "4T1BD1FK2FU912346", url: "https://www.autotrader.com/cars-for-sale/vehicle/2" }]);
    expect(linkedDeep(links, "https://www.autotrader.com/cars-for-sale/vehicle/1")?.href).toContain("#deep");
    expect(linkedDeep(links, "https://other.example.com/x", vin)).not.toBeNull();
    expect(linkedDeep(links, "https://www.autotrader.com/cars-for-sale/vehicle/2", "4T1BD1FK2FU912346")).toBeNull();
  });
  it("what the last run found: every car it lists", () => {
    const st = apply(arrival([obs(E1), obs(H1)]));
    const view = surfaces(st, { now: new Date(at("09:00")) }).view;
    const r = view.left[0].cars[0].r!;
    const html = renderToStaticMarkup(<RunFound view={view} messages={new Map()} deep={mapOf(answer(r.url, { fit: { ...answer(r.url).fit, year: r.car.year ?? null } }))} />);
    const cars = view.worth.length + view.askTitle.length + view.left.reduce((n, g) => n + g.cars.length, 0);
    expect(cars).toBeGreaterThan(1);
    expect(pasted(html)).toHaveLength(cars);
    expect(count(html, "Deep check results") + count(html, BUTTON)).toBe(cars);
    expect(count(html, "Deep check results")).toBe(1);
  });
  it("a search's results: every car, in every list, and an auction lot", () => {
    const st = apply(arrival([obs(E1), obs(H1)]));
    const view = surfaces(st, { now: new Date(at("09:00")) }).view;
    const reviewed = view.left.flatMap((g) => g.cars.map((c) => c.r!));
    const lot = { id: "L", title: "2016 Toyota Camry", year: 2016, make: "Toyota", model: "Camry", hybrid: true, miles: 90_000, vin: null, bid: 500, bidders: 1, endsOn: "2027-01-01", city: "Trenton", state: "NJ", zip: null, url: "https://gsaauctions.gov/1", condition: "runs", openRecall: false, instruction: null, vinMatch: null };
    const html = renderToStaticMarkup(<SearchResults search={{ ...SEARCHES.A, zip: null }} reviewed={reviewed} standing={{}} deepLinks={{ [reviewed[0].id]: deepLink }} auctions={{ lots: [lot as never], turnedDown: [], checked: 1 }} />);
    // One link that opens each card's listing, and its options with it.
    expect(count(html, "Open the listing")).toBeGreaterThan(0);
    expect(pasted(html)).toHaveLength(count(html, "Open the listing") + count(html, "No link to its listing") + 1);
    expect(count(html, "Deep check results") + count(html, BUTTON)).toBe(pasted(html).length);
    expect(html).toContain("Open the lot on GSA Auctions");
    expect(pasted(html).find((t) => t?.includes("gsaauctions"))).not.toContain("$500");
  });
  it("alerts: found and shared notes; a shared one's deep check is the answer drawn in it", () => {
    const note = (id: number, kind: InboxRow["kind"]): InboxRow => ({ id, kind, title: "Worth a closer look: 2020 Camry, $13,300 (fair $12.1k–13.9k), 118k mi", lines: [], url: `https://e.example/${id}`, message: null, created_at: NOW.toISOString(), due_at: NOW.toISOString(), sent_at: NOW.toISOString(), read_at: null });
    const html = renderToStaticMarkup(<AlertsInbox items={[note(1, "digest"), note(2, "shared")]} now={NOW.toISOString()} answers={{ 2: "the answer" }} deep={{ 2: { href: "#deep-n2", note: null } }} />);
    expect(pasted(html)).toEqual(["2020 Camry, $13,300, 118k mi\nhttps://e.example/1", "2020 Camry, $13,300, 118k mi\nhttps://e.example/2"]);
    expect(html).toContain('id="deep-n2"');
    expect(html).toContain('href="#deep-n2"');
    expect(count(html, BUTTON)).toBe(1);
  });
  it("the buyer's report: the car itself and each car beside it", () => {
    const report = buildReport(accordInput({}));
    const id = reportAnchor(report.key);
    const html = renderToStaticMarkup(<BuyerReportView report={report} id={id} deep={deepByListing(mapOf(answer(report.money.alternatives[0].url)), NOW)} />);
    expect(html).toContain(`href="#${id}"`);
    expect(pasted(html)).toHaveLength(1 + report.money.alternatives.length + (report.instead ? 1 : 0));
    expect(count(html, "Deep check results")).toBeGreaterThanOrEqual(2);
  });
  it("the car's own report", () => {
    const rep: CarReport = { name: "2016 Camry", vin: null, revision: "1", at: NOW.toISOString(), pending: [], verdict: { outcome: "checking", head: "h", reasons: [], change: "c" }, price: null, topics: [], message: "" };
    const html = renderToStaticMarkup(<CarReportView rep={rep} listing={{ url: URL1, fill: "facts", deepLink: null, place: null }} />);
    expect(pasted(html)).toEqual(["facts"]);
    expect(html).toContain(BUTTON);
  });
  it("the market table", () => {
    const x = { url: URL1, source: "s", vin: null, price: 1, miles: 2, car: found.car, prices: [], firstSeen: NOW.toISOString(), lastSeen: NOW.toISOString() } as never;
    const html = renderToStaticMarkup(<MarketRows rows={[x]} deep={deepByListing(mapOf(answer(URL1)), NOW)} />);
    expect(count(html, "<a ")).toBe(3);
    expect(linkedDeep({}, "constructor")).toBeNull();
  });
  it("a visitor's check result: open and paste, nothing about deep checks", () => {
    const l = { source: "Auto.dev", vin: "V", year: 2016, make: "Toyota", model: "Camry", trim: null, price: 1, miles: 2, sellerType: "dealer", sellerName: "D", city: null, state: null, url: URL1, carfaxUrl: null, usage: "unknown", removedAt: "2026-12-01", accidentCount: null, certified: false, daysOnMarket: null } as unknown as LiveListing;
    const html = renderToStaticMarkup(<LiveFacts l={l} />);
    expect(pasted(html)).toHaveLength(1);
    expect(html).toContain("Taken down");
    expect(html).not.toMatch(/deep/i);
  });
});
