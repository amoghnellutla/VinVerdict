import { describe, expect, it } from "vitest";
import { CALL_TEXT } from "@/lib/buyer-report/report";
import { bundle, carKey, carOnly, nextAt, quietHours, recommends, toInbox, validTz, zoned, type DueRow } from "./policy";
import { wire } from "./send";

const NY = "America/New_York";
const LA = "America/Los_Angeles";
const at = (iso: string) => new Date(iso);
const strong = { title: "Strong candidate: 2019 Camry Hybrid LE", lines: ["Title: Clean (verified)", "Price: $15,000"], url: "https://www.craigslist.org/view/d/x/1/" };
const digestItem = { line: "Closer look: 2017 Accord Hybrid EX-L, $13,300", url: "https://www.facebook.com/marketplace/item/123/" };

describe("when a phone note is due (urgent now but never at night, the rest at 12 PM)", () => {
  it("knows a time zone, and falls back to New York for anything else", () => {
    expect(validTz(LA)).toBe(LA);
    expect(validTz("Mars/Olympus")).toBe(NY);
    expect(validTz(42)).toBe(NY);
    expect(validTz("x".repeat(80))).toBe(NY);
  });
  it("a local hour in a zone, across a daylight-saving change", () => {
    expect(zoned(2026, 12, 13, 7, NY).toISOString()).toBe("2026-12-13T12:00:00.000Z"); // EST
    expect(zoned(2026, 7, 1, 7, NY).toISOString()).toBe("2026-07-01T11:00:00.000Z"); // EDT
    expect(zoned(2026, 3, 8, 12, NY).toISOString()).toBe("2026-03-08T16:00:00.000Z"); // the morning clocks spring forward
  });
  it("the next 7 AM / 12 PM: today's if it's still ahead, else tomorrow's", () => {
    expect(nextAt(at("2026-12-13T05:30:00Z"), NY, 7).toISOString()).toBe("2026-12-13T12:00:00.000Z"); // 12:30 AM
    expect(nextAt(at("2026-12-13T16:30:00Z"), NY, 12).toISOString()).toBe("2026-12-13T17:00:00.000Z"); // 11:30 AM: today's noon
    expect(nextAt(at("2026-12-13T17:30:00Z"), NY, 12).toISOString()).toBe("2026-12-14T17:00:00.000Z"); // 12:30 PM: tomorrow's
  });
  it("quiet hours are 11 PM to 7 AM on his phone's clock", () => {
    expect(quietHours(at("2026-12-13T04:30:00Z"), NY)).toBe(true); // 11:30 PM
    expect(quietHours(at("2026-12-13T11:59:00Z"), NY)).toBe(true); // 6:59 AM
    expect(quietHours(at("2026-12-13T12:00:00Z"), NY)).toBe(false); // 7:00 AM
    expect(quietHours(at("2026-12-13T03:30:00Z"), NY)).toBe(false); // 10:30 PM
    expect(quietHours(at("2026-12-13T06:30:00Z"), LA)).toBe(false); // 10:30 PM in LA, 1:30 AM in NY
  });
  it("by day an urgent note is due now; the digest at 12 PM; each car keyed without www or a trailing slash", () => {
    const now = at("2026-12-13T19:48:00Z"); // 2:48 PM in NY
    const items = toInbox({ urgent: [strong], digest: [digestItem], messages: { [strong.url]: "Hi, is it still available?" } }, now, NY);
    expect(items).toEqual([
      { kind: "urgent", title: strong.title, lines: strong.lines, url: strong.url, message: "Hi, is it still available?", car_key: "deal:15000:craigslist.org/view/d/x/1", due_at: now.toISOString() },
      { kind: "digest", title: digestItem.line, lines: [], url: digestItem.url, message: null, car_key: "deal:13300:facebook.com/marketplace/item/123", due_at: "2026-12-14T17:00:00.000Z" },
    ]);
  });
  it("a car noted as To check can still be announced when it qualifies, and again when it gets cheaper", () => {
    const key = (line: string) => toInbox({ urgent: [], digest: [{ line, url: digestItem.url }] }, at("2026-12-13T19:48:00Z"), NY)[0].car_key;
    const keys = ["To check: 2016 Camry Hybrid, $12,100", "Good deal: 2016 Camry Hybrid, $12,100", "Good deal: 2016 Camry Hybrid, $11,900"].map(key);
    expect(new Set(keys).size).toBe(3);
    expect(key("Good deal: 2016 Camry Hybrid, $11,900, 90k mi")).toBe(keys[2]);
  });
  it("at night an urgent note waits for 7 AM, and the morning's digest is today's 12 PM", () => {
    const now = at("2026-12-13T06:48:00Z"); // 1:48 AM in NY
    const [u, d] = toInbox({ urgent: [strong], digest: [digestItem] }, now, NY);
    expect(u.due_at).toBe("2026-12-13T12:00:00.000Z");
    expect(d.due_at).toBe("2026-12-13T17:00:00.000Z");
  });
  it("a link that isn't https is kept as text, never as a link", () => {
    const [u] = toInbox({ urgent: [{ ...strong, url: "javascript:alert(1)" }], digest: [] }, at("2026-12-13T19:48:00Z"), NY);
    expect(u.url).toBeNull();
  });
  it("carKey reads any address", () => {
    expect(carKey("https://WWW.Example.com/a/b/")).toBe("example.com/a/b");
    expect(carKey("not a url")).toBe("not a url");
  });
});

