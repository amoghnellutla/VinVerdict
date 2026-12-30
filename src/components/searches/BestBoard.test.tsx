import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { heldLists } from "@/app/searches/held/lists";
import { boardView, rankWords, type BoardInput, type BoardItem } from "@/lib/searches/board-view";
import { bestAcross } from "@/lib/searches/best";
import { allDeep, deepOk } from "@/lib/searches/fixtures/deep-ok";
import type { DeepOf } from "@/lib/searches/deep-lookup";
import { reviewFound, type Reviewed } from "@/lib/searches/review";
import { C1, obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, base, fakeDecode, REFERENCE, SEARCHES, synthVin, type Obs } from "@/lib/searches/replay/harness";
import { foundFrom } from "@/lib/searches/store";
import { holdsUntil } from "@/lib/searches/until";

// What Next's link was asked to do: a link that prefetches would ask the server for something when a row opens.
const links: { href: string; prefetch?: boolean }[] = [];
vi.mock("next/link", () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: ReactNode }) => {
    links.push({ href, prefetch });
    return <a href={href} {...rest}>{children}</a>;
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { BestBoard } = await import("./BestBoard");
const { HeldBoard } = await import("./HeldBoard");
const { PickList } = await import("./PickList");

const NOW = new Date(at("09:00"));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

/** Trims tell the cars apart by name. */
const car = (serial: number, trim: string, price: number, o: Partial<Obs> = {}) => base({ id: `T${serial}`, price, observed: at("08:30"), ...o, car: { vin: synthVin(serial), trim, ...o.car } });
const PICK_A = car(101, "Alpha", 13_900);
const PICK_B = car(102, "Bravo", 14_000, { car: { lat: 40.2, lng: -74.7 } });
const NO_HISTORY = car(103, "Charlie", 14_000, { car: { history: undefined, accident: null } });
const HURT = car(104, "Delta", 14_000, { car: { accident: "reported", history: { accidents: 4, use: ["taxi"], title: "clean", provider: "AutoCheck", asOf: "2026-12-10", channel: "history-section" } } });
/** Only the ad says clean and accident-free. */
const SELLER_ONLY = car(105, "Echo", 14_000, { source: "facebook", url: "https://www.facebook.com/marketplace/item/900000105/", car: { seller: "private", dealer: null, cleanTitle: true, accident: "none", adText: "2020 Toyota Camry Hybrid. Clean title, no accidents." } });
const NEEDS_DEEP = car(106, "Foxtrot", 14_000);

function board(cars: Obs[], o: Partial<BoardInput> = {}, change: (r: Reviewed) => Reviewed = (r) => r) {
  const st = apply(arrival(cars.map(obs)));
  const found = [...st.rows.get(1)!.values()].map(foundFrom);
  const vins = fakeDecode(found.map((f) => f.vin ?? f.car.vin).filter((v): v is string => !!v));
  const reviewed = reviewFound(found, SEARCHES.A, { vins, sightings: [], now: NOW, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} }).map(change);
  const items: BoardItem[] = [{ search: { id: 1, name: "A" }, reviewed, zip: "08540" }];
  const all = allDeep(NOW);
  const deepOf: DeepOf = (r) => (r.car.trim === "Foxtrot" ? undefined : all(r));
  const input: BoardInput = { searches: [SEARCHES.A], items, deepOf, deepRead: true, rules: null, now: NOW, ...o };
  return { ...input, view: boardView(input) };
}
const draw = (b: ReturnType<typeof board>) => renderToStaticMarkup(<BestBoard view={b.view} />);
const HELD = [NO_HISTORY, HURT, SELLER_ONLY, NEEDS_DEEP, C1];

