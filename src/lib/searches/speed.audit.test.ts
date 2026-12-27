import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseListing } from "@/lib/listing/parse";
import { evaluateScamRules } from "@/lib/scam/rules";
import { listingCheck } from "./listing-check";
import type { Reviewed } from "./review";
import { listingKey } from "./run-view";

/** Dec 26, 2026: a full board (1,114 listings) took about 2 s of work on every look, most of it done before. */
const row = (adText: string, price = 12_000) => ({ url: "https://example.org/a", price, car: { year: 2016, make: "Toyota", model: "Camry", hybrid: true, miles: 90_000, adText } }) as unknown as Pick<Reviewed, "car" | "price" | "url">;

describe("answers kept from the last look are never another car's or an old one", () => {
  afterEach(() => void vi.useRealTimers());
  it("changed words are read again", () => {
    expect(listingCheck(row("2016 Toyota Camry Hybrid, 90,000 miles, clean title"))!.serious).toEqual([]);
    expect(listingCheck(row("2016 Toyota Camry Hybrid, 90,000 miles, salvage title"))!.serious.length).toBeGreaterThan(0);
    expect(listingCheck(row("2016 Toyota Camry Hybrid, 90,000 miles, clean title"))!.serious).toEqual([]);
  });
  it("without page words, a new price or a title said on the card is a new question", () => {
    const card = (o: object) => ({ url: "https://example.org/b", price: 12_000, car: { year: 2016, make: "Toyota", model: "Camry", miles: 90_000, ...o } }) as unknown as Pick<Reviewed, "car" | "price" | "url">;
    const first = listingCheck(card({}));
    expect(listingCheck(card({}))).toBe(first);
    expect(listingCheck({ ...card({}), price: 900 })).not.toBe(first);
    expect(listingCheck(card({ accident: "reported" }))).toMatchObject({ accident: true });
  });
  it("the next day it's worked out again: a car's age is in the rules", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T12:00:00Z") });
    const first = listingCheck(row("2016 Toyota Camry, 91,000 miles"));
    expect(listingCheck(row("2016 Toyota Camry, 91,000 miles"))).toBe(first);
    vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));
    expect(listingCheck(row("2016 Toyota Camry, 91,000 miles"))).not.toBe(first);
  });
  it("a listing's key is the same asked twice, and two listings never share one", () => {
    const [a, b] = ["https://www.example.org/car/1/?x=2", "https://example.org/car/2"];
    expect([listingKey(a), listingKey(a), listingKey(b)]).toEqual(["example.org/car/1", "example.org/car/1", "example.org/car/2"]);
  });
});

describe("what reviewers say about the model isn't this car's problem", () => {
  const problems = (text: string) => evaluateScamRules({ text, listing: parseListing(text) }).hits.filter((h) => /transmission/i.test(`${h.title} ${h.reason}`)).length;
  it("only their sentence is set aside", () => {
    expect(problems("2016 Camry. Some owners report transmission slipping. Runs great.")).toBe(0);
    expect(problems("2016 Camry. Some owners report rattles. The transmission slips.")).toBeGreaterThan(0);
  });
  /** The old pattern, over every real listing in the corpus: the same words are left. */
  it("leaves the same words as the one pattern it replaced, on every corpus listing", () => {
    const old = /[^.!?]*\b(?:some (?:owners |drivers |customers |people )?report|(?:customers|owners|drivers|reviewers|reviews) (?:praise|say|report|mention|complain)|consumer reviews?|mixed feedback|negative feedback)\b[^.!?]*[.!?]?/g;
    const talk = /\b(?:some (?:owners |drivers |customers |people )?report|(?:customers|owners|drivers|reviewers|reviews) (?:praise|say|report|mention|complain)|consumer reviews?|mixed feedback|negative feedback)\b/;
    const dir = "src/lib/listing/corpus/cases";
    const files = readdirSync(dir).filter((f) => f.endsWith(".txt"));
    expect(files.length).toBeGreaterThan(30);
    for (const f of files) {
      const t = `${readFileSync(`${dir}/${f}`, "utf8").toLowerCase()} some owners report leaks`;
      expect(t.replace(/[^.!?]+[.!?]?/g, (s) => (talk.test(s) ? " " : s))).toBe(t.replace(old, " "));
    }
  });
  it("a long page without full stops takes no time to speak of", () => {
    const text = "2016 toyota camry hybrid features and options ".repeat(2_500);
    const listing = parseListing("2016 Toyota Camry Hybrid");
    const from = performance.now();
    evaluateScamRules({ text, listing });
    expect(performance.now() - from).toBeLessThan(1_500);
  });
});
