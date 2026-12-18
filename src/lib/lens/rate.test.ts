import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import { DEFAULT_RULES } from "@/lib/rules/rules";
import type { GenRow } from "@/lib/searches/generation-price";
import { rateCard } from "./rate";

const NOW = new Date("2026-12-13T12:00:00Z");
// 30 clean-title 2015–17 Camry Hybrids (generation XV50, 2012–2017), $13,000–$15,900 at 60k–118k miles.
const rows: GenRow[] = Array.from({ length: 30 }, (_, i) => ({
  url: `https://example.com/m/${i}`, vin: null, make: "Toyota", model: "Camry", year: 2015 + (i % 3), price: 13_000 + i * 100, miles: 60_000 + i * 2_000,
  car: { cleanTitle: true, accident: null },
}));
const card = (t: string, u = "https://www.facebook.com/marketplace/item/1111/") => {
  const c = cardToCar({ u, t }, new URL(u).hostname, NOW);
  if (!c) throw new Error(`card not read: ${t}`);
  return rateCard(c, u, rows, DEFAULT_RULES);
};
const texts = (r: ReturnType<typeof rateCard>) => r.badges.map((b) => b.text);

describe("Lens badges on a listing card", () => {
  it("prices a hybrid against its own generation at similar miles", () => {
    const r = card("$12,900\n2016 Toyota Camry Hybrid XLE\nRaleigh, NC\n90K miles");
    expect(r.name).toBe("2016 Toyota Camry Hybrid XLE");
    expect(texts(r)[0]).toMatch(/^\$\d(\.\d)?k under typical$/);
    expect(r.badges[0].why).toContain("2015–2017 Camry Hybrid listings that say clean title");
    expect(r.dim).toBeNull();
    expect(texts(card("$14,500\n2016 Toyota Camry Hybrid SE\nCary, NC\n90K miles"))).toEqual(["Typical price"]);
    expect(texts(card("$15,000\n2017 Toyota Camry Hybrid XLE\nCary, NC\n70K miles"))[0]).toMatch(/over typical$/);
  });

  it("treats far under typical as a title question, and under half as bait, never as a bargain", () => {
    const far = card("$10,500\n2016 Toyota Camry Hybrid LE\nDurham, NC\n95K miles");
    expect(texts(far)[0]).toMatch(/^\d+% under: check title first$/);
    expect(far.badges[0].tone).toBe("warn");
    expect(far.badges[0].why).toContain("NICB VINCheck");
    const bait = card("$3,500\n2016 Toyota Camry Hybrid LE\nDurham, NC\n95K miles");
    expect(texts(bait)[0]).toBe("Too cheap to trust");
  });

  it("never prices a car the card doesn't say is a hybrid against hybrid prices", () => {
    const gas = card("$9,800\n2016 Toyota Camry SE\nApex, NC\n90K miles");
    expect(gas.badges.some((b) => /typical|title first|cheap/.test(b.text))).toBe(false);
    // It isn't dimmed for that either: the card just doesn't say.
    expect(gas.dim).toBeNull();
  });

  it("dims what breaks his rules, and says which rule", () => {
    const corolla = card("$11,000\n2018 Toyota Corolla LE\nApex, NC\n60K miles");
    expect(corolla.dim).toMatch(/^Breaks your rules: It's a Toyota Corolla/);
    expect(texts(corolla)).toContain("Not on your list");
    const over = card("$16,500\n2016 Toyota Camry Hybrid XLE\nCary, NC\n40K miles");
    expect(over.dim).toContain("$1,500 over");
    expect(texts(over)[0]).toBe("Over your limit");
    const old = card("$8,000\n2012 Toyota Camry Hybrid LE\nCary, NC\n140K miles");
    expect(old.dim).toContain("older than");
    expect(texts(old)[0]).toBe("Too old for your list");
  });

  it("shows the ad's own bad news, and never takes its clean-title word as a record", () => {
    const salvage = card("$9,000\n2016 Toyota Camry Hybrid XLE salvage title\nCary, NC\n80K miles");
    expect(texts(salvage)).toContain("Branded title");
    expect(salvage.dim).toContain("Branded title");
    const says = card("$10,400\n2016 Toyota Camry Hybrid XLE clean title\nCary, NC\n90K miles");
    expect(texts(says)[0]).toMatch(/check title first/);
    expect(says.fit.find((f) => f.rule === "Clean title")).toMatchObject({ status: "unknown", detail: expect.stringContaining("no record confirms it") });
  });

  it("says nothing about the price when too few listings back it", () => {
    const c = cardToCar({ u: "https://www.facebook.com/marketplace/item/2/", t: "$12,900\n2016 Toyota Camry Hybrid XLE\nCary, NC\n90K miles" }, "www.facebook.com", NOW)!;
    expect(rateCard(c, "https://www.facebook.com/marketplace/item/2/", rows.slice(0, 3), DEFAULT_RULES).badges).toEqual([]);
  });

  it("marks what he's tracking, and dims what he passed on", () => {
    const c = cardToCar({ u: "https://www.facebook.com/marketplace/item/3/", t: "$14,500\n2016 Toyota Camry Hybrid SE\nCary, NC\n90K miles" }, "www.facebook.com", NOW)!;
    expect(rateCard(c, "u", rows, DEFAULT_RULES, { status: "offer" }).badges.map((b) => b.text)).toContain("Offer made");
    expect(rateCard(c, "u", rows, DEFAULT_RULES, { status: "passed" }).dim).toBe("You passed on this car");
  });
});

describe("Lens: a dealer's card with a known fee is priced with the fee on both sides", () => {
  it("$12,900 + a $2,000 fee against listings' price plus their fee: typical, not under", () => {
    const feeRows = rows.map((r) => ({ ...r, car: { ...r.car, fee: { amount: 500, source: "cap" as const } } }));
    const c = cardToCar({ u: "https://www.facebook.com/marketplace/item/9/", t: "$12,900\n2016 Toyota Camry Hybrid XLE\nRaleigh, NC\n90K miles" }, "www.facebook.com", NOW)!;
    // Asking against asking (its fee not known), it reads under typical, as before.
    expect(rateCard(c, "u9", feeRows, DEFAULT_RULES).badges[0].text).toMatch(/under typical$/);
    const r = rateCard({ ...c, fee: { amount: 2_000, source: "ad" } }, "u9", feeRows, DEFAULT_RULES);
    expect(r.badges[0].text).toBe("Typical price");
    expect(r.badges[0].why).toMatch(/^\$14,900 with its dealer fee is inside/);
    expect(r.badges[0].why).toContain("with a known fee");
  });
});

describe("Lens: which broken rule a card names", () => {
  it("says the wrong car before its price", () => {
    const c = cardToCar({ u: "https://raleigh.craigslist.org/cto/d/x/7800000001.html", t: "$38,500\n2024 Honda Passport Black Edition\nRaleigh\n20k mi" }, "raleigh.craigslist.org", NOW)!;
    const r = rateCard(c, c.url!, rows, DEFAULT_RULES);
    expect(r.badges[0].text).toBe("Not on your list");
    expect(r.dim).toMatch(/^Breaks your rules: It's a Honda Passport; /);
  });
});
