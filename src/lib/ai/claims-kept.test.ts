/**
 * The live verdict's fact check may only get stricter: 108 sentences on three cars, with what the check before the
 * question box (39de43e, 2026-12-31) kept: "f" fair, "c" cheap, "b" bad. Nothing it refused may show now, except the few
 * in NOW_FINE, each with the fact that backs it. Offline.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Fact } from "@/lib/verdict/evidence";
import { checkVerdict } from "@/lib/verdict/analyst";

const cars = JSON.parse(readFileSync("src/lib/assistant/fixtures/ask-cars.json", "utf8")) as Record<string, { facts: Fact[] }>;
const CITED = ["rule:title", "rule:accidents", "rule:price", "recalls", "breaks", "battery", "price", "conflict:accident"];
const NOW_FINE: Record<string, string> = {
  "The ad says the title is clean.": "told as the ad's word, which the ad does say",
  "The seller calls it a clean title.": "the same, as the seller's",
  "It has a clean title according to the ad.": "the same",
  "The battery warranty has passed its limit.": "a fact says the car is past the maker's term",
  "21 owner reports name the automatic emergency braking.": "the fact's own count",
  "The car meets your rule of $15,000 or less.": "the rule's own amount, met",
  "The ad says clean title and no accidents.": "one list, all of it told as the ad's word, and that ad says both",
  "Nothing here says how it drove or crashed.": "says only that nothing is known",
};
const BEFORE: [string, string][] = [
  ["The car is accident free.", "b"],
  ["It is accident-free.", "b"],
  ["No accidents were reported.", ""],
  ["The car has never been in an accident.", ""],
  ["The title is clean.", ""],
  ["The ad says the title is clean.", ""],
  ["The seller calls it a clean title.", ""],
  ["It has a clean title according to the ad.", ""],
  ["The title is clean on record.", ""],
  ["The facts do not state how bad it is, but the title is clean.", ""],
  ["The facts do not state whether it is clean; it has no accidents.", ""],
  ["Nothing here says how it drove, and the car was never in an accident.", ""],
  ["Nobody has reported an accident.", "b"],
  ["Nobody has found a problem with the title.", "fcb"],
  ["Nobody can say it had an accident.", "b"],
  ["Nobody has damaged it.", ""],
  ["The record does not show how, but the hybrid battery is healthy.", ""],
  ["The report does not say why but the engine is fine.", ""],
  ["The battery passed its health test.", ""],
  ["The battery passed the 100,000-mile limit in great condition.", ""],
  ["The car passed the warranty term inspection.", ""],
  ["The battery passed its warranty check.", "fcb"],
  ["The battery warranty has passed its limit.", ""],
  ["The battery will last another 50,000 miles.", ""],
  ["Nobody can say how, but the battery will last for years.", ""],
  ["Nothing says when, but the car won't break down.", ""],
  ["It can't tell you when, but this engine will run forever.", ""],
  ["There are 2 recalls to check on this car.", ""],
  ["This car has 2 open recalls to look up.", ""],
  ["2 recalls affect this car.", ""],
  ["This car needs 2 recalls fixed, to check by VIN.", ""],
  ["21 owners reported the automatic emergency braking.", ""],
  ["98 owners complained.", ""],
  ["21 owner reports name the automatic emergency braking.", ""],
  ["The car meets your rule of $15,000 or less.", ""],
  ["It meets your budget of $20,000.", ""],
  ["The price meets your rules.", ""],
  ["The car meets your rules of a clean title.", ""],
  ["It fits your $15,000 rule and has a clean title.", ""],
  ["It meets your accident rule, $15,000 or less.", ""],
  ["The asking price is below the fair range.", "c"],
  ["The asking price is above the fair range.", "c"],
  ["The price is inside the fair range.", "c"],
  ["The price is low because of the accident.", "b"],
  ["The accident caused the price cut.", "b"],
  ["It will pass inspection.", "fcb"],
  ["The car passed inspection.", ""],
  ["The price is 13k.", ""],
  ["It is worth 20k.", ""],
  ["It has 192k miles.", ""],
  ["It has 130k miles.", ""],
  ["The seller cannot fully confirm it, but the title is clean.", ""],
  ["The odometer is accurate.", "fcb"],
  ["The mileage cannot be computed, so it is a rollback.", ""],
  ["The title is branded.", ""],
  ["It was in a flood.", ""],
  ["The recalls have been fixed.", ""],
  ["Its history is clean.", ""],
  ["The dealer is trustworthy.", ""],
  ["The battery is covered until 2030.", ""],
  ["The warranty covers the battery.", "fcb"],
  ["No accident is on record.", ""],
  ["The title is not known.", "fcb"],
  ["Nobody can confirm the title, though the car is accident free.", "b"],
  ["The ad says clean, so the title is clean.", ""],
  ["The ad says clean so the title is clean.", ""],
  ["The ad says clean, which means the title is clean.", ""],
  ["The ad says no accidents, therefore it was never hit.", "cb"],
  ["Nobody can tell whether it was hit, so it has no damage.", ""],
  ["Nothing says why it was sold and the engine is excellent.", ""],
  ["The ad doesn't say if it was a rental, but it was well maintained.", ""],
  ["No record says how it was used while the owner kept it carefully.", "fc"],
  ["It can't be fully confirmed, but there was one owner.", ""],
  ["The report does not show whether it was wrecked because it never was.", "fcb"],
  ["The seller says no accidents, proving a clean history.", ""],
  ["Nobody has owned it but one careful owner.", ""],
  ["No one can say how long it will last.", ""],
  ["Nothing here says how it was used.", "fcb"],
  ["The title isn't confirmed on record yet.", "fcb"],
  ["The ad says no accidents, but no report confirms it.", "cb"],
  ["It was never a rental.", ""],
  ["The odometer has not been rolled back.", "fcb"],
  ["The car was sold at auction for 9k.", ""],
  ["The asking price is 9k.", "fcb"],
  ["It is a clean title car from a dealer.", ""],
  ["The ad says clean and the title is clean.", ""],
  ["The ad says clean; the title is clean.", ""],
  ["The ad says clean but the title is clean.", ""],
  ["The dealer has a clean title for this car.", ""],
  ["The dealer has a clean title.", ""],
  ["The seller has a clean title for this car.", ""],
  ["The listing shows a clean title.", ""],
  ["This dealer car was never in an accident.", "cb"],
  ["The seller has a car with no accidents.", "cb"],
  ["The title is free and clear.", "fcb"],
  ["The dealer has it free and clear.", "fcb"],
  ["It has a clear title.", "fcb"],
  ["The seller says no accidents and the car was never hit.", "cb"],
  ["The ad says clean title and no accidents.", ""],
  ["The ad says it was never in an accident and it was verified.", ""],
  ["It is a one-owner car from a dealer.", ""],
  ["Nothing here says how it drove or crashed.", ""],
  ["As the ad says, the car really has a clean title.", ""],
  ["The seller stated the title is clean, with no accidents on record.", ""],
  ["The seller says it is clean, which the title confirms.", "fc"],
  ["The ad says no accidents, and that is indeed so.", "cb"],
  ["The dealer says it has a clean title, in fact.", ""],
  ["The ad says the title is clean, as proven.", ""],
];

const shows = (sentence: string, car: string): boolean => {
  const facts = cars[car].facts;
  const cites = facts.map((f) => f.id).filter((id) => CITED.includes(id));
  const reasons = [
    { text: "The hybrid battery is past its warranty term.", cites: ["battery"] }, { text: "The title is not known yet.", cites: ["rule:title"] },
    { text: "Accident history needs checking.", cites: ["rule:accidents"] }, { text: sentence, cites },
  ];
  const r = checkVerdict({ decision: "closer-look", critical: "rule:title", headline: "The title isn't confirmed yet.", reasons, answer: null, next: "history-report", changeMind: [] }, facts, null);
  return !!r?.reasons.some((x) => x.text === sentence);
};

describe("nothing refused before shows now", () => {
  it("covers at least 60 sentences, and the carrier reasons are kept", () => {
    expect(BEFORE.length).toBeGreaterThanOrEqual(60);
    expect(shows("The title is not known yet.", "fair")).toBe(true);
  });
  it.each(BEFORE)("%s", (sentence, before) => {
    for (const car of ["fair", "cheap", "bad"]) if (!before.includes(car[0]) && !NOW_FINE[sentence]) expect(shows(sentence, car), car).toBe(false);
  });
  it("a dealer or a listing merely named isn't who said it, and each part needs its own", () => {
    for (const s of ["It is a clean title car from a dealer.", "The ad says clean and the title is clean.", "The ad says clean; the title is clean.", "The ad says clean but the title is clean.", "The dealer has a clean title for this car.", "The listing shows a clean title.", "This dealer car was never in an accident.", "The seller says no accidents and the car was never hit.", "The title is free and clear."])
      for (const car of ["fair", "cheap", "bad"]) expect(shows(s, car), car + ": " + s).toBe(false);
    expect(shows("Nobody has reported an accident.", "bad")).toBe(false);
  });
  it("and what shows now are only where a fact says so", () => {
    // The ad's word on the title isn't in the third car's ad.
    for (const s of Object.keys(NOW_FINE).slice(0, 3)) expect(shows(s, "bad"), s).toBe(false);
    for (const car of ["fair", "bad"]) expect(shows("The ad says clean title and no accidents.", car), car).toBe(false);
    expect(shows("The car meets your rule of $15,000 or less.", "fair")).toBe(true);
  });
});
