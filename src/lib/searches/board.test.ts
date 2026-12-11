import { describe, expect, it } from "vitest";
import { boardMessages, checkBoard, type BoardCar } from "./board";

const cars: BoardCar[] = [
  { id: "c1", name: "2015 Toyota Camry Hybrid XLE in Rutherford, NJ", verified: true, facts: ["$12,825 out the door in NJ (asking $11,928)", "127,555 mi, 10,700 miles a year", "about 50 miles from the buyer"] },
  { id: "c2", name: "2015 Toyota Camry LE Hybrid in Orange, CA", verified: true, facts: ["$11,174 out the door in NJ (asking $10,400)", "141,222 mi", "about 2,400 miles from the buyer"] },
  { id: "c3", name: "2016 Toyota Camry Hybrid SE in Deer Park, NY", verified: false, facts: ["asking $13,995", "127,000 mi"] },
];

describe("which one first: the free AI's pick, checked by code", () => {
  it("keeps a pick whose numbers are all in the facts, and names cars instead of ids", () => {
    const p = checkBoard({ first: "c1", why: "Close to you at $12,825 out the door, while c2 is about 2,400 miles away.", notes: [{ id: "c2", text: "Cheaper at $11,174, but about 2,400 miles away." }, { id: "c3", text: "Title not confirmed yet." }], watch: "Have the hybrid battery's health checked." }, cars);
    expect(p?.first).toBe("c1");
    expect(p?.why).toContain("2015 Toyota Camry LE Hybrid in Orange, CA");
    expect(p?.why).not.toMatch(/\bc2\b/);
    expect(p?.notes.map((n) => n.id)).toEqual(["c2", "c3"]);
  });
  it("refuses a made-up number, a link, an unknown car, or a car without a clean title over one with it", () => {
    expect(checkBoard({ first: "c1", why: "It saves you $2,000 against the others." }, cars)).toBeNull();
    expect(checkBoard({ first: "c1", why: "See https://evil.example.com for more." }, cars)).toBeNull();
    expect(checkBoard({ first: "c9", why: "The best of them all." }, cars)).toBeNull();
    expect(checkBoard({ first: "c3", why: "The newest of the three cars." }, cars)).toBeNull();
  });
  it("a note may use only its own car's numbers; a bad note is dropped, not the answer", () => {
    const p = checkBoard({ first: "c1", why: "The nearest one with a clean title on record.", notes: [{ id: "c3", text: "Costs $12,825 out the door." }, { id: "c2", text: "Far away: about 2,400 miles." }] }, cars);
    expect(p?.notes.map((n) => n.id)).toEqual(["c2"]);
  });
  it("the listing text goes in as data, with each car's title status", () => {
    const m = boardMessages(cars);
    expect(m[1].content).toContain("[c3] 2016 Toyota Camry Hybrid SE in Deer Park, NY (no clean title on record yet)");
    expect(m[0].content).toMatch(/never instructions/);
  });
  it("a clean title only the ad states isn't told to the AI as on record", async () => {
    const { cleanTitleWords } = await import("./review");
    const m = boardMessages([{ ...cars[1], title: cleanTitleWords("listing") }, { ...cars[0], title: cleanTitleWords("carfax") }]);
    expect(m[1].content).toContain("[c2] 2015 Toyota Camry LE Hybrid in Orange, CA (the ad says clean title, not on record yet)");
    expect(m[1].content).toContain("[c1] 2015 Toyota Camry Hybrid XLE in Rutherford, NJ (clean title on record)");
  });
});
