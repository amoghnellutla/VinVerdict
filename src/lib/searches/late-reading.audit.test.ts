import { describe, expect, it } from "vitest";
import { carsOf } from "@/lib/deal/cards";
import { keepPageReads } from "./match";

const U = "https://dealer.example/inventory/one";
const FILLER = "This Camry Hybrid was serviced here and is ready for a test drive at our store today. ".repeat(10);
const page = (price: number, words: string) => `2020 Toyota Camry Hybrid LE\n$${price.toLocaleString("en-US")}\n61,000 miles\nTrenton, NJ\n${words}\n${FILLER}`;
const read = (price: number, words: string, age: number, p = 1) => carsOf([{ u: U, t: page(price, words), p, age }])[0];
const store = (first: ReturnType<typeof read>, second: ReturnType<typeof read>) => keepPageReads([{ url: U, car: second, vin: second.vin }], [{ url: U, car: first }])[0].car;

describe("the newer reading of a listing wins, whichever arrives first", () => {
  const older = read(15_000, "One owner.", 1_800);
  const newer = read(14_200, "Sold as is, no warranty.", 10);

  it("the price and the page's words are the newer reading's in both orders", () => {
    for (const car of [store(older, newer), store(newer, older)]) {
      expect(car.price).toBe(14_200);
      expect(car.adText).toContain("Sold as is");
      expect(car.seenAt).toBe(newer.seenAt);
    }
  });

  it("bad news in the older reading still counts when it arrives late", () => {
    const branded = read(15_000, "Rebuilt title.", 1_800);
    expect(branded.titleBranded).toBe(true);
    expect(store(newer, branded).titleBranded).toBe(true);
  });

  it("an older page arriving after a newer search card gives the card its words, not its price", () => {
    const card = read(14_200, "", 10, 0);
    expect(card.adText).toBeUndefined();
    const car = store(card, older);
    expect(car.price).toBe(14_200);
    expect(car.adText).toContain("One owner");
  });

  it("an age that's missing, negative or not a number is read as now", () => {
    for (const age of [undefined, -500, "x", null]) {
      const car = carsOf([{ u: U, t: page(15_000, ""), p: 1, age }])[0];
      expect(Date.now() - Date.parse(car.seenAt!)).toBeLessThan(5_000);
    }
  });
});
