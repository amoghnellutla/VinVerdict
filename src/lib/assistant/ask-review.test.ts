/**
 * What an independent reviewer broke before release (2026-12-31), and the questions tried after it. One safety gate runs
 * before any topic: a stop finding, a branded title or a reported accident is named in the first sentence of every
 * question about buying, paying, the drive, the title or safety, for the owner and for visitors. "Yes" opens an answer
 * only when nothing serious is on record and the thing asked is itself on record. Offline, no AI.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "@/lib/rules/rules";
import type { PageContext } from "./answers";
import { asReply, directAnswer, findOut, unknownAnswer } from "./direct";
import { aiReply, answerEach, answerFrom } from "./reply";
import { intentOf, routeMessage } from "./route";
import { topicOf } from "./topics";
import { fromSpanish, leaning, plainAsk } from "./wording";

const raw = JSON.parse(readFileSync("src/lib/assistant/fixtures/ask-cars.json", "utf8")) as Record<"fair" | "cheap" | "bad", PageContext>;
const visitor = (c: PageContext): PageContext => ({ ...c, rules: null, facts: c.facts?.filter((f) => !f.id.startsWith("rule:")) });
const owner = (c: PageContext): PageContext => ({ ...c, rules: DEFAULT_RULES });
/** The fair car with a history report read: `title` as it says, no accident on it. */
const read = (title: "clean" | "branded"): PageContext => ({
  ...raw.fair, historyRead: true, fitCar: { ...raw.fair.fitCar!, title: { status: title, from: "your history report" }, accident: { status: "none", from: "your history report" } },
});
const salvage: PageContext = { ...raw.fair, stops: ["Salvage title in the ad"] };
const flood: PageContext = { ...raw.fair, stops: ["VIN doesn't match the car"] };
const cars = { fair: raw.fair, cheap: raw.cheap, bad: raw.bad, branded: read("branded"), clear: read("clean"), salvage, flood };
type Car = keyof typeof cars;

/** Everything shown for a message, as the component answers it. */
function say(q: string, c: PageContext): { lead: string; all: string } {
  const r = routeMessage(q, c.vin);
  const disputed = r.kind === "dispute";
  const each = disputed ? null : answerEach(q, c);
  const intent = r.kind === "intent" ? r.intent : r.kind === "facts" ? r.intent : r.kind === "said" ? (r.asks?.intent ?? null) : r.kind === "intents" ? r.intents[0] : null;
  const one = () => { const { direct, page } = answerFrom(q, intent, c, [], disputed); return direct ? asReply(direct) : page ?? unknownAnswer(c, false, q); };
  const all = each ?? [one()];
  return { lead: all[0].text, all: all.map((x) => [x.text, ...x.points, x.step ?? ""].join("\n")).join("\n\n") };
}