describe("what the phone is sent", () => {
  const row = (id: number, kind: DueRow["kind"], title: string, lines: unknown = []): DueRow => ({ id, kind, title, lines, url: null, created_at: "2026-12-13T12:00:00Z" });
  it("each urgent note on its own, opening its place in the inbox", () => {
    expect(bundle([row(7, "urgent", strong.title, strong.lines)])).toEqual([
      { title: strong.title, body: "Title: Clean (verified)\nPrice: $15,000", url: "/alerts#n7", tag: "vv-7", ids: [7], urgent: true },
    ]);
  });
  it("a busy night: the first three, then one for the rest", () => {
    const rows = [1, 2, 3, 4, 5].map((i) => row(i, "urgent", `Strong candidate: car ${i}`));
    const out = bundle(rows);
    expect(out.map((p) => p.title)).toEqual(["Strong candidate: car 1", "Strong candidate: car 2", "Strong candidate: car 3", "And 2 more cars for you"]);
    expect(out[3]).toMatchObject({ url: "/alerts", ids: [4, 5], body: "Strong candidate: car 4\nStrong candidate: car 5" });
  });
  it("the digest is one notification, at most six lines and a count of the rest", () => {
    const rows = Array.from({ length: 8 }, (_, i) => row(10 + i, "digest", `Closer look: car ${i}`));
    const [p] = bundle(rows);
    expect(p.title).toBe("Today's cars: 8 to look at");
    expect(p.body.split("\n")).toHaveLength(7);
    expect(p.body.endsWith("and 2 more in VinVerdict")).toBe(true);
    expect(p).toMatchObject({ url: "/alerts", urgent: false, ids: rows.map((r) => r.id) });
  });
  it("lines that aren't text are dropped; nothing due sends nothing", () => {
    expect(bundle([row(1, "urgent", "x", [1, null, "Price: $9,000"])])[0].body).toBe("Price: $9,000");
    expect(bundle([row(1, "urgent", "x", "oops")])[0].body).toBe("Tap to see it.");
    expect(bundle([])).toEqual([]);
  });
  it("the wire format carries the icon's unread number only when there is one (at most 99)", () => {
    const p = bundle([row(7, "urgent", "t")])[0];
    expect(JSON.parse(wire(p))).toEqual({ title: "t", body: "Tap to see it.", url: "/alerts#n7", tag: "vv-7" });
    expect(JSON.parse(wire(p, 3)).badge).toBe(3);
    expect(JSON.parse(wire(p, 400)).badge).toBe(99);
    expect(JSON.parse(wire(p, 0)).badge).toBeUndefined();
  });
});

it("a deep check that speaks for buying is a recommendation, held to the board; one that doesn't isn't", () => {
  const said = [CALL_TEXT.buy, CALL_TEXT["buy-if"], CALL_TEXT["not-as-listed"], CALL_TEXT.skip].map((c) => `2014 Toyota Camry Hybrid XLE: ${c}`);
  expect(said.map((t) => recommends(`Deep check: ${t}`))).toEqual([true, true, false, false]);
  // The good calls are what a withdrawn note's title leaves out; a call against buying stays.
  expect(said.map(carOnly)).toEqual(["2014 Toyota Camry Hybrid XLE", "2014 Toyota Camry Hybrid XLE", said[2], said[3]]);
});
