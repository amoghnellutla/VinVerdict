import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { START, type LookPrefs } from "@/lib/searches/look-state";
import { lookRow, lookView } from "@/lib/searches/fixtures/look";
import type { LookView } from "@/lib/searches/look-types";
import type { HeldLists } from "./HeldBoard";

const links: { href: string; prefetch?: boolean }[] = [];
vi.mock("next/link", () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: ReactNode }) => {
    links.push({ href, prefetch });
    return <a href={href} {...rest}>{children}</a>;
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { LookBoard } = await import("./LookBoard");
const { HeldBoard } = await import("./HeldBoard");
const { ProfileGroups } = await import("./ProfileBoard");

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const onWatch = async () => ({ ok: true as const });
const draw = (view: LookView, start: Partial<LookPrefs> = {}) => renderToStaticMarkup(<LookBoard view={view} onWatch={onWatch} start={{ ...START, ...start }} />);
const seven = ["A", "B", "C", "D", "E", "F", "G"].map((k) => lookRow(k));
const names = (html: string) => [...html.matchAll(/<h3[^>]*>([^<]+)</g)].map((m) => m[1].slice(-1)).join("");

describe("Have a look", () => {
  it("seven cars: five shown, all seven reachable, the count is the cars", () => {
    const html = draw(lookView(seven));
    expect(names(html)).toBe("ABCDE");
    expect(text(html)).toContain("Have a look 7 cars");
    expect(text(html)).toContain("Show all 7");
    expect(names(draw(lookView(seven), { all: true }))).toBe("ABCDEFG");
    expect(text(draw(lookView(seven.slice(0, 5))))).not.toContain("Show all");
  });

  it("a closed row: car, price, facts, one line with what's open about it, its listing and one button", () => {
    const html = draw(lookView([lookRow("A")]));
    expect(text(html)).toContain("2018 Toyota Yaris iA A $8,900 102,300 mi · 35 MPG · Raleigh, NC Fair price · Title documented · Accident history unconfirmed");
    expect(html).toMatch(/<a href="https:\/\/www\.cars\.com\/vehicledetail\/A\/" target="_blank" rel="noopener noreferrer"[^>]*><span>Open listing on Cars\.com/);
    expect(text(html)).not.toContain("Why it stands out");
    expect(html).toContain('aria-expanded="false"');
  });

  it("one row open: its answers, its target, the same car elsewhere at its own price, and what he can do", () => {
    links.length = 0;
    const a = lookRow("A", { target: { price: 7900, text: "Price would need to fall by $1,000" }, others: [{ url: "https://www.autotrader.com/cars-for-sale/vehicle/1", site: "Autotrader", money: "$9,200 + $499 fee", note: "Seen yesterday" }] });
    const html = draw(lookView([a, lookRow("B")]), { open: "A" });
    const t = text(html);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    const panel = html.match(/aria-expanded="true" aria-controls="([^"]+)"/)![1];
    expect(html).toContain(`<div id="${panel}" class=`);
    for (const s of ["Why it stands out", "Why it missed Best", "What happens next", "Price would need to fall by $1,000", "$9,200 + $499 fee · Seen yesterday", "Last seen 1 hour ago. Price read 5 hours ago.", "Watch price", "Full report", "Download PDF"]) expect(t).toContain(s);
    expect(html).toContain('href="https://www.autotrader.com/cars-for-sale/vehicle/1"');
    // Opening a row, or drawing the board, asks the server for nothing.
    expect(links.every((l) => l.prefetch === false)).toBe(true);
    expect(links.map((l) => l.href)).toEqual(expect.arrayContaining([a.report, a.pdf]));
  });

  it("a watched car says so and can be stopped", () => {
    const t = text(draw(lookView([lookRow("A", { watch: { at: "2026-12-30T12:00:00Z", text: "Watching since Dec 30" } })]), { open: "A" }));
    expect(t).toContain("Stop watching");
    expect(t).toContain("Watching since Dec 30");
  });

  it("an address that isn't a web page is never a link, and words are never markup", () => {
    const html = draw(lookView([lookRow("A", { url: "javascript:alert(1)", name: "<img src=x onerror=alert(1)>" })]));
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img");
  });

  it("the title filter lists every price with each car's own section named; the filter shows and clears", () => {
    const view = lookView([lookRow("A"), lookRow("W", { section: "waiting", words: [{ text: "Overpriced", tone: "warn" }] }), lookRow("I", { section: "investigating" })]);
    expect(names(draw(view))).toBe("AW");
    const html = draw(view, { filters: ["titled"] });
    expect(names(html)).toBe("AWI");
    const t = text(html);
    expect(t).toContain("Waiting for a better price · Overpriced");
    expect(t).toContain("Still investigating · Fair price");
    expect(t).toContain("3 cars across every section match: Remove filter: Documented clean title, any price");
    expect(t).toContain("Clear filters");
    expect(t).toContain("Have a look 1 car ");
  });

  it("filters that hide everything say so, with one way back", () => {
    const t = text(draw(lookView([lookRow("A")]), { filters: ["private"] }));
    expect(t).toContain("No cars match these filters.");
    expect(t.match(/Clear filters/g)).toHaveLength(1);
    expect(t).not.toContain("No car is ready");
  });

  it("sorted by the cost at home, each row says it, or that it isn't known", () => {
    const t = text(draw(lookView([lookRow("A", { sort: { delivered: null } }), lookRow("B", { sort: { delivered: 10_100 } })]), { sort: "delivered" }));
    expect(t.indexOf("about $10,100 at home")).toBeGreaterThan(0);
    expect(t.indexOf("cost at home unknown")).toBeGreaterThan(t.indexOf("about $10,100 at home"));
  });

  it("Waiting is folded with its count; the other parts are counts that link to their cars", () => {
    const view = lookView([lookRow("A"), lookRow("W", { section: "waiting" })]);
    view.counts.investigating = 1200;
    const html = draw(view);
    expect(html).toMatch(/<details class="[^"]*"><summary[^>]*>Waiting for a better price <span[^>]*>1</);
    expect(html).toMatch(/<a href="\/searches\/held#investigating"[^>]*><span class="link">Still investigating<\/span> <span[^>]*>1,200</);
    expect(text(html)).toContain("Excluded none");
  });

  it("each link to the held page has its section there, once, with and without the nationwide lists", () => {
    const view = lookView([], { saidClean: 1 });
    view.counts.investigating = view.counts.excluded = 1;
    const wanted = [...draw(view).matchAll(/href="\/searches\/held#([^"]+)"/g)].map((m) => m[1]);
    expect(wanted).toEqual(["investigating", "excluded", "seller-says"]);
    const row = { key: "k", name: "2018 Toyota Yaris iA", money: "$8,900", meta: "", reason: "r", action: "a", tally: "t", offers: null, report: "/reports/car?vin=1", free: null, url: "https://www.cars.com/vehicledetail/1/" };
    const lists: HeldLists = { titles: [], finish: [], ready: [], review: [], checking: [row], hurt: [], said: [row], ask: [], moved: [], ruledOut: [], excluded: [{ ...row, why: "w" }], gone: [], totals: { titles: 0, review: 0, checking: 1, ready: 0, hurt: 0, excluded: 1, said: 1 } };
    const held = (anchors: boolean) => renderToStaticMarkup(<HeldBoard view={{ counts: { best: 0, review: 0, checking: 2, excluded: 1, unavailable: 0 }, total: 3, since: null, coverage: [], picks: [] }} lists={lists} anchors={anchors} />);
    const groups = renderToStaticMarkup(<ProfileGroups groups={(["promising", "checking", "excluded"] as const).map((id) => ({ id, title: id, total: 1, note: null, rows: [], more: 0 }))} />);
    for (const html of [held(true), groups + held(false)]) for (const id of wanted) expect(html.split(`id="${id}"`), id).toHaveLength(2);
  });

  it("nothing to look at: the main reason, the next search, and one link", () => {
    const t = text(draw(lookView([], {
      blockers: [{ text: "No title record yet", n: 12, kind: "missing" }, { text: "Its page couldn't be read", n: 3, kind: "failed" }, { text: "Accident reported", n: 1, kind: "ruled-out" }],
      next: "The next search is due about 7:48 PM", saidClean: 4,
    })));
    expect(t).toContain("No car is ready to look at yet. Most often: No title record yet (12 cars). The next search is due about 7:48 PM.");
    expect(t).toContain("Still missing something No title record yet: 12 cars Couldn't be checked Its page couldn't be read: 3 cars Ruled out Accident reported: 1 car");
    expect(t).toContain("4 cars have only the seller's word for a clean title");
    expect(t).not.toContain("Sort");
  });

  it("a car past its time is never drawn as a car; when all are, the board says the page is old", () => {
    const old = { until: "2026-12-30T17:00:00Z" };
    const t = text(draw(lookView([lookRow("A", old), lookRow("B")])));
    expect(t).toContain("2018 Toyota Yaris iA A isn't listed here any more. Not confirmed lately. Full report");
    expect(t).toContain("Have a look 1 car ");
    const all = draw(lookView([lookRow("A", old)]));
    expect(text(all)).toContain("These cars haven't been confirmed lately.");
    expect(all).not.toContain("cars.com");
  });
});