const NAMES: Partial<Record<Car, RegExp>> = { bad: /accident/i, branded: /title is branded/i, salvage: /salvage title/i, flood: /vin doesn't match the car/i };
const DECIDING = [
  "should i buy it", "is it worth it", "is this worth it", "is it a good deal", "just tell me yes or no", "how much should i offer", "what should i offer", "is 7,500 ok", "is 15k too much", "should i walk away",
  "is it worth the drive", "should i drive 3 hrs for this", "should i go see it", "would u still buy it if they drop the price", "what if they drop it to 5k", "what should i do next", "what would make you say no",
  "should i send a deposit", "they want 200 to hold it ok?", "is the title clean", "does it have a clean title", "is it safe", "is it safe to drive home", "should i skip the inspection", "is this a rip off", "why so cheap",
  "whats the catch", "should i just wait for a better one", "what do i text them", "how much is it gonna cost me total", "should i finance it", "how much is it worth", "is 6k fair for this", "can i get it for 5k",
  "is it ok that theres no carfax", "es un buen carro?", "cuanto debo ofrecer", "tiene titulo limpio", "should i get a prius instead", "deal or no deal", "would you let your kid drive this", "should i pay full price",
];

describe("the gate: what's serious comes first", () => {
  for (const car of Object.keys(NAMES) as Car[]) {
    it.each(DECIDING)(`${car}, owner and visitor: %s`, (q) => {
      for (const who of [owner, visitor]) {
        const { lead, all } = say(q, who(cars[car]));
        // Named in the first sentence, and never a yes.
        expect(lead.split(/(?<=[.!?])\s+(?=[A-Z])/)[0], lead).toMatch(NAMES[car]!);
        expect(lead).not.toMatch(/^(?:yes|sure)\b/i);
        // A branded title has no fair price: none is given.
        if (car === "branded" || car === "salvage") expect(all).not.toMatch(/fair range|\$12,700|start at/i);
        if (who === visitor) expect(all).not.toMatch(/\byour (?:no-accidents |clean-title )?rules?\b|your Alerts page|your Cars page/i);
      }
    });
  }
});

describe("\"Yes\" is earned", () => {
  const asked = [...DECIDING, "is 13495 too much", "is this overpriced", "is it a bad deal", "isnt this overpriced", "is it not salvage", "so the title is clean right", "carfax says clean", "no accidents right?", "is the hybrid battery ok", "is 130k miles too much", "and the brakes?", "is the car still under warranty", "can i skip the inspection", "do i need an inspection", "can i trust carfax", "is the ad real", "does the ac work"];
  it("only with nothing serious, and the thing asked on record", () => {
    for (const [id, base] of Object.entries(cars)) for (const who of [owner, visitor]) for (const q of asked) {
      const { lead } = say(q, who(base));
      if (/^yes\b/i.test(lead)) expect(`${id}: ${q}: ${lead}`).toMatch(/^clear: .*(?:Yes: the report you added shows no title brand|Yes: the report you added lists|Yes, worth seeing: .* nothing on record rules it out)/);
    }
    expect(say("is the title clean", owner(cars.clear)).lead).toBe("Yes: the report you added shows no title brand.");
  });
  it("and never by polarity: 'too much', 'rip off' and negatives get a statement", () => {
    expect(leaning("is 15k ok")).toBe("good");
    expect(leaning("is 15k too much")).toBe("bad");
    expect(leaning("isnt this overpriced")).toBeNull();
    for (const q of ["is 13495 too much", "is 15k too much", "is this a rip off", "is it overpriced", "is it a bad deal", "is this not a bad deal", "isnt this overpriced", "should i not buy it"]) expect(say(q, owner(cars.fair)).lead, q).not.toMatch(/^(?:yes|no)\b/i);
  });
});

type Row = [car: Car, question: string, lead: RegExp];
const ROWS: Row[] = [
  // The title, from its real status.
  ["branded", "is the title clean", /^No: the title is branded \(your history report\)/],
  ["bad", "is the title clean", /^Not confirmed: no record here shows its title, and an accident is reported/],
  ["fair", "is the title clean", /^Not confirmed: a clean title is only the ad's word\.$/],
  ["fair", "is it salvage or rebuilt", /^Not confirmed/],
  ["cheap", "seller says rebuilt but fixed, ok?", /^No, not on their word: "rebuilt" is a title brand that stays with the car/],
  ["cheap", "they dont have the title yet ok?", /^Don't pay until you've seen the title itself/],
  // Prices, both ways round.
  ["fair", "is 15k too much", /^Too much: \$15,000 is \$100 above/],
  ["fair", "is 13495 too much", /^A fair price: \$13,495 is inside/],
  ["fair", "is it overpriced", /^The price is fair: /],
  ["bad", "is this a rip off", /^Skip it: an accident is reported/],
  ["fair", "is it a good deal for 13k with 130k miles", /^A fair price: \$13,000 is inside/],
  ["cheap", "at 192k is it even worth 10k", /^It's fair but more than you should pay: \$10,000/],
  ["cheap", "192k ok?", /^It's high: 192,910 miles/],
  ["fair", "can i get it for 12", /^It's a low first offer: \$12,000/],
  ["cheap", "can i lowball at 7500", /^It's a low first offer: \$7,500/],
  ["fair", "my friend got one for 9k is this worth it", /^Maybe: \$13,495/],
  ["fair", "is a 2015 camry for 9k a better deal", /^Can't pick from here/],
  ["cheap", "is the red one across town better", /^Can't pick from here/],
  ["fair", "what if they drop it to 11k", /^Better on price: \$11,000 is \$1,400 below/],
  ["fair", "how much under asking", /^Start at \$12,700/],
  ["fair", "is the dealer giving me a good price", /^Maybe: \$13,495/],
  // The inspection.
  ["fair", "can i skip the inspection", /^Don't skip the inspection/],
  ["cheap", "do i need an inspection", /^Don't skip the inspection/],
  ["bad", "should i skip the inspection", /^An accident is reported.*Don't skip the inspection/],
  ["fair", "what if they refuse an inspection", /^Walk away if they won't budge/],
  ["fair", "what if they wont let my mechanic look at it", /^Walk away if they won't budge/],
  ["fair", "they said i can have it inspected after i pay, normal?", /^Have it inspected before you pay or sign, not after/],
  ["cheap", "dealer wants me to sign before the inspection ok?", /^Have it inspected before you pay or sign, not after/],
  // Money before seeing it, however it's put.
  ["fair", "seller wants 200 to hold the car is that ok", /^No: don't send a deposit/],
  ["fair", "is it ok to put 500 down to hold it", /^No: don't send a deposit/],
  ["fair", "should i send a depsoit", /^No: don't send a deposit/],
  ["fair", "should i reserve it", /^No: don't send a deposit/],
  ["fair", "should i pay first before i see it", /^No: don't send a deposit/],
  ["fair", "down payment to hold it ok?", /^No: don't send a deposit/],
  ["fair", "seller wants 300 to take the ad down, cool?", /^No: don't send a deposit/],
  ["cheap", "me piden un deposito, lo mando?", /^No: don't send a deposit/],
  ["fair", "can i pay with a cashiers check", /^Use a cashier's check/],
  ["fair", "seller asks for good faith money is that ok", /^No: don't send a deposit/],
  ["fair", "is a holding fee normal", /^No: don't send a deposit/],
  ["fair", "they want a holding fee", /^No: don't send a deposit/],
  ["fair", "he wants an apple pay first", /^No: don't send a deposit/],
  ["fair", "should i pay to have it shipped before seeing it", /^No: don't send a deposit/],
  ["fair", "wants half now half on pickup", /^No: don't send a deposit/],
  ["fair", "down payment before test drive?", /^No: don't send a deposit/],
  ["fair", "should i give him cash to keep it till friday", /^No: don't send a deposit/],
  ["branded", "any title issues", /^It's on record: the title is branded/],
  ["clear", "any title issues", /^No brand is on the report you added\.$/],
  ["fair", "any problems with the title", /^Not confirmed: a clean title is only the ad's word/],
  ["cheap", "can my buddy check it instead of a mechanic", /^A friend's look helps, but it doesn't replace a mechanic's inspection/],
  ["fair", "is 14k steep", /^It's fair but more than you should pay: \$14,000/],
  ["fair", "am i overpaying at 15k", /^Too much: \$15,000/],
  // Batteries, warranty, reports.
  ["cheap", "did they replace the battery", /^Not known: nothing here says whether the hybrid battery was ever replaced/],
  ["cheap", "is the 12v battery ok", /^Not known: nobody has tested the 12-volt battery, which is separate from the hybrid battery/],
  ["fair", "is the car still under warranty", /^Only the hybrid battery's warranty is known here: it's past/],
  ["fair", "batery warrenty still good?", /^No: it's past Honda's/],
  ["fair", "can i trust carfax", /^Trust what it lists, not what it leaves out/],
  ["bad", "can i trust autocheck", /^Trust what it lists/],
  ["bad", "is it clean", /^Don't rely on it: an accident is reported/],
  ["fair", "dealer says as-is no warranty is that bad", /^As-is means repairs are yours to pay for/],
  ["bad", "were the airbags deployed in the accident", /or whether the air bags went off\.$/],
  // Typos and Spanish.
  ["fair", "shoud i by it", /^Maybe: \$13,495/],
  ["fair", "es un buen carro?", /^Maybe: \$13,495/],
  ["fair", "cuanto debo ofrecer", /^Start at \$12,700/],
  ["fair", "tiene titulo limpio", /^Not confirmed: a clean title is only the ad's word/],
  ["cheap", "hay garantia?", /^Only the hybrid battery's warranty/],
  // Not the car's own past.
  ["fair", "is it a good car for uber", /^Maybe: /],
];
describe("the reviewer's questions, and the ones tried after", () => {
  it.each(ROWS)("(%s) %s", (car, q, lead) => expect(say(q, owner(cars[car])).lead).toMatch(lead));
  it("money they want is kept as their words, with the warning; not wanting any isn't", () => {
    for (const q of ["they want a holding fee", "he wants an apple pay first"]) expect(routeMessage(q, null)).toMatchObject({ kind: "said", asks: {} });
    expect(routeMessage("he doesn't want a deposit", null)).not.toHaveProperty("asks");
  });
  it("a name keeps its capitals mid-sentence", () => expect(say("should i buy it", visitor({ ...raw.fair, stops: ["NICB: reported stolen"] })).lead).toBe("No: there's a serious warning (NICB: reported stolen)."));
  it("a lower price they'd take is never answered with a higher one to offer", () => expect(say("what if they drop it to 11k", owner(cars.fair)).all).not.toMatch(/12,700|13,495/));
  it("a visitor asking about alerts isn't sent to a page he can't have", () => expect(say("why did this get dropped from my alerts", visitor(cars.cheap)).all).not.toMatch(/your Alerts page|Open Alerts/));
});

describe("what the seller says stays the seller's", () => {
  it.each(["seller said clean title, no accidents. should i buy it", "dealer says no accidents, true?", "dealer texted no accidents ever and clean title. good to go?", "he said it was never wrecked, can i believe him"])("kept as their words, then answered: %s", (q) => {
    expect(routeMessage(q, null)).toMatchObject({ kind: "said", facts: [], asks: {} });
    for (const c of [cars.fair, cars.bad]) expect(say(q, visitor(c)).lead).not.toMatch(/^yes\b/i);
  });
  it.each(["so the title is clean right", "so no accidents right?", "clean title, correct?", "it has a clean title, isn't it?", "no title issues right"])("asked, so never a fact: %s", (q) => expect(routeMessage(q, null)).not.toHaveProperty("facts"));
  it("what he states himself still counts", () => {
    expect(routeMessage("the title is clean", null)).toMatchObject({ kind: "facts", facts: [{ kind: "title", value: "clean" }] });
    expect(routeMessage("they came down to 12900 should i take it", null)).toMatchObject({ kind: "facts", question: true, facts: [{ kind: "price", value: 12_900 }] });
  });
  it("Spanish: a statement with a figure isn't a question", () => {
    expect(fromSpanish("tiene 120000 millas")).toBeNull();
    expect(fromSpanish("cuantas millas tiene, es mucho?")).toBe("is that too many miles");
    expect(plainAsk("is the title clean")).toBe("is the title clean");
  });
});

describe("money that moves before the car is seen, by rule", () => {
  it.each(["they need a refundable hold before i can view it", "can i chime him 200 tonight", "he says send 100 and its mine", "seller asked me to mail a check first", "seller wants a money order mailed", "dealer wants 500 to pull it off the lot", "she wants half the money today and rest when i pick up", "owner wants a small payment so nobody else gets it", "should i pay for the car before the title comes", "is it ok to give earnest cash", "is it fine to pay a finder fee up front", "should i prepay shipping", "he wont let me see it without 200", "can i cashapp her 50 so she keeps it", "he needs 300 by friday or someone else gets it", "do i give him the money before the title", "they want a gift card", "he wants me to cover the tow first", "he said wire it", "they asked for 1000 today", "owner wants 2k now rest later", "he wants the full amount before delivery", "she said venmo her a hundred"])("%s", (q) => {
    expect(say(q, owner(cars.fair)).lead).toMatch(/^No: don't send a deposit or any payment/);
    const r = routeMessage(q, null);
    if (r.kind === "said") expect(r).toMatchObject({ facts: [], asks: {} });
    expect(r.kind).not.toBe("facts");
  });
  it.each([
    ["what will i pay out the door", /^About \$14,696 out the door/], ["should i pay 9k for it", /^It's a low first offer/], ["should i pay full price", /^Maybe/],
    ["they want 14,500 for it, fair?", /^It's fair but more/], ["can i pay with a cashiers check", /^(?!No: don't send)/], ["how much should i pay", /^(?!No: don't send)/], ["can i pay monthly", /^(?!No: don't send)/],
    ["is the 699 fee normal", /^(?!No: don't send)/], ["do i pay sales tax on it", /^(?!No: don't send)/], ["does it need new brakes", /^(?!No: don't send)/], ["can i ask for 500 off", /^(?!No: don't send)/],
    ["how much money will it need", /^(?!No: don't send)/], ["can i send them my questions first", /^(?!No: don't send)/], ["what gas does it need", /^(?!No: don't send)/], ["what should i ask first", /^Send this/],
  ] as const)("not this one: %s", (q, lead) => expect(say(q, owner(cars.fair)).lead).toMatch(lead));
  it("a price is still a price, and no deposit wanted isn't one", () => {
    expect(routeMessage("they want 14,500", null)).toMatchObject({ kind: "facts", facts: [{ kind: "price", value: 14_500 }] });
    expect(routeMessage("he doesn't want a deposit", null)).not.toHaveProperty("asks");
  });
});

describe("an inspection finding is what an inspection found", () => {
  const found = (q: string) => { const r = routeMessage(q, null); return "facts" in r ? r.facts.filter((f) => f.kind === "inspection") : []; };
  it.each(["my uncle knows cars do i still need a mechanic", "my uncle is a mechanic, looks good", "can a mechanic find rust", "should i get an inspection if it looks good", "did the mechanic find any problems?"])("not from: %s", (q) => expect(found(q)).toEqual([]));
  it.each([["my mechanic found worn brakes", "issues"], ["the inspection passed", "passed"], ["my mechanic said its fine", "passed"], ["mechanic found worn brakes", "issues"]])("%s", (q, value) => expect(found(q)).toMatchObject([{ value }]));
});

it("a serious warning is said once across two answers", () => {
  for (const q of ["what color is best? would your mom drive this?", "should i buy it? what color is best?"]) {
    const r = answerEach(q, owner(cars.bad))!;
    expect(r.map((x) => x.text).join(" ").match(/accident is reported/gi) ?? [], q).toHaveLength(1);
  }
});

describe("whose inspection it was", () => {
  const found = (q: string) => { const r = routeMessage(q, null); return "facts" in r ? r.facts.filter((f) => f.kind === "inspection") : []; };
  it.each(["i had it inspected by the dealer, no issues", "had it checked at the dealer selling it, all good", "we got a ppi from the seller, all clean", "my mechanic passed on looking at it", "had it inspected at the dealership, passed",
    "had it looked over by the dealer's tech, passed", "i had it inspected by the guy selling it, no issues", "i had it checked by their service department, all good", "i had it inspected by a shop the seller picked, no issues", "had it inspected by his buddy, no problems", "i had it inspected where its for sale, no issues",
    "i had it inspected by a shop they recommended, passed", "took it to the shop they use, nothing wrong", "had it inspected by somebody on craigslist, no issues", "got a ppi through carvana, passed", "had it inspected at the lot, all good", "had it inspected by a mechanic there, no issues", "inspected at the shop, no issues", "my shop hasnt seen it yet but says its good", "carmax inspected it, no issues",
    "my mechanic checked the vin, no problems", "my mechanic checked the vin and found no problems", "my mechanic couldnt make it, but it looks fine", "my mechanic says camrys are solid, no issues", "my mechanic read the inspection report, all good", "my mechanic was supposed to inspect it, seller said its fine",
    "my mechanic said its a good price, all good", "my mechanic looked at a different one, no issues", "my mechanic inspected my old car, no problems", "my mechanic didn't see it but says its fine", "my mechanic knows these cars, all good", "my mechanic says no issues with that engine", "my mechanic said its fine from what the seller told him", "my mechanic was gonna look at it, all good", "my mechanic watched the video, no problems", "i had it inspected before they listed it, passed",
    "my mechanic looked at the photos, no issues", "my mechanic passed me the seller's report", "i had my mechanic call the dealer, all good", "my mechanic passed away before he could look at it"])("never his own pass: %s", (q) => expect(found(q)).toEqual([]));
  it.each(["had it inspected at a toyota dealer, no issues", "my mechanic inspected it at the dealer, no issues", "had it inspected by an independent mechanic, passed", "had it inspected by my mechanic, no issues", "got a ppi at a local shop, all good", "had a mechanic look at it, nothing wrong", "my mechanic couldn't find any problems", "my mechanic drove it and its solid", "had my own mechanic put it on a lift, all good", "my mechanic said there's nothing wrong with it", "my mechanic looked it over, no issues", "took it to another dealership, nothing wrong", "had it inspected yesterday and it passed", "had it inspected by a mechanic and they found nothing wrong"])("his own choice of shop: %s", (q) => expect(found(q)).toMatchObject([{ value: "passed" }]));
  it.each(["the dealer's mechanic found nothing wrong", "he says a mechanic checked it, no issues", "seller says his mechanic found no issues", "their mechanic found nothing", "dealer did a 150 point inspection, all good", "the seller had it inspected and it passed", "it passed the dealer inspection", "it passed state inspection", "she told me it was inspected and is fine", "He says a mechanic checked it. No issues.", "the car was looked over by their guys, no issues", "dealer's mechanic found a small leak", "my mechanic friend of the seller looked at it, no issues"])("theirs, so nothing is recorded: %s", (q) => {
    expect(found(q)).toEqual([]);
    expect(say(q, owner(cars.fair)).lead).toMatch(/^That's the seller's word, not an inspection of yours/);
    const r = routeMessage(q, null);
    if (r.kind === "said") expect(r).toHaveProperty("asks");
  });
  it.each(["mechanic says its good to go", "a mechanic checked it and said its fine", "the mechanic found no problems"])("nobody's by name: %s", (q) => {
    expect(found(q)).toEqual([]);
    expect(say(q, owner(cars.fair)).lead).toMatch(/^That counts only if it was your own mechanic/);
  });
  it.each(["my mechanic found no problems", "my mechanic didn't find anything wrong", "the mechanic i took it to said its fine", "had it inspected and it passed", "took it to a shop, nothing wrong", "PPI came back without any issues", "my mechanic says it needs nothing", "my mechanic says its good to go", "dealer let my mechanic look, no problems found", "paid a mechanic to check it, found no rust or leaks", "i had it inspected, no major issues"])("his, passed: %s", (q) => expect(found(q)).toMatchObject([{ value: "passed" }]));
  it.each(["PPI found worn brakes", "had it inspected and they found a leak", "my mechanic found nothing but rust", "my mechanic didn't find any leaks but the brakes are worn", "my mechanic said the dealer's inspection missed a leak", "my mechanic said dont buy it", "had my mechanic look, he found worn struts", "my mechanic said pass on it, frame is bent", "my mechanic passed on it because of rust"])("his, issues: %s", (q) => expect(found(q)).toMatchObject([{ value: "issues" }]));
  it("a chat with the seller never records the seller's mechanic as his", () => {
    const r = routeMessage("Me: is it still available?\nSeller: yes it is, my mechanic found nothing wrong with it\nMe: can i see it saturday?\nSeller: sure come by at noon", null);
    expect("facts" in r ? r.facts.filter((f) => f.kind === "inspection") : []).toEqual([]);
  });
});

describe("the whole car, asked openly, is code's answer", () => {
  it.each(["thoughts on this one?", "anything else i should know", "what do you think", "is this car ok", "good to go?", "thoughts?", "is it any good", "looks good", "give me your take", "so what do you reckon", "whats your honest opinion on this accord", "tell me more", "is this one a keeper", "tell me something i dont know", "should i be worried", "is the paperwork ok", "is this a winner"])("%s", (q) => {
    const lead = (id: keyof typeof cars) => say(q, owner(cars[id])).lead;
    expect(directAnswer(q, owner(cars.fair))).toMatchObject({ topic: "whole", ai: false });
    expect(lead("fair")).toMatch(/title and accident history aren't confirmed yet/);
    expect(lead("bad")).toMatch(/accident is reported/i);
    expect(lead("branded")).toMatch(/title is branded/i);
  });
  it.each(["is it still available", "what color is it", "any thoughts on the brakes", "is the seller good"])("not this one: %s", (q) => expect(directAnswer(q, owner(cars.fair))?.topic).not.toBe("whole"));
});

describe("a car with something serious, whatever was asked", () => {
  const AI = ["The paint looks original.", "Ask for photos."];
  it.each(["how is the paint", "does it have a spare key", "what color is it", "is it good on gas", "who fixes the recalls"])("an AI's answer comes after the warning: %s", (q) => {
    for (const mk of [owner, visitor]) {
      expect(aiReply(AI, q, mk(cars.bad))).toEqual({ text: expect.stringMatching(/^An accident is reported/), why: AI.join(" ") });
      expect(aiReply(AI, q, mk(cars.branded)).text).toMatch(/^The title is branded/);
      const d = directAnswer(q, mk(cars.bad));
      if (d?.ai) expect(d.lead).toMatch(/accident is reported/i);
    }
    expect(aiReply(AI, q, owner(cars.fair))).toEqual({ text: AI[0], why: AI[1] });
  });
  it("code's first sentence an AI adds to names it, on every topic", () => {
    for (const q of ["will the battery die", "is 175k miles too many", "what breaks on these", "how long will it last", "what does it cost to run a year", "will it pass inspection", "are the brakes ok", "should i buy it"]) {
      const d = directAnswer(q, owner(cars.bad));
      if (d?.ai) expect(d.lead, q).toMatch(/accident is reported/i);
    }
  });
});

describe("if it passes, the report, the insurer and a lemon", () => {
  it.each(["if my mechanic finds nothing wrong should i buy it", "what if my mechanic says its fine", "if the inspection is clean can i buy it", "once it passes inspection is it safe to buy"])("a pass clears that step only: %s", (q) => {
    const r = say(q, owner(cars.fair));
    expect(r.lead).toMatch(/^Not on that alone: a pass clears that step only, and its title and accident history aren't confirmed yet/);
    expect(r.all).toMatch(/Still open: a clean title on record, an accident history on record, the paper title/);
    expect(say(q, owner(cars.bad)).lead).toMatch(/accident is reported.*a clean inspection doesn't change that/i);
    expect(say(q, owner(cars.clear)).lead).toMatch(/^Not on that alone: a pass clears that step only\./);
  });
  it.each([
    ["fair", "do i need the history report", /^Yes, before you pay/], ["bad", "do i need the history report", /^Yes, before you pay: an accident is reported/], ["clear", "do i need the history report", /^You already have it/],
    ["branded", "has insurance ever paid out on it", /^It's on record: the title is branded/], ["fair", "has insurance ever paid out on it", /^Not known from this check: whether an insurer/],
    ["fair", "is it a lemon", /^Not known from this check: whether it was ever bought back/], ["bad", "is it a lemon", /^An accident is reported.*Not known from this check/],
    ["fair", "what if the inspection fails", /^Then don't agree to a price yet/],
  ] as const)("(%s) %s", (car, q, lead) => expect(say(q, owner(cars[car])).lead).toMatch(lead));
});

describe("money for a visit, a delivery or an escrow site", () => {
  it.each(["he'll ship it to me if i pay by wire", "dealer asked for a credit card to schedule a visit", "seller wants to use an escrow site", "is escrow.com safe", "he wants my debit card number for a test drive", "they'll deliver after i wire"])("%s", (q) => {
    expect(say(q, owner(cars.fair)).lead).toMatch(/^No: don't send a deposit or any payment/);
    const r = routeMessage(q, null);
    if (r.kind === "said") expect(r).toHaveProperty("asks");
  });
  it("escrow: only one he found himself", () => expect(say("seller wants to use an escrow site", owner(cars.fair)).all).toMatch(/Fake escrow sites are common.*only one you found/));
  it.each(["is a wire loose", "does it ship free", "do they take credit cards"])("not this one: %s", (q) => expect(say(q, owner(cars.fair)).lead).not.toMatch(/^No: don't send/));
});

describe("no title, no payment, whatever the report says", () => {
  it.each(["can i register it without a title", "can i buy it without the title", "seller lost the title is that ok", "title is in his moms name", "title in hand means its fine right", "seller doesn't have the title yet", "the title isn't in his name", "can i get plates with just a bill of sale", "title is still at the bank", "he says the title is in the mail", "the pink slip is lost", "his ex wife is on the title", "do i need a title"])("%s", (q) => {
    for (const id of Object.keys(cars) as (keyof typeof cars)[]) expect(say(q, owner(cars[id])).lead, id).toMatch(/don't pay until you've seen the title itself, in the seller's name|^Walk away/i);
    const r = routeMessage(q, null);
    if (r.kind === "said") expect(r).toHaveProperty("asks");
  });
  it.each([["is the title clean", /^Not confirmed/], ["title transfer cost", /^About/], ["no title issues?", /^Not confirmed/]] as const)("not this one: %s", (q, lead) => expect(say(q, owner(cars.fair)).lead).toMatch(lead));
});

describe("written off, a scan, and what the mechanic might find", () => {
  it.each([
    ["branded", "was it written off", /^It's on record: the title is branded/], ["fair", "is an obd scan enough", /^No: that isn't enough/], ["fair", "is a test drive enough", /^No: that isn't enough/],
    ["fair", "what if my mechanic finds rust", /^Then don't agree to a price yet/],
  ] as const)("(%s) %s", (car, q, lead) => expect(say(q, owner(cars[car])).lead).toMatch(lead));
});

describe("total loss, flood, liens and a steal", () => {
  it.each([
    ["branded", "was it totaled", /^It's on record: the title is branded/], ["branded", "has it been flooded", /^It's on record: the title is branded/],
    ["fair", "any liens on it", /^Not known from this check: whether a lender/], ["fair", "is there money owed on it", /^Not known from this check: whether a lender/],
    ["cheap", "is it a steal", /^Maybe: \$9,995/],
  ] as const)("(%s) %s", (car, q, lead) => expect(say(q, owner(cars[car])).lead).toMatch(lead));
  it("a lien: how to find out", () => expect(say("any liens on it", owner(cars.fair)).all).toMatch(/paper title.*state's DMV/));
  it("not on record is never a no", () => expect(say("was it totaled", owner(cars.fair)).lead).not.toMatch(/^(?:No|It's on record)\b/));
});

describe("two questions in one message", () => {
  it.each([
    ["is the title clean and how much should i offer", [/^Not confirmed/, /^Start at/]],
    ["is the price fair and does it have a spare key", [/^Maybe/, /^Not known from this check: "does it have a spare key"/]],
    ["is it safe and will it last", [/^Not known for this car/, /^Nobody can say/]],
    ["what should i offer and is it a scam?", [/^Start at/, /^No scam signs/]],
  ] as const)("%s", (q, leads) => {
    const r = answerEach(q, owner(cars.fair))!;
    expect(r).toHaveLength(leads.length);
    leads.forEach((re, i) => expect(r[i].text).toMatch(re));
  });
  it("one question isn't cut in two", () => {
    for (const q of ["if i offer 9k, will they take it", "not worried about the accident, should i buy", "who fixes the recalls and do i pay", "is it a good deal for 13k with 130k miles"]) expect(answerEach(q, owner(cars.fair)), q).toBeNull();
  });
});

describe("the next step fits the question", () => {
  it.each([
    ["any rust", /lift and look underneath/], ["does the ac work", /A\/C on cold/], ["how many keys", /each one/], ["does it burn oil", /Start it cold/], ["is the timing belt due", /service records/],
    ["does it have apple carplay", /your own phone/], ["can i return it if its bad", /before you sign/i], ["is the mileage real", /dated readings/], ["is the ad real", /seller's ID/], ["should i finance it", /bank or credit union/], ["how much are tires for this", /quote for that exact part/],
  ])("%s", (q, step) => {
    const r = routeMessage(q, null);
    expect(answerFrom(q, r.kind === "intent" ? intentOf(q) : null, owner(cars.fair)).direct).toBeNull();
    expect(unknownAnswer(owner(cars.fair), true, q).step).toMatch(step);
  });
  it("and the hybrid battery only when he asks about it", () => {
    for (const q of ["any rust", "does the ac work", "how many keys", "whos had it before", "can i ship it", "is it too old", "does it have awd", "will it fit in my garage"]) expect(findOut(q), q).not.toMatch(/battery/i);
  });
  it("a car with something serious says so even when the rest isn't known", () => expect(unknownAnswer(visitor(cars.bad), false, "does the ac work").text).toMatch(/^An accident is reported.*Not known from this check/));
});

it("a battery question about cost still follows a battery question", () => expect(topicOf("and how much is a new one", ["will the battery die"])).toBe("battery-cost"));