describe("Best so far shows finished picks and nothing else", () => {
  const b = board([PICK_A, PICK_B, ...HELD]);
  const html = draw(b);

  it("the header's count is the rows, and no held car is named or linked", () => {
    expect(b.view.picks.map((p) => p.name)).toEqual([expect.stringContaining("Alpha"), expect.stringContaining("Bravo")]);
    expect(text(html)).toContain("2 picks meet your rules · Updated 30 min ago");
    expect(text(html)).not.toMatch(/Charlie|Delta|Echo|Foxtrot|8,?7,215/);
    for (const c of HELD) expect(html).not.toContain(c.url);
    expect(text(html)).not.toMatch(/finish checking|next in line|worth asking|close enough|go after|the others/i);
    expect(html).toContain('href="/searches/held"');
  });

  it("a closed row: the car, a labelled price, miles, distance only when known, freshness and one reason", () => {
    const [a, other] = b.view.picks;
    expect(a.moneyNote).toBe("est. NJ total");
    expect(a.money).toMatch(/^\$1\d,\d{3}$/);
    expect(a.facts).toBe("90,000 mi");
    expect(text(html)).toContain("90,000 mi · Checked 30 min ago");
    expect(other.facts).toMatch(/^90,000 mi · about \d+ miles away$/);
    expect(a.reason).toBe("About $2,100 under a typical price for its year and miles.");
  });

  it("says how long each pick holds: still one at that moment, not two minutes later", () => {
    for (const p of b.view.picks) {
      const names = (at: number) => boardView({ ...b, now: new Date(at) }).picks.map((x) => x.key);
      const until = Date.parse(p.until);
      expect(until).toBeGreaterThan(NOW.getTime());
      expect(names(until)).toContain(p.key);
      expect(names(until + 120_000)).not.toContain(p.key);
    }
  });

  it("a check that runs out before the offer does sets the limit", () => {
    const soon = NOW.getTime() + 3 * 3_600_000;
    expect(Math.abs(Date.parse(holdsUntil(NOW, (t) => t.getTime() <= soon, 24)) - soon)).toBeLessThanOrEqual(60_000);
    expect(holdsUntil(NOW, () => true, 24)).toBe(new Date(NOW.getTime() + 24 * 3_600_000).toISOString());
  });

  it("one Deep Check button a row, named for its car, controlling a panel that starts closed", () => {
    const buttons = [...html.matchAll(/<button[^>]*aria-expanded="(\w+)"[^>]*aria-controls="([^"]+)"[^>]*>(.*?)<\/button>/g)];
    expect(buttons.map((m) => text(m[3]).trim())).toEqual(b.view.picks.map((p) => `Deep Check : ${p.name}`));
    for (const [, expanded, id] of buttons) {
      expect(expanded).toBe("false");
      expect(html).toMatch(new RegExp(`<div id="${id}" hidden=""`));
    }
  });

  it("open: three short lines and the links, all already on the page, and only that row", () => {
    links.length = 0;
    const open = renderToStaticMarkup(<PickList {...b.view} open={b.view.picks[1].key} />);
    expect(open.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(open.match(/hidden=""/g)).toHaveLength(1);
    for (const p of b.view.picks) {
      expect(p.lines).toHaveLength(3);
      expect(p.lines.map((l) => `${l.label} ${l.text}`).join(" ").split(/\s+/).length).toBeLessThanOrEqual(70);
      expect(p.lines[1].text).toContain("No accidents reported by Carfax");
      expect(p.lines[1].text).toContain("Dec 16, 2026");
      expect(p.lines[1].text).toContain("Not known: prior use, battery health.");
      expect(p.message).toContain("itemized cash out-the-door quote for NJ registration");
    }
    expect(links.map((l) => l.href)).toEqual(b.view.picks.flatMap((p) => [p.report, `${p.report}&print=quick`]));
    expect(links.every((l) => l.prefetch === false)).toBe(true);
  });

  it("'first' is said of row 1 only, for a reason the order gives", () => {
    const [a, other] = b.view.picks;
    expect(a.lines[0]).toEqual({ label: "Why it ranks first", text: "Ahead of number 2 on price among similar cars: the lowest quarter against the middle half." });
    expect(other.lines[0]).toEqual({ label: "Why it ranks here", text: "Behind number 1 on price among similar cars: the middle half against the lowest quarter." });
    expect(text(html).match(/\bfirst\b/g)).toHaveLength(1);
    // A reason that contradicts the order it's given is dropped, not said.
    const best = bestAcross(b.items, Infinity, b.deepOf, { now: NOW });
    expect(rankWords([...best].reverse(), 0)).toBe("Ordered by the deep check's answer, miles a year, then price.");
    expect(rankWords([best[0]], 0)).toBe("The only car that has passed every check so far.");
  });

  it("a price cut since it was first seen takes the first line's place", () => {
    const cut = board([PICK_A, { ...PICK_A, id: "T101b", price: 13_400, observed: at("08:45") }]);
    expect(cut.view.picks[0].lines[0]).toEqual({ label: "What changed?", text: "The asking price came down $500 since it was first seen on Dec 17." });
  });

  it("the deep check's answer orders the picks, and the words follow it", () => {
    const strong = board([PICK_A, PICK_B, ...HELD], { deepOf: (r) => deepOk(r, NOW, r.car.trim === "Bravo" ? { decision: "strong" } : {}) });
    expect(strong.view.picks[0].name).toContain("Bravo");
    expect(strong.view.picks[0].lines[0].text).toBe('Ahead of number 2 on the deep check\'s answer: "Strong candidate" against "Worth a closer look".');
  });

  it("nothing on it is green, and it claims no absence of salvage or safety", () => {
    expect(html).not.toMatch(/text-good|bg-good/);
    expect(text(html)).not.toMatch(/no salvage|no auction|safe to buy|accident-free|\bbest deal|great deal|go after/i);
  });
});

describe("Best so far with no picks", () => {
  it("says so in one line of progress, every car once, and names none", () => {
    const b = board(HELD);
    const t = text(draw(b));
    expect(b.view.picks).toEqual([]);
    expect(t).toContain("No cars meet all checks yet.");
    expect(t).toMatch(/5 cars found since Dec 17: 4 waiting on a check, 1 needs review, 0 excluded, 0 taken down or not confirmed lately\./);
    expect(Object.values(b.view.counts).reduce((x, y) => x + y, 0)).toBe(b.view.total);
    expect(t).toContain("Why cars were held");
    expect(t).not.toMatch(/Camry|\$/);
    for (const c of HELD) expect(draw(b)).not.toContain(c.url);
  });
  it("a source that failed is said as that, never as cars turned down", () => {
    const cases: [Partial<BoardInput>, RegExp][] = [
      [{ items: [] }, /1 of your 1 active search couldn't be read/],
      [{ deepRead: false, deepOf: () => undefined }, /The saved deep checks couldn't be read just now/],
      [{ now: new Date(NOW.getTime() + 26 * 3_600_000) }, /No search has read a listing since Dec 17/],
    ];
    for (const [o, words] of cases) {
      const t = text(draw(board([PICK_A, HURT], o)));
      expect(t).toMatch(words);
      expect(t).toContain("Cars that couldn't be checked haven't been turned down.");
      expect(t).not.toMatch(/\d+ (excluded|cars? found|waiting)/);
    }
    const nhtsa = board([PICK_A], {}, (r) => ({ ...r, flags: [], vinStatus: "no-answer" }));
    expect(text(draw(nhtsa))).toContain("NHTSA's VIN lookup isn't answering");
  });
  it("no cars found yet isn't an outage", () => {
    expect(text(draw(board([])))).toContain("Your searches haven't found any cars yet.");
  });
});

describe("the held page", () => {
  const b = board([PICK_A, ...HELD]);
  const lists = heldLists({ ...b, deep: new Map(), notes: [] });
  const html = renderToStaticMarkup(<HeldBoard view={b.view} lists={lists} />);
  const t = text(html);

  it("lists every held car with what holds it, and no pick", () => {
    for (const h of ["Finish checking", "Next in line for a deep check", "Needs review", "Still being checked", "Worth asking the seller for a VIN"]) expect(t).toContain(h);
    expect(lists.ready.map((x) => x.name)).toEqual([expect.stringContaining("Foxtrot")]);
    expect(lists.review.map((x) => x.name)).toEqual([expect.stringContaining("Delta")]);
    expect(t).toContain("4 accidents reported");
    expect(lists.checking.map((x) => x.name).sort()).toEqual([expect.stringContaining("Charlie"), expect.stringContaining("Echo")]);
    expect(lists.ask).toHaveLength(1);
    expect(t).not.toContain("Alpha");
    expect(t).toContain("1 on Best so far, 4 waiting on a check, 1 needs review");
  });
  it("his no-accidents rule moves the reported one out, with its facts", () => {
    const strict = board([HURT], { rules: { noAccidents: true, cleanTitle: true } });
    const l = heldLists({ ...strict, deep: new Map(), notes: [] });
    expect(l.hurt).toHaveLength(1);
    expect(text(renderToStaticMarkup(<HeldBoard view={strict.view} lists={l} />))).toContain("Out for reported accidents");
  });
  it("what changed: a car an earlier note recommended, with why it isn't a pick", () => {
    const notes = [{ kind: "digest", title: "Worth a look: 2020 Camry Hybrid Charlie", url: NO_HISTORY.url, created_at: at("08:40") }];
    const l = heldLists({ ...b, deep: new Map(), notes });
    expect(l.moved).toHaveLength(1);
    expect(l.moved[0].now).toMatch(/Accident history unavailable/);
  });
  it("a seller's own claim is never green, and no held car is praised", () => {
    expect(t).toContain("Echo");
    expect(html).not.toMatch(/text-good|bg-good/);
    expect(t).not.toMatch(/good deal|great deal|strong candidate|under a typical price|priced well/i);
  });
});

describe("Best so far with Have a look under it", () => {
  it("no pick: one short line, and no second link to the held cars", () => {
    const b = board(HELD);
    const html = renderToStaticMarkup(<BestBoard view={b.view} none="No verified bargains yet. 5 clean-title cars are worth comparing." />);
    expect(text(html)).toContain("No verified bargains yet. 5 clean-title cars are worth comparing.");
    expect(text(html)).not.toContain("No cars meet all checks yet");
    expect(html).not.toContain("/searches/held");
  });
  it("something couldn't be read: that is said instead, never that nothing qualified", () => {
    const b = board(HELD, { deepRead: false });
    expect(b.view.coverage.length).toBeGreaterThan(0);
    const t = text(renderToStaticMarkup(<BestBoard view={b.view} none="No verified bargains yet." />));
    expect(t).toContain("haven't been turned down");
    expect(t).not.toContain("No verified bargains yet");
  });
  it("more than three picks: three first, then all of them", () => {
    const b = board([1, 2, 3, 4].map((k) => car(110 + k, `P${k}`, 13_900 + k)));
    const row = b.view.picks[0];
    const picks = [1, 2, 3, 4, 5].map((k) => ({ ...row, key: `K${k}`, name: `Car ${k}` }));
    const t = text(renderToStaticMarkup(<PickList picks={picks} updatedAt={null} builtAt={NOW.toISOString()} />));
    expect(t).toContain("Car 3");
    expect(t).not.toContain("Car 4");
    expect(t).toContain("Show all 5");
    expect(t).toContain("5 picks meet your rules");
  });
});
