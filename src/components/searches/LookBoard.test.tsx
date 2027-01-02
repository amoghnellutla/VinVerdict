import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { firstRows, START, type LookPrefs } from "@/lib/searches/look-state";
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
const names = (html: string) => [...html.matchAll(/<h[34] class="min-w-0[^>]*>([^<]+)</g)].map((m) => m[1].slice(-1)).join("");

describe("Have a look", () => {
  it("twelve cars: ten shown, all twelve reachable, the count is the cars", () => {
    const twelve = [..."ABCDEFGHIJKL"].map((k) => lookRow(k));
    const html = draw(lookView(twelve));
    expect(names(html)).toBe("ABCDEFGHIJ");
    expect(text(html)).toContain("Have a look 12 cars");
    expect(text(html)).toContain("Show all (12)");
    expect(names(draw(lookView(twelve), { all: true }))).toBe("ABCDEFGHIJKL");
    expect(text(draw(lookView(seven)))).not.toContain("Show all");
  });

  it("a closed row: car, its price with fees and what that leaves out, miles first, its evidence, its listing, its report and one button", () => {
    const html = draw(lookView([lookRow("A")]));
    expect(text(html)).toContain("2018 Toyota Yaris iA A $8,900 before taxes and registration 102,300 mi · 35 MPG · Raleigh, NC Fair price · Title documented · No accidents reported");
    expect(html).toMatch(/<a href="https:\/\/www\.cars\.com\/vehicledetail\/A\/" target="_blank" rel="noopener noreferrer"[^>]*><span>Open listing on Cars\.com/);
    expect(html).toMatch(/<a href="\/reports\/car\?key=A"[^>]*><span>Full report/);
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

  it("a filter narrows every list, says how many match of how many, and clears", () => {
    const view = lookView([lookRow("A"), lookRow("B", { titled: false }), lookRow("W", { section: "waiting", titled: false })]);
    expect(names(draw(view))).toBe("ABW");
    const html = draw(view, { filters: ["titled"] });
    expect(names(html)).toBe("A");
    const t = text(html);
    expect(t).toContain("1 car of 3 matches: Remove filter: Clean title on record");
    expect(t).toContain("Waiting for a better price 0 of 1");
    expect(t).toContain("Clear filters");
    expect(t).toContain("Have a look 2 cars ");
  });

  it("a filter's count covers every list under the heading, so it never says 5 of 1", () => {
    const u = (k: string, o: Parameters<typeof lookRow>[1] = {}) => lookRow(k, { section: "investigating", group: "unconfirmed", check: "done", cleanHistory: false, ...o });
    const view = lookView([u("A", { first: true }), u("B", { first: true }), u("C"), u("D", { unpriced: true }), u("E", { high: true }), u("F", { titled: false })]);
    expect(text(draw(view, { filters: ["titled"] }))).toContain("History unconfirmed 5 of 6 ");
    expect(text(draw(view))).toContain("History unconfirmed 6 ");
  });

  it("a 269,000-mile car with a record and a fee missing isn't put forward: it's under Higher mileage, one tap away", () => {
    const high = lookRow("H", { section: "investigating", group: "pending", sort: { miles: 269_000 } });
    const html = draw(lookView([high]));
    expect(text(html)).not.toContain("Not verified yet");
    expect(text(html)).toMatch(/other checks pending 1 .*Higher mileage 1 · 200,000 miles or more.*Yaris iA H/);
    expect(html.indexOf("<details")).toBeLessThan(html.indexOf("Yaris iA H"));
    // Beside one with fewer miles, that one is in sight and this one isn't.
    const both = text(draw(lookView([lookRow("P", { section: "investigating", group: "pending" }), high])));
    expect(both).toContain("other checks pending 2 · 1 above");
    expect(both.indexOf("Yaris iA P")).toBeLessThan(both.indexOf("Higher mileage"));
    expect(both.indexOf("Higher mileage")).toBeLessThan(both.indexOf("Yaris iA H"));
  });

  const lead = (k: string, o: Parameters<typeof lookRow>[1] = {}) => lookRow(k, { section: "investigating", group: "unconfirmed", check: "needed", cleanHistory: false, titled: false, words: [{ text: "History unconfirmed", tone: "warn" }, { text: "Check needed", tone: "plain" }], ...o });
  it("nothing verified: says so, then the ones to check first, each marked unconfirmed, with its report one tap away when there's a link", () => {
    const view = lookView([lead("F", { first: true, free: { url: "https://www.carfax.com/x", label: "Carfax" } }), lead("T", { first: true, closed: "TrueCar" }), lead("S", { first: true, ask: "Could you send the Carfax?" }), lead("U"), lead("H", { high: true, sort: { miles: 269_000 } })]);
    const html = draw(view, { shown: ["unconfirmed", "worn"] });
    const t = text(html);
    expect(t).toContain("Have a look No verified lower-mileage matches yet.");
    expect(t).toContain("Check these first Nobody has confirmed their history, so these aren't recommendations.");
    expect(names(html)).toBe("FTSUH");
    expect(html.match(/<span class="text-warn">History unconfirmed<\/span>/g)).toHaveLength(5);
    // In the order to do them: its report, add it, the ad.
    const card = (k: string) => { const from = t.indexOf(`Yaris iA ${k} $`); return t.slice(from, t.indexOf("Why this car?", from)); };
    expect(card("F")).toMatch(/Open its Carfax.*Add the report.*Open listing on Cars\.com/);
    expect(card("T")).toMatch(/Open its page on TrueCar.*Add the report/);
    expect(card("S")).toMatch(/Copy a message to the seller.*Add the report.*Open listing/);
    expect(html).toMatch(/<a href="https:\/\/www\.carfax\.com\/x" target="_blank" rel="noopener noreferrer"/);
    expect(t).not.toMatch(/\bfree\b|accident-free|verified match\b|recommended/i);
    // One count for all of them, and who has been checked.
    expect(t).toContain("History unconfirmed 5 · 3 above · 5 not checked yet");
    expect(t).toContain("Higher mileage 1 · 200,000 miles or more");
    expect(t).toContain("No accidents reported · other checks pending none");
  });
  it("one with no accidents reported and something missing is in sight without a tap, and counted once", () => {
    const view = lookView([lookRow("P", { section: "investigating", group: "pending", words: [{ text: "No accidents reported", tone: "good" }, { text: "The dealer's fee isn't stated", tone: "warn" }] }), lead("F", { first: true })]);
    const t = text(draw(view));
    expect(t).toMatch(/No accidents reported · other checks pending Not verified yet: what each one still needs is in amber\. .*The dealer's fee isn't stated.*Check these first/);
    expect(t).toContain("other checks pending 1 · 1 above");
  });
  it("only a verified car with very high miles: no lower-mileage match is claimed, and it's one tap away with its count", () => {
    const t = text(draw(lookView([lookRow("H", { high: true })])));
    expect(t).toContain("No lower-mileage matches yet.");
    expect(t).toContain("Higher mileage 1 · 200,000 miles or more");
    expect(t).not.toContain("Have a look 1 car");
  });
  it("every no-accident record is listed with where its car is, an excluded one never as a recommendation", () => {
    const rec = (key: string, where: string, why: string, section: "look" | "excluded") => ({ key, name: `Car ${key}`, miles: "90,000 mi", total: "$8,300", where, why, section, record: "No accidents reported (Carfax, Dec 14, 2026)", report: "/r", url: "https://example.com/1", site: "example.com" });
    const t = text(draw(lookView([], { records: [rec("A", "Have a look", "Nothing is missing", "look"), rec("B", "Excluded", "A record says rental use", "excluded")] })));
    expect(t).toContain("All no-accident records 2");
    expect(t).toContain("Excluded : A record says rental use.");
    expect(t).toContain("An excluded one isn't a recommendation.");
  });
  it("a long list shows 25, then the rest at a tap: never every car at once", () => {
    const html = draw(lookView(Array.from({ length: 45 }, (_, k) => lead(String(k)))), { shown: ["unconfirmed"] });
    expect(html.match(/<h3/g)).toHaveLength(25);
    expect(text(html)).toContain("Show 20 more (20 not shown)");
  });

  it("the nationwide cars are in a part of their own, and every row there has its place, its paste and its deep check", () => {
    const at = { section: "investigating", group: "unconfirmed", fill: "2018 Toyota Yaris iA\nVIN X" } as const;
    const html = renderToStaticMarkup(<LookBoard view={lookView([lookRow("A")])} nation={lookView([lookRow("N", { ...at, first: true }), lookRow("P", { ...at, noPrice: true, total: "Price not stated", totalNote: "the ad shows $895" })])} onWatch={onWatch} start={START} />);
    const [own, nation] = html.split('<section id="nationwide-reliable"');
    expect(text(own)).toContain("Nationwide: best reliable cars (2)");
    expect(text(own)).not.toContain("Yaris iA N");
    expect(text(nation)).toMatch(/Nationwide: best reliable cars 2 cars.*Check these first.*Yaris iA N.*Price not stated 1/);
    expect(text(nation)).toContain("Price not stated the ad shows $895");
    expect(nation.match(/>Deep check</g)).toHaveLength(2);
    expect(nation.match(/href="\/#listing=/g)).toHaveLength(2);
    expect(html.match(/<section class="card"/g)).toHaveLength(1);
  });

  it("filters that hide everything say so, with one way back", () => {
    const t = text(draw(lookView([lookRow("A")]), { filters: ["private"] }));
    expect(t).toContain("No cars match. 1 car hidden by: Remove filter: Private seller");
    expect(t.match(/Clear filters/g)).toHaveLength(1);
  });

  it("sorted by the cost at home, each row says it, or that it isn't known", () => {
    const t = text(draw(lookView([lookRow("A", { sort: { delivered: null } }), lookRow("B", { sort: { delivered: 10_100 } })]), { sort: "delivered" }));
    expect(t.indexOf("up to about $10,100 at home")).toBeGreaterThan(0);
    expect(t.indexOf("cost at home unknown")).toBeGreaterThan(t.indexOf("up to about $10,100 at home"));
  });

  it("Waiting is folded with its count; the other parts are counts that link to their cars", () => {
    const view = lookView([lookRow("A"), lookRow("W", { section: "waiting" })]);
    view.counts.investigating = 1200;
    const html = draw(view);
    expect(html).toMatch(/<details class="[^"]*"><summary[^>]*><span class="font-semibold">Waiting for a better price<\/span> <span[^>]*>1</);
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

  it("nothing at all: what's missing, the next search, and why", () => {
    const t = text(draw(lookView([], {
      blockers: [{ text: "No title record yet", n: 12, kind: "missing" }, { text: "Its page couldn't be read", n: 3, kind: "failed" }, { text: "Accident reported", n: 1, kind: "ruled-out" }],
      next: "The next search is due about 7:48 PM", saidClean: 4,
    })));
    expect(t).toContain("No verified lower-mileage matches yet. No car found has a dated report that says no accidents were reported, so none is called verified. The next search is due about 7:48 PM.");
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

describe("a long board's first draw", () => {
  it("says how many cars there really are, and sends only the first of each list", () => {
    const whole = lookView(Array.from({ length: 200 }, (_, k) => lookRow(`M${k}`)));
    const html = renderToStaticMarkup(<LookBoard view={firstRows(whole)} rest={Promise.resolve({ own: whole, nation: null })} onWatch={vi.fn()} />);
    expect(html).toContain("200 cars");
    expect(html).toContain("Show all (200)");
    expect(firstRows(whole).rows).toHaveLength(30);
  });
});
