import { describe, expect, it } from "vitest";
import { adWords, type AdWords } from "./ad-words";

const NOTHING: AdWords = { damage: null, use: null, owners: null, lien: null };
const only = (key: keyof AdWords, ts: string[]) => {
  for (const t of ts) {
    const w = adWords(t);
    expect(w[key], t).toBeTruthy();
    for (const k of Object.keys(w) as (keyof AdWords)[]) if (k !== key) expect(w[k], `${t} (${k})`).toBeFalsy();
  }
};
describe("an ad's own words against its car", () => {
  it("damage it admits", () => only("damage", ["Minor cosmetic damage to the rear bumper.", "No accidents, has minor damage to the front bumper.", "No major accidents and minimal body damage.", "No accidents, minor damage on the hood", "Bumper is damaged.", "Rear quarter panel damage", "Hail damage on the hood", "Clean title, runs great, some paint damage"]));
  it("how it was used", () => only("use", ["Former rental vehicle.", "Was a rental", "Ex-rental", "Previously used as a rental", "Former government vehicle", "Driven for Uber two years", "This was a company fleet car", "Rental history"]));
  it("too many owners before today's", () => {
    only("owners", ["6 previous owners.", "Five owners", "Owners: 6", "I'm the 5th owner", "4 previous owners"]);
    for (const t of ["4 owners", "3 previous owners", "4th owner", "Owners: 2", "One owner"]) expect(adWords(t), t).toEqual(NOTHING);
  });
  it("a loan still on it", () => only("lien", ["There is a lien on the title.", "Has a lien", "I have a loan on the car", "I still owe on it.", "Bank still holds the title", "Lien on title"]));
  it("a dent is damage the seller admits", () => only("damage", ["Dent on passenger door.", "Small dents on the hood"]));
  it("what a dealer's page says of itself, a warranty, another car or nothing at all isn't about this one", () => {
    for (const t of [
      "We pay off your lien.", "Still owe on your trade?", "We'll buy it even if you still owe.", "Lien on title has been paid off", "No lien on the title.", "Lien-free title in hand",
      "We also run a rental car business", "We offer rental vehicles while yours is serviced", "Great for Uber and Lyft drivers", "Company car program", "Never a rental", "Was never used as a rental", "Not a former fleet car",
      "This car has not had flood damage", "We don't sell cars with flood damage", "Protects against door damage", "GAP covers collision damage", "Collision damage waiver available", "No damage.", "Never had any body damage.", "No accidents, body damage, or rust",
      "5 owners choice awards", "Owners manual included", "0 previous owners", "No dings, scratches, or dents", "Dent-free", "Paintless dent repair available.", "No dents.", "Free from water damage",
    ]) expect(adWords(t), t).toEqual(NOTHING);
    expect(adWords(null)).toEqual(NOTHING);
  });
});
